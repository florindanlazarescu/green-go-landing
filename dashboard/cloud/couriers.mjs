// GreenGO checkout exposes a public number. Only the Admin roster identifies
// people; it is read with the Worker's admin session. Never call a courier's check-in.
import {adminEnabled,createBackendAuth} from './backend-auth.mjs';

const backend='https://app.green-go.ro';
const countPath='/api/users/available-couriers';
const rosterPath='/api/admin/couriers';
// The browser polls once a minute; a roster stays valid long enough to survive one slow poll.
const maxAge=90000,cacheFor=55000,failureCacheFor=30000;
const isJSON=res=>res.status===200&&/^application\/json(?:\s*;|$)/i.test(res.headers.get('content-type')||'');

async function getCount(){
  const res=await fetch(backend+countPath,{method:'GET',headers:{Accept:'application/json','Cache-Control':'no-cache'},
    redirect:'manual',cache:'no-store',signal:AbortSignal.timeout(4500)});
  return isJSON(res)?res.json():null;
}

// First name plus the initial of the last word. Anything that looks like contact
// data or markup is replaced by the courier id.
export function displayName(id,name){
  const words=(name??'').trim().replace(/\s+/gu,' ').split(' ').filter(Boolean);
  const out=words.length===0?'':words.length===1?words[0]:
    words[0]+' '+Array.from(words.at(-1))[0].toUpperCase()+'.';
  return !out||out.length>100||/[@<>\p{Cc}\p{Cf}]|\d{5}/u.test(out)?'Curier #'+id:out;
}

function parseRoster(data){
  if(!Array.isArray(data?.couriers)||data.cursor!=null||data.complete===false)return null;
  const at=Date.parse(data.asOf),age=Date.now()-at;
  if(typeof data.asOf!=='string'||!Number.isFinite(at)||age>=maxAge||age<=-5000)return null;
  const seen=new Set(),couriers=[];
  for(const item of data.couriers){
    if(!Number.isSafeInteger(item?.id)||item.id<=0||seen.has(item.id)||typeof item.available!=='boolean'||
      item.name!==null&&typeof item.name!=='string')return null;
    seen.add(item.id);
    couriers.push({name:displayName(item.id,item.name),available:item.available});
  }
  return {asOf:new Date(at).toISOString(),couriers};
}

async function readRoster(auth){
  const res=await auth.authorizedFetch(backend+rosterPath,{method:'GET',
    headers:{Accept:'application/json','Cache-Control':'no-cache'},redirect:'manual',
    cache:'no-store',signal:AbortSignal.timeout(4500)});
  if(!res)return null;
  if(!isJSON(res)){
    await res.body?.cancel().catch(()=>{});
    return null;
  }
  return parseRoster(await res.json());
}

async function readBackend(env,auth){
  const configured=adminEnabled(env);
  if(configured){
    try{
      const feed=await readRoster(auth);
      if(feed)return feed;
    }catch{ /* The checkout count remains independent of the private roster. */ }
  }
  const available=await getCount();
  if(!Number.isSafeInteger(available)||available<0)return null;
  return {asOf:new Date(Date.now()).toISOString(),available,...(configured?{rosterUnavailable:true}:{})};
}

// Coalesce simultaneous dashboard reads in the existing singleton. No database,
// alarms, Stripe jobs, or browser caches are involved.
export class CourierFeed {
  constructor(env,auth=createBackendAuth(env)){this.env=env;this.auth=auth}
  read(){
    if(this.pending)return this.pending;
    if(Date.now()<this.until)return this.value;
    this.pending=readBackend(this.env,this.auth).catch(()=>null).then(value=>{
      this.value=value;
      // The cache must not extend a roster's remaining lifetime.
      this.until=value?Math.min(Date.now()+cacheFor,Date.parse(value.asOf)+maxAge):Date.now()+failureCacheFor;
      this.pending=null;
      return value;
    });
    return this.pending;
  }
}
