import {adminEnabled,createBackendAuth} from './backend-auth.mjs';

// Match the Android admin screen's unpaginated active-order search. No date
// filter: an open order from yesterday must remain visible after midnight.
const endpoint='https://app.green-go.ro/api/deliveries/search';
const statuses=['IN_PROGRESS','ACCEPTED','READY_TO_PICK','PICKED_UP'];
const body=JSON.stringify({queryFilter:{AllDeliveries:{}},merchants:[],statuses});
const positive=n=>Number.isSafeInteger(n)&&n>0;
const localClock=new Intl.DateTimeFormat('sv-SE',{
  timeZone:'Europe/Bucharest',year:'numeric',month:'2-digit',day:'2-digit',
  hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'
});

export function deliveriesEnabled(env){
  return adminEnabled(env);
}
export function deliveryInterval(env){
  return env?.GREENGO_DELIVERIES_INTERVAL==='15'?15:120;
}

// Normalize instants and the Android API's legacy wall clock format. Never
// interpret an offset-free ISO timestamp using the Worker's own time zone.
function instant(value){
  if(value==null||value==='')return null;
  if(typeof value!=='string')throw Error('INVALID_TIME');
  const raw=value.trim();
  const day=raw.slice(0,10),midnight=Date.parse(day+'T00:00:00Z');
  if(!Number.isFinite(midnight)||new Date(midnight).toISOString().slice(0,10)!==day)
    throw Error('INVALID_TIME');
  if(/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,9})?(?:Z|[+-]\d\d:\d\d)$/.test(raw)){
    const time=Date.parse(raw);
    if(Number.isFinite(time))return new Date(time).toISOString();
  }
  if(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(raw)){
    const wall=Date.parse(raw.replace(' ','T')+'Z');
    // The earlier occurrence wins when the autumn clock change repeats an hour.
    for(const offset of [3,2]){
      const time=wall-offset*3600000;
      if(Number.isFinite(time)&&localClock.format(time)===raw)return new Date(time).toISOString();
    }
  }
  throw Error('INVALID_TIME');
}

function merchant(value){
  if(typeof value!=='string'||value.length>100||/[@<>\p{Cc}\p{Cf}]|(?:\d[\s().+-]*){7}|https?:|www\./iu.test(value))return null;
  const name=value.trim().replace(/\s+/gu,' ');
  if(!/\p{L}/u.test(name)||/\b(?:strada|str\.|bulevardul|bd\.|bloc|apartament|scara|nr\.|cod poștal)\s/iu.test(name))return null;
  return name;
}
function courier(value){
  if(typeof value!=='string'||value.length>100||!/^[\p{L}\p{M} ’'.-]+$/u.test(value))return null;
  const names=value.trim().split(/ +/);
  if(!names.every(name=>/^\p{L}/u.test(name)))return null;
  return names.length>1?names[0]+' '+Array.from(names.at(-1))[0].toUpperCase()+'.':names[0];
}

function normalize(batch,pickupIsName){
  const entries=batch?.deliveries;
  if(!Array.isArray(entries)||batch.cursor!=null||batch.nextCursor!=null||batch.page!=null||
    batch.pagination!=null||batch.hasMore===true||batch.hasNext===true||batch.partial===true||
    (batch.complete!==undefined&&batch.complete!==true)||
    (batch.total!=null&&batch.total!==entries.length))return null;
  const seen=new Set(),deliveries=[];
  for(const item of entries){
    if(!positive(item?.orderId)||seen.has(item.orderId)||typeof item.status!=='string')return null;
    seen.add(item.orderId);
    const status=item.status.trim().toUpperCase(),amount=item.chargedTotalCents??null;
    if(!statuses.includes(status)||(amount!==null&&(!Number.isSafeInteger(amount)||amount<0)))return null;
    const restaurant=merchant(item.merchantName)||(pickupIsName&&merchant(item.pickupAddress))||
      (positive(item.merchantId)?'Restaurant #'+item.merchantId:'Restaurant neidentificat');
    deliveries.push({
      orderId:item.orderId,status,restaurant,courier:courier(item.courierName),
      created:instant(item.creationTime),deadline:status==='PICKED_UP'?null:instant(item.pickUpTime),
      pickedUp:instant(item.courierPickedUpTime),amount
    });
  }
  return {asOf:new Date(Date.now()).toISOString(),deliveries};
}

async function load(env,auth){
  const res=await auth.authorizedFetch(endpoint,{
    method:'POST',body,redirect:'manual',cache:'no-store',signal:AbortSignal.timeout(8000),
    headers:{Accept:'application/json','Content-Type':'application/json'}
  });
  if(!res)return null;
  if(res.status!==200||res.redirected||res.headers.has('content-range')||
    !/^application\/json(?:\s*;|$)/i.test(res.headers.get('content-type')||'')){
    await res.body?.cancel();
    return null;
  }
  return normalize(await res.json(),env.GREENGO_PICKUP_IS_NAME==='true');
}

// A single in-memory snapshot per Durable Object. Never persist order data or
// pass an upstream failure off as a successful response with no active orders.
export class DeliveryFeed {
  #env;
  #auth;
  #pending;
  #snapshot;
  #until=0;
  constructor(env,auth=createBackendAuth(env)){this.#env=env;this.#auth=auth}
  async read(){
    if(!deliveriesEnabled(this.#env))return {configured:false};
    if(this.#pending)return this.#pending;
    if(this.#snapshot&&Date.now()<this.#until)return this.#snapshot;
    this.#snapshot=null;
    this.#pending=load(this.#env,this.#auth).catch(()=>null).then(result=>{
      if(result){
        this.#snapshot=result;
        this.#until=Date.now()+(deliveryInterval(this.#env)===15?14000:115000);
      }
      this.#pending=null;
      return result;
    });
    return this.#pending;
  }
}
