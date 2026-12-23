import { strict as assert } from 'node:assert';
import test from 'node:test';
import { startQueries, pollQueries } from '../cloud/stripe.mjs';
import { queries } from '../queries.mjs';
import { validate } from '../build.mjs';

const key = ['rk', 'live', 'mock'].join('_');
const input = queries('2026-03-30');
const base = 'https://api.stripe.com/v2/data/query_runs';
const state = { days: 'qrun_daily', contacts: 'qrun_contacts' };
const day = {
  d:'2026-03-29', currency:'ron', n:'1', gross:'3900', fees:'120',
  refunds:'0', ref_n:'0', missing:'0', identified_n:'1', disputed_n:'0',
  failed:'0', other_n:'0', s1:'1', s2:'0', s3:'0', s4:'0', hours:'10:1:3900'
};
const contact = { d:day.d, currency:'ron', prev_d:null, second_d:null, contacts:'1', payments:'1' };
const detailed = {...contact,next_d:null,third_d:null,fourth_d:null,fifth_d:null,known_gross:'3900'};
const run = (id, status, result) => ({
  id, object: 'v2.data.query_run', livemode: true, status, result,
  refreshed_at: id === state.days ? '2026-03-31T02:00:00Z' : '2026-03-31T01:00:00Z'
});
const page = (id, data, next_page_url = null, total = 1) => run(id, 'succeeded', {
  row_count: String(total), inline: { rows: [{data}], next_page_url }
});

test('Start persists only IDs, then handles cached and running queries, pagination and minor units',async()=>{
  const seen = [];
  let ready = false;
  const fetcher = async (target, options) => {
    const url = new URL(target);
    seen.push([target, options]);
    if(options.method === 'POST'){
      const {query} = JSON.parse(options.body);
      return Response.json(query.sql === input.days ? run(state.days, 'running') :
        run(state.contacts, 'succeeded', {file:{download_url:{url:'https://invalid.invalid'}}}));
    }
    if(url.pathname.endsWith(state.contacts))return Response.json(page(state.contacts,contact));
    if(!ready)return Response.json(run(state.days, 'running'));
    if(!url.searchParams.has('page')){
      return Response.json(page(state.days, day, base+'/'+state.days+'?limit=1000&page=next%2F%2B%3D',2));
    }
    return Response.json(page(state.days,{...day,d:input.end},null,2));
  };
  assert.deepEqual(await startQueries(key,input,fetcher),state);
  assert.deepEqual(await pollQueries(key,state,fetcher),{done:false,state});
  ready=true;
  const {done,...snapshot}=await pollQueries(key,state,fetcher);
  assert.equal(done,true);
  assert.equal(snapshot.refreshed,'2026-03-31T01:00:00.000Z');
  assert.equal(snapshot.days.length,2);
  assert.equal(snapshot.days[1].gross,3900);
  assert.equal(snapshot.contacts[0].prev_d,null);
  assert.equal(snapshot.contacts[0].second_d,null);
  validate({...snapshot,end:input.end});
  assert.equal(seen.length,7);
  for (const [i,[url,req]] of seen.entries()) {
    assert.equal(req.redirect,'manual');
    assert.equal(req.headers.Authorization,'Bearer '+key);
    assert.equal(req.headers['Stripe-Version'],'2026-10-28.preview');
    if(i<2){
      assert.equal(req.method,'POST');
      assert.equal(url,base);
      assert.deepEqual(JSON.parse(req.body),{query:{sql:i?input.contacts:input.days},dataset:'analytical',format:'csv'});
    }else{
      assert.equal(req.method,'GET');
      const parsed = new URL(url);
      assert.equal(parsed.origin,'https://api.stripe.com');
      assert.equal(parsed.searchParams.get('include[0]'),'result.inline');
      assert.equal(parsed.searchParams.get('limit'),'1000');
      assert.equal(parsed.searchParams.get('page'),i===6?'next/+=':null);
    }
  }
});

test('Rejects partial results, extra columns, mixed environments, identity changes and bad timestamps',async()=>{
  const original=page(state.days,day);
  for (const broken of [
    page(state.days,day,null,2), page(state.days,{...day,email:'should-not-appear'}),
    page(state.days,{...day,currency:'usd'}),page(state.days,{...day,gross:null}),
    {...original,livemode:false},{...original,id:state.contacts},{...original,refreshed_at:null}
  ]) {
    await assert.rejects(pollQueries(key,state,async url=>Response.json(
      url.includes(state.days)?broken:page(state.contacts,contact)
    )),/^Error: INCOMPLETE$/);
  }
});

test('daily amount groups survive pagination, including null for failed-only days',async()=>{
  const first={...day,amounts:'10:3900:1'};
  const last={...day,d:input.end,n:'0',gross:'0',fees:'0',identified_n:'0',failed:'1',
    s1:'0',hours:null,amounts:null};
  const result=async second=>pollQueries(key,state,async url=>{
    if(url.includes(state.contacts)) return Response.json(page(state.contacts,contact));
    const more=new URL(url).searchParams.has('page');
    return Response.json(page(state.days,more?second:first,more?null:base+'/'+state.days+'?page=x',2));
  });
  const {done,...snapshot}=await result(last);
  assert.equal(done,true);
  validate({...snapshot,end:input.end});
  assert.equal(snapshot.days[0].amounts,first.amounts);
  assert.equal(snapshot.days[1].amounts,null);
  for(const bad of [{...day,d:input.end},{...last,amounts:1},{...last,unexpected:'value'}]){
    await assert.rejects(result(bad),{message:'INCOMPLETE'});
  }
});

test('extended customer rows retain only calendar dates and integer aggregates across pages',async()=>{
  const next={...detailed,d:input.end,prev_d:day.d};
  const first={...detailed,next_d:input.end,second_d:input.end};
  const result=async second=>pollQueries(key,state,async url=>{
    const id=url.includes(state.days)?state.days:state.contacts;
    const more=new URL(url).searchParams.has('page');
    const row=id===state.days ? {...day,d:more?input.end:day.d} : more?second:first;
    return Response.json(page(id,row,more?null:base+'/'+id+'?page=x',2));
  });
  const {done,...snapshot}=await result(next);
  assert.equal(done,true);
  validate({...snapshot,end:input.end});
  assert.deepEqual(snapshot.contacts[0],{...first,contacts:1,payments:1,known_gross:3900});
  for(const bad of [
    {...next,known_gross:'1.2'}, {...next,known_gross:null}, {...next,known_gross:'9007199254740992'},
    {...next,next_d:1}, {...next,email:'unexpected'}, {...contact,d:input.end}
  ]) await assert.rejects(result(bad),{message:'INCOMPLETE'});
});

test('No requests to response-controlled hosts or paths, even when a page loops',async()=>{
  for(const link of [
    'https://other.invalid/v2/data/query_runs/qrun_daily?page=x',
    base+'/'+state.contacts+'?page=x',
    base+'/'+state.days+'?page=x&page=y',
    base+'/'+state.days+'?page=x',
  ]){
    const calls=[];
    await assert.rejects(pollQueries(key,state,async url=>{
      calls.push(url);
      return Response.json(url.includes(state.days)?page(state.days,day,link,3):page(state.contacts,contact));
    }),/^Error: INCOMPLETE$/);
    assert.equal(calls.length,link.endsWith('daily?page=x') && link.startsWith(base)?3:2);
    assert.ok(calls.every(target=>target.startsWith(base+'/')));
  }
  let requested=false;
  await assert.rejects(pollQueries(key,{...state,days:'qrun_bad/../id'},async()=>{requested=true}),/INCOMPLETE/);
  await assert.rejects(startQueries('wrong_key',input,async()=>{requested=true}),/ACCESS/);
  assert.equal(requested,false);
});

test('HTTP and terminal failures never echo private Stripe response bodies',async()=>{
  for(const [status, code] of [[401,'ACCESS'],[403,'ACCESS'],[429,'RETRY'],[503,'RETRY'],[400,'QUERY_FAILED'],[302,'QUERY_FAILED']]){
    await assert.rejects(startQueries(key,input,async()=>new Response('private',{status})),{message:code});
  }
  await assert.rejects(pollQueries(key,state,async()=>{throw Error('private')}),{message:'RETRY'});
  await assert.rejects(pollQueries(key,state,async url=>Response.json(
    run(url.includes(state.days)?state.days:state.contacts,'failed')
  )),{message:'QUERY_FAILED'});
});
