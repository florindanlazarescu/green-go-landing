import {mkdirSync,readFileSync,writeFileSync,unlinkSync,statSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {randomUUID} from 'node:crypto';
import {setTimeout as wait} from 'node:timers/promises';
import {connect} from './codex-stripe.mjs';
import {publish} from './build.mjs';
import {queries} from './queries.mjs';
import {partialCoverage} from './report.mjs';

const lock=new URL('data/sync.lock',import.meta.url);
export function locked(){
  try{return Date.now()-statSync(lock).mtimeMs<20*60000}catch(e){if(e.code!=='ENOENT')throw e;return false}
}
export async function exclusive(work){
  mkdirSync(new URL('data/',import.meta.url),{recursive:true});
  const id=randomUUID();
  try{writeFileSync(lock,id,{flag:'wx'})}
  catch(e){
    if(e.code!=='EEXIST')throw e;
    if(locked())throw Error('BUSY');
    unlinkSync(lock);
    writeFileSync(lock,id,{flag:'wx'});
  }
  try{return await work()}
  finally{if(readFileSync(lock,'utf8')===id)unlinkSync(lock)}
}
export async function collect(api,sql,deadline){
  let r=await api.analytics('execute_query_run',{sql});
  const query_run_id=r.id;
  if(!query_run_id)throw Error('STRIPE_RESPONSE');
  let delay=2000;
  // Even a cached query can complete at creation, before inline results are requested.
  do {
    if(Date.now()>deadline)throw Error('TIMEOUT');
    await wait(delay);delay=Math.min(5000,delay*2);
    r=await api.analytics('retrieve_query_run',{query_run_id,limit:1000});
  }while(['pending','queued','running'].includes(r.status));
  if(r.status!=='succeeded'||r.id!==query_run_id)throw Error('QUERY_FAILED');
  const refreshed=r.refreshed_at, total=Number(r.result?.row_count);
  const items=[],seen=new Set();
  for(;;){
    const inline=r.result?.inline;
    if(process.argv.includes('--diagnose'))console.log('Rezultat',r.status,total,inline?.rows?.length,r.refreshed_at,!!inline?.next_page_url, Object.keys(r.result||{}));
    if(r.id!==query_run_id||!Array.isArray(inline?.rows))throw Error('INCOMPLETE');
    for(const row of inline.rows)items.push(row.data);
    const page=inline.next_page_url;
    if(!page)break;
    if(seen.has(page)||items.length>=total||Date.now()>deadline)throw Error('INCOMPLETE');
    seen.add(page);
    r=await api.analytics('retrieve_query_run',{query_run_id,limit:1000,page});
  }
  if(items.length!==total || !Number.isFinite(Date.parse(refreshed)))throw Error('INCOMPLETE');
  return {refreshed,items};
}
export function imported(input,q=queries()){
  const {end,refreshed,days,contacts}=input;
  if(end!==q.end||!(Date.parse(refreshed)>=Date.parse(q.boundary)))throw Error('STALE');
  const syncedAt=new Date().toISOString();
  if(input.partialDay && input.partialDay!==q.partialDay)throw Error('STALE');
  const coverage=input.partialDay || days.some(row=>row.d===q.partialDay) ? partialCoverage(q,refreshed) : {};
  publish({end,...coverage,refreshed,days,contacts,syncedAt});
  return {syncedAt,end,...coverage};
}
export function sync(){
  return exclusive(async()=>{
    const api=await connect();
    try{
      const q=queries(),deadline=Date.now()+12*60000;
      const [a,b]=await Promise.all([collect(api,q.days,deadline),collect(api,q.contacts,deadline)]);
      const refreshed=Date.parse(a.refreshed)<=Date.parse(b.refreshed)?a.refreshed:b.refreshed;
      return imported({end:q.end,partialDay:q.partialDay,refreshed,days:a.items,contacts:b.items},q);
    }finally{api.close()}
  });
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  try{
    const res=process.argv[2]==='--import'
      ? await exclusive(()=>imported(JSON.parse(readFileSync(0,'utf8').replace(/^\uFEFF/,''))))
      : await sync();
    console.log(JSON.stringify(res));
  }catch(e){console.error('Sincronizare nereușită:',e.message);process.exitCode=1}
}
