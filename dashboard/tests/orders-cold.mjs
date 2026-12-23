import test from 'node:test';
import assert from 'node:assert/strict';
import {LiveJobs} from '../cloud/live.mjs';
import {digest} from '../cloud/restaurants.mjs';

const env={ACCESS_TEAM_DOMAIN:'team.invalid',ACCESS_AUD:'mock',
  STRIPE_READ_KEY:'rk_live_fake_sql',STRIPE_DIRECT_KEY:'rk_live_fake_direct'};
const day='2026-03-21',syncedAt='2026-03-21T18:00:00.000Z';
const snapshot={end:'2026-03-20',partialDay:day,refreshed:syncedAt,syncedAt,contacts:[],days:[
  {d:day,currency:'ron',n:1,gross:4200,fees:150,refunds:0,ref_n:0,missing:0,
    identified_n:0,disputed_n:0,failed:0,other_n:0,s1:1,s2:0,s3:0,s4:0,
    hours:'19:1:4200',amounts:'19:4200:1'}
]};
const payment={object:'charge',id:'ch_ColdTest',created:Date.parse(syncedAt)/1000-60,
  livemode:true,status:'succeeded',captured:true,disputed:false,amount:4200,amount_refunded:0,
  currency:'ron',transfer_data:{destination:'acct_ColdTest'},metadata:{order_id:'GG-125'},
  billing_details:{name:'Nume de test',email:'cold@example.invalid'}};

function fixture(){
  const data={state:{syncedAt},snapshot:structuredClone(snapshot)};
  const db={get:async key=>structuredClone(data[key]),put:()=>assert.fail('Orders must not write storage')};
  let reads=0;
  const api={async directReport(key,now,fetcher,collector){
    reads++;
    assert.equal(key,env.STRIPE_DIRECT_KEY);
    collector.add(payment,day,19);
    return structuredClone(snapshot);
  }};
  const jobs=new LiveJobs(db,{...env},{},api);
  return {jobs,data,api,reads:()=>reads};
}

test('Concurrent cold viewers share one rebuild, then reuse it after restaurant names arrive',async()=>{
  const {jobs,data,reads}=fixture();
  const [first,second]=await Promise.all([jobs.orders(),jobs.orders()]);
  assert.deepEqual(first,second);
  assert.equal(first.syncedAt,syncedAt);
  assert.equal(first.rows.length,1);
  assert.equal(first.rows[0].client,payment.billing_details.name);
  assert.match(first.rows[0].restaurant,/^Restaurant · /);
  assert.equal(reads(),1);
  data.state.restaurantVersion=syncedAt;
  data.restaurantBook={rows:[{rid:await digest(payment.transfer_data.destination),brand:'Bistro test'}]};
  const fresh=await jobs.orders();
  assert.equal(fresh.rows[0].restaurant,'Bistro test');
  assert.equal(fresh.rows[0].id,first.rows[0].id);
  assert.equal(reads(),1);
  assert.doesNotMatch(JSON.stringify(data),/cold@example|Nume de test|GG-125|ch_ColdTest|acct_ColdTest/);
});

test('Absent sync state or a disabled direct API cannot initiate a cold read',async()=>{
  const {jobs,data,reads}=fixture();
  for(const state of [undefined,{}, {syncedAt:null}]){
    data.state=state;
    assert.equal(await jobs.orders(),null);
  }
  data.state={syncedAt};
  delete jobs.env.STRIPE_DIRECT_KEY;
  assert.equal(await jobs.orders(),null);
  assert.equal(reads(),0);
});

test('A stale rebuild is rejected for all waiting viewers and can be retried',async()=>{
  const {jobs,api,reads}=fixture();
  const read=api.directReport;
  api.directReport=async(...args)=>({...await read(...args),refreshed:'2026-03-21T17:59:30.000Z'});
  await Promise.all([assert.rejects(jobs.orders(),/STALE/),assert.rejects(jobs.orders(),/STALE/)]);
  assert.equal(reads(),1);
  api.directReport=read;
  assert.equal((await jobs.orders()).rows.length,1);
  assert.equal(reads(),2);
});

test('A snapshot published during the cold read supersedes its in-flight results',async()=>{
  const {jobs,data,api}=fixture();
  const read=api.directReport;
  api.directReport=async(...args)=>{
    const report=await read(...args);
    data.snapshot.syncedAt=data.state.syncedAt='2026-03-21T18:00:15.000Z';
    return report;
  };
  assert.equal(await jobs.orders(),null);
});

test('First customer request shares one legacy Connect lookup and never changes the LIVE feed or the backup',async()=>{
  const {jobs,data,api,reads}=fixture();
  jobs.templates.restaurants='test';
  const version='2026-03-21T18:01:00Z';
  data.state.restaurantVersion=version;
  const read=api.directReport;
  api.directReport=(key,now,fetcher,collector)=>read(key,now,fetcher,{
    add(c,d){collector.add({...c,metadata:{}},d)}
  });
  let alarms=0;
  jobs.db.transaction=async fn=>fn({
    get:jobs.db.get,
    put:async(k,v)=>{assert.equal(k,'state');data.state=structuredClone(v)},
    setAlarm:async()=>{alarms++}
  });
  assert.equal((await jobs.customers(day,day)).pending,true);
  assert.equal((await jobs.customers(day,day)).pending,true);
  assert.equal(alarms,1);
  assert.equal((await jobs.orders()).rows[0].order,null);
  data.state.customerBook=true;
  delete data.state.menu;
  data.state.restaurantVersion='2026-03-21T18:05:00Z';
  data.restaurantBook={asOf:data.state.restaurantVersion,rows:[{d:day,brand:'Bistro test',
    rid:await digest(payment.transfer_data.destination),n:1,
    matches:(await digest('charge:'+payment.id))+':'+(await digest('order:GG-125'))}]};
  const next=await jobs.customers(day,day);
  assert.equal(next.pending,false);
  assert.equal(next.report.active,1);
  assert.doesNotMatch(JSON.stringify(next),/cold@example|GG-125|orderKey|customerKey/);
  assert.equal((await jobs.orders()).rows[0].orderKey,undefined);
  assert.equal(alarms,1);
  assert.equal(reads(),1);
  assert.deepEqual(data.snapshot,snapshot);
});
