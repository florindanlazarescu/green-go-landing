// GreenGO checkout exposes a number. Only a separate, authenticated read API
// can attest to presence or identify people. Never call a courier's check-in.
const backend='https://app.green-go.ro';
const countPath='/api/users/available-couriers';
const maxAge=45000;

async function getJSON(path,token){
  const headers={Accept:'application/json','Cache-Control':'no-cache'};
  if(token)headers.Authorization='Bearer '+token;
  const res=await fetch(backend+path,{method:'GET',headers,redirect:'manual',
    cache:'no-store',signal:AbortSignal.timeout(4500)});
  if(res.status!==200||!/^application\/json(?:\s*;|$)/i.test(res.headers.get('content-type')||''))return null;
  return res.json();
}

function roster(data){
  if(!Array.isArray(data?.couriers)||data.cursor!=null||data.complete===false)return null;
  const at=Date.parse(data.asOf),age=Date.now()-at;
  if(typeof data.asOf!=='string'||!Number.isFinite(at)||age>=maxAge||age< -5000)return null;
  const seen=new Set(),couriers=[];
  for(const item of data.couriers){
    if(!Number.isSafeInteger(item?.id)||item.id<=0||seen.has(item.id)||
      ![true,false,null].includes(item.online)||typeof item.available!=='boolean')return null;
    seen.add(item.id);
    if(item.online===false||item.online===null&&!item.available)continue;
    const name=typeof item.name==='string'?item.name.trim().replace(/\s+/gu,' '):'';
    if(!name||name.length>100||/[@<>\p{Cc}\p{Cf}]|\d{5}/u.test(name))return null;
    couriers.push({name,online:item.online,available:item.available});
  }
  return {asOf:new Date(at).toISOString(),couriers};
}

async function readBackend(env){
  const path=env.GREENGO_COURIERS_PATH,token=env.GREENGO_COURIERS_TOKEN;
  const configured=!!(path||token);
  if(typeof path==='string'&&/^\/api\/admin\/[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*$/.test(path)&&
    typeof token==='string'&&token.trim()){
    try{
      const feed=roster(await getJSON(path,token));
      if(feed)return feed;
    }catch{ /* The checkout count remains independent of the private roster. */ }
  }
  const available=await getJSON(countPath);
  if(!Number.isSafeInteger(available)||available<0)return null;
  return {asOf:new Date(Date.now()).toISOString(),available,...(configured?{rosterUnavailable:true}:{})};
}

// Coalesce simultaneous dashboard reads in the existing singleton. No database,
// alarms, Stripe jobs, or browser caches are involved.
export class CourierFeed {
  constructor(env){this.env=env}
  read(){
    if(this.pending)return this.pending;
    if(Date.now()<this.until)return this.value;
    this.pending=readBackend(this.env).catch(()=>null).then(value=>{
      this.value=value;
      // The cache must not extend a roster's remaining lifetime.
      this.until=value?Math.min(Date.now()+10000,Date.parse(value.asOf)+maxAge):Date.now()+3000;
      this.pending=null;
      return value;
    });
    return this.pending;
  }
}
