import {forecastEngine} from '../src/forecast.mjs';
import {greenfield2027} from '../src/greenfield.mjs';
import {restaurantReport} from './restaurants.mjs';

const zone='Europe/Bucharest';
const calendar=new Intl.DateTimeFormat('sv-SE',{timeZone:zone});
const hour=new Intl.DateTimeFormat('en-GB',{timeZone:zone,hour:'2-digit',hourCycle:'h23'});
const maxBytes=64*1024;
const fields=(value,keys)=>value!==null && typeof value==='object' && !Array.isArray(value) &&
  Object.keys(value).length===keys.length && keys.every(k=>Object.hasOwn(value,k));
const date=d=>typeof d==='string' && /^\d{4}-\d{2}-\d{2}$/.test(d) &&
  Number.isFinite(Date.parse(d)) && new Date(d).toISOString().slice(0,10)===d;
const target=n=>n===null || (Number.isSafeInteger(n)&&n>0);

// All settings form one versioned document. History is exclusively server-owned.
function valid(input){
  if(!fields(input,['version','schedules','goals','capacity']))return false;
  const {version,schedules,goals,capacity}=input;
  if(!Number.isSafeInteger(version)||version<0||
    !Number.isFinite(capacity)||capacity<0.1||capacity>20||
    !Array.isArray(schedules)||schedules.length>800||
    !Array.isArray(goals)||goals.length>120)return false;
  const seen=new Set();
  for(const s of schedules){
    if(!fields(s,['key','d','from','to']))return false;
    const {key,d,from,to}=s;
    if(typeof key!=='string'||!date(d)||seen.has(key+d)||
      !Number.isInteger(from)||!Number.isInteger(to)||from<0||to>24||
      !(from<to||from===0&&to===0))return false;
    seen.add(key+d);
  }
  for(const g of goals){
    if(!fields(g,['month','orders','gross','net'])||typeof g.month!=='string'||
      !date(g.month+'-01')||seen.has(g.month)||![g.orders,g.gross,g.net].every(target))return false;
    seen.add(g.month);
  }
  return true;
}

// Limit streamed bodies too. Content-Length may be unavailable at the edge.
export async function forecastInput(request){
  const length=request.headers.get('Content-Length');
  if(!request.body || !/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(request.headers.get('Content-Type')) ||
    (length!==null && (!/^\d+$/.test(length)||Number(length)>maxBytes)))return null;
  const reader=request.body.getReader(),bytes=new Uint8Array(maxBytes);
  let end=0;
  try{
    for(;;){
      const {value,done}=await reader.read();
      if(done)break;
      if(end+value.byteLength>maxBytes){
        await reader.cancel();
        return null;
      }
      bytes.set(value,end);
      end+=value.byteLength;
    }
    if(length!==null&&end!==Number(length))return null;
    const input=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes.subarray(0,end)));
    return valid(input)?input:null;
  }catch{return null}
  finally{reader.releaseLock()}
}

// The PC download and the Stripe snapshot keep their original, validated schema.
export async function forecastDashboard(storage){
  const data=await storage.get(['snapshot','restaurantFacts','restaurantBook','forecast']);
  const snapshot=data.get('snapshot'),facts=data.get('restaurantFacts');
  if(!snapshot)return null;
  if(!facts||facts.syncedAt!==snapshot.syncedAt)return snapshot;
  const saved=data.get('forecast')||{version:0,schedules:[],goals:[],capacity:2,history:[]};
  return {...snapshot,restaurants:restaurantReport(facts,data.get('restaurantBook')),
    forecast:{monthly:[],annual:[],revised2027:null,...saved}};
}

// Both annual archives contain the same unrounded scenario sums as the
// browser, never the detailed restaurants, hours or business assumptions.
function annualTotals(year,issuedAt,days){
  const first=Date.parse(year+'-01-01'),last=Date.parse(year+'-12-31');
  if(!Array.isArray(days)||days.length!==(last-first)/86400000+1)return;
  const zero=()=>({orders:0,gross:0,net:0});
  const months=Array.from({length:12},(_,i)=>({
    month:year+'-'+String(i+1).padStart(2,'0'),...zero(),low:zero(),high:zero()
  }));
  function add(row,day){
    if(!Number.isFinite(day?.orders)||!Number.isFinite(day.gross)||
      !(day.net===null||Number.isFinite(day.net)))return false;
    row.orders+=day.orders;
    row.gross+=day.gross;
    row.net=row.net===null||day.net===null?null:row.net+day.net;
    return Number.isFinite(row.orders)&&Number.isFinite(row.gross)&&
      (row.net===null||Number.isFinite(row.net));
  }
  for(let i=0;i<days.length;i++){
    const day=days[i];
    if(day?.d!==new Date(first+i*86400000).toISOString().slice(0,10))return;
    const row=months[Number(day.d.slice(5,7))-1];
    if(!add(row,day)||!add(row.low,day.low)||!add(row.high,day.high))return;
  }
  return {year,issuedAt,months};
}

function annualReference(snapshot){
  const {forecast,refreshed}=snapshot;
  const now=Date.now(),anchor=snapshot.partialDay||snapshot.end;
  const year=String(Number(anchor.slice(0,4))+1);
  if(forecast.annual.some(r=>r.year===year)||anchor!==calendar.format(now)||
    Date.parse(refreshed)>now||!snapshot.restaurants.rows.length)return;
  const {days}=forecastEngine.project(snapshot,forecast,year+'-12-31',year+'-01-01');
  const entry=annualTotals(year,refreshed,days);
  if(entry)return [...forecast.annual,entry];
}

// Keep the initial annual model immutable. Capture the revised scenario just
// once from a December report, never after the forecast year has started.
function revisedReference(snapshot){
  const {forecast,refreshed}=snapshot;
  if(forecast.revised2027||!snapshot.restaurants.rows.length)return;
  const now=Date.now(),at=Date.parse(refreshed);
  if(!Number.isFinite(at)||at>now||!calendar.format(now).startsWith('2026-12-')||
    !calendar.format(at).startsWith('2026-12-'))return;
  try{
    const projection=greenfield2027.project(snapshot,forecast);
    return annualTotals('2027',refreshed,projection?.days);
  }catch{
    // Keep daily forecasts, settings and the original annual model available.
    // A later sync can try again without overwriting an archived revision.
    console.warn('Revised forecast unavailable');
  }
}

// Never revise a published monthly reference, including when a restaurant
// changes its holiday schedule later. Only capture a genuinely prospective
// horizon, during the same evening as the data (Europe/Bucharest).
function monthlyReference(snapshot){
  const {forecast,refreshed}=snapshot;
  const now=Date.now(),through=calendar.format(now),month=through.slice(0,7);
  if(forecast.monthly.some(r=>r.month===month)||Number(hour.format(now))<21||
    forecastEngine.cutoff(snapshot)!==through||snapshot.partialDay!==through||
    Date.parse(refreshed)>now)return;
  const end=new Date(Date.UTC(+month.slice(0,4),+month.slice(5,7),0)).toISOString().slice(0,10);
  if(through===end)return;
  const projection=forecastEngine.project(snapshot,forecast,end);
  if(projection.days.at(-1)?.d!==end)return;
  const actual=snapshot.restaurants.rows.filter(r=>r.d.startsWith(month)&&r.d<=through);
  // Keep the displayed monthly values and the original forecast for every
  // remaining day. Neither the restaurant list nor its schedule is needed later.
  function freeze(days,scenario){
    const remaining=days.map(day=>{
      const {orders,gross,net}=scenario?day[scenario]:day;
      return {d:day.d,orders,gross,net};
    });
    let orders=0,gross=0,net=0;
    for(const row of [...actual,...remaining]){
      orders+=row.orders;
      gross+=row.gross;
      net=net===null||row.net===null?null:net+row.net;
    }
    if(!Number.isFinite(orders)||!Number.isFinite(gross)||!(net===null||Number.isFinite(net)))return;
    const money=n=>n===null?null:Math.sign(n)*Math.round(Math.abs(n)/100)*100;
    return {orders:Math.round(orders),gross:money(gross),net:money(net),remaining};
  }
  const base=freeze(projection.days);
  if(!base)return;
  const variants={low:freeze(projection.days,'low'),high:freeze(projection.days,'high')};
  if(forecast.schedules.some(r=>r.d>through&&r.d<=end)){
    const normal=forecastEngine.project(snapshot,{schedules:forecast.schedules.filter(r=>r.d<=through)},end);
    if(normal.days.length===projection.days.length)variants.normal=freeze(normal.days);
  }
  return [...forecast.monthly,{month,issuedAt:refreshed,through,...base,variants}];
}

// Only tomorrow can be revised, from the evening report prepared today.
// Never synthesize past predictions from today's data, even after a missed sync.
function tomorrow(snapshot,settings){
  const now=Date.now(),today=calendar.format(now);
  if(Number(hour.format(now))<21 || forecastEngine.cutoff(snapshot)!==today ||
    !snapshot.restaurants.rows.length)return;
  const d=forecastEngine.add(today,1);
  const row=forecastEngine.project(snapshot,settings,d).days.find(r=>r.d===d);
  if(!row||!Number.isFinite(row.orders)||!Number.isFinite(row.gross)||
    !(row.net===null||Number.isFinite(row.net)))return;
  const oldest=forecastEngine.add(d,-89);
  const history=settings.history.filter(r=>r.d>=oldest && r.d<d);
  history.push({d,orders:row.orders,gross:row.gross,net:row.net,issuedAt:new Date(now).toISOString()});
  return history;
}

// These transactions are isolated from publication. In particular, preserve
// an existing evening snapshot on upgrade before the first sync replaces it.
export async function recordForecast(storage,{monthlyOnly=false}={}){
  try{
    await storage.transaction(async tx=>{
      // Daytime syncs only need to seed a missing annual reference.
      if(Number(hour.format(Date.now()))<21){
        const today=calendar.format(Date.now()),year=String(Number(today.slice(0,4))+1);
        const saved=await tx.get('forecast');
        if(saved?.annual?.some(r=>r.year===year)&&
          (saved.revised2027||!today.startsWith('2026-12-')))return;
      }
      const snapshot=await forecastDashboard(tx);
      if(!snapshot?.forecast)return;
      const monthly=monthlyReference(snapshot);
      const annual=annualReference(snapshot);
      const revision=revisedReference(snapshot);
      const history=monthlyOnly?undefined:tomorrow(snapshot,snapshot.forecast);
      const previous=snapshot.forecast;
      if(history||monthly||annual||revision)await tx.put('forecast',{...previous,
        revised2027:revision??previous.revised2027,
        annual:annual??previous.annual,monthly:monthly??previous.monthly,history:history??previous.history});
    });
  }catch{
    // Keep the last prediction. A later evening sync can retry safely.
    console.warn('Forecast history unavailable');
  }
}

export async function saveForecast(storage,input){
  if(!valid(input))return {status:400};
  return storage.transaction(async tx=>{
    const snapshot=await forecastDashboard(tx);
    if(!snapshot?.forecast)return {status:503};
    const previous=snapshot.forecast;
    if(input.version!==previous.version)return {status:409};
    const keys=new Set(snapshot.restaurants.rows.map(r=>r.key));
    if(input.schedules.some(s=>!keys.has(s.key)))return {status:400};
    // On the first save after an upgrade, capture what the user saw before
    // editing. The client never supplies the prediction archives.
    const forecast={...input,version:previous.version+1,history:previous.history,
      revised2027:revisedReference(snapshot)??previous.revised2027,
      annual:annualReference(snapshot)??previous.annual,
      monthly:monthlyReference(snapshot)??previous.monthly};
    forecast.history=tomorrow(snapshot,forecast)??previous.history;
    const state=await tx.get('state');
    await tx.put('forecast',forecast);
    await tx.put('state',{...state,forecastVersion:forecast.version});
    return {status:200,forecast};
  });
}
