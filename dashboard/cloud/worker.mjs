import {DurableObject} from 'cloudflare:workers';
import days from '../sql/plati.sql';
import contacts from '../sql/clienti.sql';
import {Jobs, isSyncHour, available} from './jobs.mjs';
import {authorize} from './access.mjs';
import {render} from './render.mjs';

export class GreenGoStore extends DurableObject {
  constructor(ctx,env){
    super(ctx,env);
    this.jobs=new Jobs(ctx.storage,env,{days,contacts});
  }
  async snapshot(){return await this.ctx.storage.get('snapshot')||null}
  async status(admin=false){return this.jobs.status(admin)}
  async start(trigger,time){return this.jobs.start(trigger,time)}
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

export default {
  async fetch(req,env){
    try{
      const role=await authorize(req,env);
      if(role!=='admin'&&role!=='partner')return deny();
      const host=env.DASHBOARD_ORIGIN;
      const url=new URL(req.url);
      const path=url.pathname;
      if(url.search)return deny(404);
      if(req.method==='GET'){
        if(assets.has(path))return secure(await env.ASSETS.fetch(new Request(host+path)));
        if(path==='/api/status'){
          const record=await store(env).status(role==='admin');
          if(role!=='admin'&&record.failure)record.failure='FAILED';
          return secure(Response.json(record));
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
          const html=render(await store(env).snapshot(),nonce,available(env),role);
          return secure(new Response(html,{headers:{'Content-Type':'text/html; charset=utf-8'}}),nonce);
        }
      }
      if(req.method==='POST'&&path==='/api/refresh'){
        if(role!=='admin')return deny();
        if(req.headers.get('Origin')!==host||req.headers.get('X-Green-Go')!=='1'||
          (req.headers.has('Sec-Fetch-Site')&&req.headers.get('Sec-Fetch-Site')!=='same-origin')||
          Number(req.headers.get('Content-Length')||0)!==0||req.headers.has('Transfer-Encoding'))return deny();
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
