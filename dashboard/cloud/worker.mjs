import {DurableObject} from 'cloudflare:workers';
import days from '../sql/plati.sql';
import contacts from '../sql/clienti.sql';
import restaurants from '../sql/restaurante.sql';
import {forecastDashboard,forecastInput,saveForecast} from './forecast.mjs';
import {Jobs, isSyncHour, available} from './jobs.mjs';
import {LiveJobs,directEnabled,liveEnabled} from './live.mjs';
import {verifyWebhook} from './webhook.mjs';
import {authorize} from './access.mjs';
import {render} from './render.mjs';
import {CourierFeed} from './couriers.mjs';
import {DeliveryFeed,deliveriesEnabled,deliveryInterval} from './deliveries.mjs';
import {createBackendAuth} from './backend-auth.mjs';

export class GreenGoStore extends DurableObject {
  constructor(ctx,env){
    super(ctx,env);
    const Runner=directEnabled(env)?LiveJobs:Jobs;
    this.jobs=new Runner(ctx.storage,env,{days,contacts,restaurants});
    // One admin session per Durable Object, shared by both backend feeds.
    this.auth=createBackendAuth(env);
    this.fleet=new CourierFeed(env,this.auth);
    this.activeOrders=new DeliveryFeed(env,this.auth);
  }
  async snapshot(){return await this.ctx.storage.get('snapshot')||null}
  async orders(){return this.jobs instanceof LiveJobs?this.jobs.orders():null}
  async couriers(){return this.fleet.read()}
  async deliveries(){return this.activeOrders.read()}
  async customers(from,to){return this.jobs instanceof LiveJobs?this.jobs.customers(from,to):null}
  async dashboard(){
    return this.jobs instanceof LiveJobs?forecastDashboard(this.ctx.storage):this.snapshot();
  }
  async saveForecast(input){
    if(!(this.jobs instanceof LiveJobs))return {status:503};
    return saveForecast(this.ctx.storage,input);
  }
  async status(admin=false){return this.jobs.status(admin)}
  async start(trigger,time){return this.jobs.start(trigger,time)}
  async notify(digest){
    if(!(this.jobs instanceof LiveJobs))throw Error('DISABLED');
    return this.jobs.start('webhook',Date.now(),digest);
  }
  async alarm(){await this.jobs.step()}
}

const assets=new Set(['/assets/greengo.png','/assets/manrope-latin-wght-normal.woff2','/assets/manrope-latin-ext-wght-normal.woff2']);
function secure(response,nonce){
  const headers=new Headers(response.headers);
  headers.set('Cache-Control','private, no-store, max-age=0');
  headers.set('CDN-Cache-Control','no-store');
  headers.set('X-Robots-Tag','noindex, nofollow, noarchive');
  headers.set('X-Frame-Options','DENY');
  headers.set('Referrer-Policy','no-referrer');
  headers.set('X-Content-Type-Options','nosniff');
  headers.set('Cross-Origin-Resource-Policy','same-origin');
  headers.set('Permissions-Policy','camera=(), microphone=(), geolocation=()');
  headers.set('Content-Security-Policy',`default-src 'none'; script-src ${nonce?"'nonce-"+nonce+"'":"'none'"}; style-src 'unsafe-inline'; font-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'`);
  return new Response(response.body,{status:response.status,headers});
}
function deny(status=403){return secure(new Response('Acces indisponibil.',{status}))}
function store(env){return env.REPORTS.get(env.REPORTS.idFromName('greengo-live'))}
function validDate(day){
  if(!/^20\d\d-\d\d-\d\d$/.test(day))return false;
  const date=new Date(day+'T00:00:00Z');
  return Number.isFinite(date.getTime())&&date.toISOString().slice(0,10)===day;
}

export default {
  async fetch(req,env){
    try{
      const host=env.DASHBOARD_ORIGIN,events=env.EVENTS_ORIGIN;
      const url=new URL(req.url);
      if(url.protocol==='https:'&&url.origin===events&&events!==host){
        if(req.method!=='POST'||req.url!==events+'/stripe'||
          (req.headers.has('Host')&&req.headers.get('Host').toLowerCase()!==url.host))return deny(404);
        if(!liveEnabled(env))return deny(503);
        let id;
        try{id=await verifyWebhook(req,env.STRIPE_WEBHOOK_SECRET)}
        catch{return deny(400)}
        if(id){
          const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(id));
          const digest=Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('');
          await store(env).notify(digest);
        }
        return secure(new Response(null,{status:204}));
      }
      const role=await authorize(req,env);
      if(role!=='admin'&&role!=='partner')return deny();
      const path=url.pathname;
      if(url.search&&path!=='/api/customers')return deny(404);
      if(req.method==='GET'){
        if(assets.has(path))return secure(await env.ASSETS.fetch(new Request(host+path)));
        if(path==='/api/status'){
          const record=await store(env).status(role==='admin');
          if(role!=='admin'&&record.failure)record.failure='FAILED';
          return secure(Response.json(record));
        }
        if(path==='/api/orders'||path==='/api/customers'||path==='/api/couriers'||path==='/api/deliveries'){
          if(req.headers.get('X-Green-Go')!=='1'||
            (req.headers.has('Origin')&&req.headers.get('Origin')!==host)||
            (req.headers.has('Sec-Fetch-Site')&&req.headers.get('Sec-Fetch-Site')!=='same-origin'))return deny();
          if(path==='/api/customers'){
            const from=url.searchParams.get('from'),to=url.searchParams.get('to');
            if(url.searchParams.size!==2||!validDate(from)||!validDate(to)||from>to)return deny(400);
            const result=await store(env).customers(from,to);
            return result?secure(Response.json(result)):deny(503);
          }
          if(path==='/api/deliveries'){
            if(!deliveriesEnabled(env))return secure(Response.json({configured:false}));
            const data=await store(env).deliveries();
            return data?secure(Response.json({...data,interval:deliveryInterval(env)})):deny(503);
          }
          const feed=path==='/api/couriers'?await store(env).couriers():await store(env).orders();
          return feed?secure(Response.json(feed)):deny(503);
        }
        if(path==='/api/snapshot'){
          if(role!=='admin')return deny();
          const snapshot=await store(env).snapshot();
          if(!snapshot)return deny(404);
          return secure(Response.json(snapshot,{headers:{
            'Content-Disposition':'attachment; filename="Green-Go-'+snapshot.end+'.json"'
          }}));
        }
        if(path==='/'){
          const nonce=btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(24))));
          const html=render(await store(env).dashboard(),nonce,available(env),role,deliveriesEnabled(env));
          return secure(new Response(html,{headers:{'Content-Type':'text/html; charset=utf-8'}}),nonce);
        }
      }
      if(req.method==='POST'&&(path==='/api/refresh'||path==='/api/forecast')){
        if(role!=='admin')return deny();
        if(req.headers.get('Origin')!==host||req.headers.get('X-Green-Go')!=='1'||
          (req.headers.has('Sec-Fetch-Site')&&req.headers.get('Sec-Fetch-Site')!=='same-origin'))return deny();
        if(path==='/api/forecast'){
          const input=await forecastInput(req);
          if(!input)return deny(400);
          const result=await store(env).saveForecast(input);
          return result.status===200?secure(Response.json(result.forecast)):deny(result.status);
        }
        if(Number(req.headers.get('Content-Length')||0)!==0||req.headers.has('Transfer-Encoding'))return deny();
        if(!available(env))return deny(503);
        const state=await store(env).start('manual',Date.now());
        return secure(Response.json(state,{status:state.failure==='WAIT'?429:202}));
      }
      return deny(404);
    }catch{return deny(503)}
  },
  async scheduled(event,env){
    if(available(env)&&isSyncHour(event.scheduledTime))await store(env).start('hourly',event.scheduledTime);
  }
};
