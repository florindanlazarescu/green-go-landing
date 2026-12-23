import test from 'node:test';
import assert from 'node:assert/strict';
import {forecastDashboard,forecastInput,recordForecast,saveForecast} from '../cloud/forecast.mjs';
import {LiveJobs} from '../cloud/live.mjs';
import {directReport} from '../cloud/direct.mjs';
import {forecastEngine} from '../src/forecast.mjs';
import {greenfield2027} from '../src/greenfield.mjs';

const key='r-0123456789abcdef';
const closed={d:'2026-12-19',key,from:0,to:0};
const goal={month:'2026-12',orders:250,gross:1700000,net:null};
const config={version:0,schedules:[closed],goals:[goal],capacity:2.5};
const evening=Date.parse('2026-12-18T19:00:00Z');
const body=(s,headers={})=>new Request('https://dashboard.example.invalid/api/forecast',{
  method:'POST',headers:{'Content-Type':'application/json; charset=utf-8',...headers},body:s
});

test('Only bounded settings are accepted. Clients cannot post history or duplicate overrides',async()=>{
  const json=JSON.stringify(config);
  assert.deepEqual(await forecastInput(body(json)),config);
  assert.equal(await forecastInput(body(json,{'Content-Length':'2'})),null);
  assert.equal(await forecastInput(body(json+' '.repeat(65536))),null);
  assert.equal(await forecastInput(body(new Uint8Array([0xff]))),null);
  for(const payload of [
    null,{},[],{...config,history:[]},{...config,monthly:[]},{...config,annual:[]},{...config,revised2027:null},
    {...config,version:-1},{...config,version:'0'},
    ...[0,0.09,21,'1',null].map(capacity=>({...config,capacity})),
    ...[[goal,goal],[{...goal,month:'2026-13'}],[{...goal,orders:0}],[{...goal,gross:0.01}]]
      .map(goals=>({...config,goals})),
    ...[[closed,closed],[{...closed,comment:'private'}],[{...closed,d:'2026-02-29'}],
      [{...closed,from:17,to:12}],[{...closed,from:9,to:9}],[{...closed,to:25}],[{...closed,to:3.5}]]
      .map(schedules=>({...config,schedules}))
  ])assert.equal(await forecastInput(body(JSON.stringify(payload))),null);
});

// Each transaction sees a private copy and commits only when successful.
class Store {
  data=new Map();
  async get(k){return structuredClone(this.data.get(k))}
  async transaction(fn){
    const data=structuredClone(this.data);
    const result=await fn({
      get:async k=>Array.isArray(k)?new Map(k.map(x=>[x,data.get(x)])):data.get(k),
      put:async(k,v)=>{
        if(k===this.fail)throw Error('Storage unavailable');
        data.set(k,structuredClone(v));
      },
      setAlarm:async()=>{}
    });
    this.data=data;
    return result;
  }
}
function fixture(time=evening){
  const db=new Store(),stamp=new Date(time).toISOString();
  const d=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Bucharest'}).format(time);
  const days=Array.from({length:14},(_,i)=>({d:forecastEngine.add(d,i-13),n:2,gross:8000,hours:'13:1:3000,19:1:5000'}));
  const rows=days.map(({d})=>({d,rid:key.slice(2)+'f'.repeat(16),n:2,gross:8000,refunds:0,ref_n:0,
    missingFees:0,fees:150,missingApp:0,app:600,exceptional:0,disputed:0,orders:2,unverified:0,
    hours:[[13,1,3000],[19,1,5000]]}));
  db.data.set('snapshot',{end:forecastEngine.add(d,-1),partialDay:d,refreshed:stamp,syncedAt:stamp,days});
  db.data.set('restaurantFacts',{syncedAt:stamp,rows});
  db.data.set('state',{revision:12});
  return db;
}

test('At 21:00 Bucharest the prediction can still change with a schedule save. Midnight freezes it',async t=>{
  t.mock.timers.enable({apis:['Date'],now:evening-1});
  const db=fixture();
  await recordForecast(db);
  assert.equal(await db.get('forecast'),undefined);
  t.mock.timers.tick(1);
  await recordForecast(db);
  assert.deepEqual((await db.get('forecast')).history,[
    {d:closed.d,orders:2,gross:8000,net:450,issuedAt:new Date(evening).toISOString()}
  ]);
  t.mock.timers.tick(10000);
  const {status,forecast}=await saveForecast(db,config);
  assert.equal(status,200);
  assert.deepEqual(forecast.history,[
    {d:closed.d,orders:0,gross:0,net:0,issuedAt:new Date(evening+10000).toISOString()}
  ]);
  assert.equal(forecast.version,1);
  assert.equal((await saveForecast(db,config)).status,409);
  assert.deepEqual(await db.get('state'),{revision:12,forecastVersion:1});
  const next={...config,version:1,schedules:[{...closed,from:11,to:17}]};
  assert.equal((await saveForecast(db,{...next,schedules:[{...closed,key:'unknown'}]})).status,400);
  const partial=await saveForecast(db,next);
  assert.equal(partial.forecast.history[0].orders,1);
  assert.equal(partial.forecast.history[0].gross,3000);
  t.mock.timers.tick(3*3600000);
  const changed=await saveForecast(db,{...next,version:2,schedules:[]});
  assert.deepEqual(changed.forecast.history,partial.forecast.history);
  t.mock.timers.tick(21*3600000);
  await recordForecast(db);
  assert.deepEqual((await db.get('forecast')).history,partial.forecast.history,'No backfill from a stale sync');
  db.data.get('restaurantFacts').syncedAt='stale';
  assert.equal((await db.transaction(tx=>forecastDashboard(tx))).forecast,undefined);
  assert.equal((await saveForecast(db,{...next,version:3})).status,503);
});

test('Summer clock, bounded history and missing settlement preserve null earnings',async t=>{
  const summer=Date.parse('2026-06-30T18:00:00Z');
  t.mock.timers.enable({apis:['Date'],now:summer});
  const db=fixture(summer);
  db.data.get('restaurantFacts').rows[0].missingFees=1;
  const history=Array.from({length:98},(_,i)=>({d:forecastEngine.add('2026-07-01',i-98),
    net:100,gross:2000,orders:1,issuedAt:new Date(summer-(98-i)*86400000).toISOString()}));
  db.data.set('forecast',{...config,history});
  await recordForecast(db);
  const after=await db.get('forecast');
  assert.equal(after.history.length,90);
  assert.deepEqual(after.history.slice(0,-1),history.slice(-89));
  assert.equal(after.history.at(-1).d,'2026-07-01');
  assert.equal(after.history.at(-1).net,null);
  assert.deepEqual(after.monthly,[],'No prospective days left in June. Do not archive actuals as a forecast');
});

test('Monthly reference freezes displayed totals once and preserves unrounded daily forecasts across edits and year-end',async t=>{
  t.mock.timers.enable({apis:['Date'],now:evening});
  const db=fixture();
  const legacy={...config,schedules:[{...closed,from:11,to:17}],history:[]};
  db.data.set('forecast',legacy);
  // A settings change before the first sync must freeze the old assumptions.
  const {forecast}=await saveForecast(db,config);
  const [reference]=forecast.monthly;
  assert.equal(reference.month,'2026-12');
  assert.equal(reference.issuedAt,new Date(evening).toISOString());
  assert.equal(reference.through,'2026-12-18');
  assert.equal(reference.orders,53);
  assert.equal(reference.variants.normal.orders,54);
  assert.equal(reference.variants.normal.gross,216000);
  assert.equal(reference.variants.high.orders,53);
  assert.equal(reference.variants.low.orders,53);
  assert.equal(reference.gross,211000);
  assert.equal(reference.net,11900);
  assert.equal(reference.remaining.length,13);
  assert.deepEqual(reference.remaining[0],{d:closed.d,orders:1,gross:3000,net:168.75});
  assert.equal(reference.remaining.at(-1).d,'2026-12-31');
  assert.equal(forecast.history[0].orders,0,'Daily forecast uses the new schedule');
  assert.equal((await saveForecast(db,{...config,version:1,monthly:[]})).status,400);
  await recordForecast(db);
  assert.deepEqual((await db.get('forecast')).monthly,[reference]);
  // Same time of day, but a prior day's report cannot create a new monthly reference.
  t.mock.timers.tick(14*86400000);
  await recordForecast(db);
  assert.deepEqual((await db.get('forecast')).monthly,[reference]);
  const next=fixture(Date.now());
  next.data.set('forecast',await db.get('forecast'));
  next.data.get('restaurantFacts').rows.at(-1).missingFees=1;
  await recordForecast(next);
  const after=await next.get('forecast');
  assert.equal(after.monthly.length,2);
  assert.deepEqual(after.monthly[0],reference);
  assert.equal(after.monthly[1].month,'2027-01');
  assert.equal(after.monthly[1].orders,62,'Only January sales and January projections');
  assert.equal(after.monthly[1].remaining.length,30);
  assert.equal(after.monthly[1].net,null);
  assert.equal(after.monthly[1].remaining[0].net,null);
});

test('Annual references use only the next calendar year and remain unchanged after settings edits',async t=>{
  const noon=evening-9*3600000;
  t.mock.timers.enable({apis:['Date'],now:noon});
  const db=fixture(noon);
  const jan={...closed,d:'2027-01-01',from:11,to:17};
  db.data.set('forecast',{...config,schedules:[jan],monthly:[],history:[]});
  // The pre-write path must capture the currently displayed projection
  // even when a new release is installed before the evening close.
  await recordForecast(db,{monthlyOnly:true});
  const initial=await db.get('forecast');
  const [reference]=initial.annual;
  assert.equal(reference.year,'2027');
  assert.equal(reference.issuedAt,new Date(noon).toISOString());
  assert.equal(reference.months.length,12);
  assert.deepEqual(initial.monthly,[]);
  assert.deepEqual(initial.history,[]);
  const january={orders:61,gross:243000,net:13668.75};
  assert.deepEqual(reference.months[0],{month:'2027-01',...january,low:january,high:january});
  assert.equal(reference.months[1].orders,56);
  assert.equal(reference.months.at(-1).month,'2027-12');
  assert.equal(reference.months.reduce((n,r)=>n+r.orders,0),729);
  assert.ok(JSON.stringify(reference).length<3000);
  const saved=await saveForecast(db,config);
  assert.deepEqual(saved.forecast.annual,[reference]);
  assert.equal((await saveForecast(db,{...config,version:1,annual:[]})).status,400);
  await recordForecast(db);
  assert.deepEqual((await db.get('forecast')).annual,[reference]);
  // New report year, new archive, including leap day. First settings save
  // uses the same assumptions as the displayed report before the change.
  t.mock.timers.tick(14*86400000);
  const next=fixture(Date.now());
  next.data.set('forecast',saved.forecast);
  next.data.get('restaurantFacts').rows[2].missingFees=1;
  const after=await saveForecast(next,{...config,version:1,schedules:[{...closed,d:'2028-01-01'}]});
  assert.equal(after.forecast.annual.length,2);
  assert.deepEqual(after.forecast.annual[0],reference);
  const leap=after.forecast.annual[1];
  assert.equal(leap.year,'2028');
  assert.equal(leap.months[0].orders,62);
  assert.equal(leap.months[1].orders,58);
  assert.equal(leap.months[1].net,null);
  assert.equal(leap.months[1].low.net,null);
  assert.equal(leap.months[1].high.net,null);
});

test('December revision is archived once, independently of the original year, even on a daytime upgrade',async t=>{
  const noon=evening-9*3600000;
  t.mock.timers.enable({apis:['Date'],now:noon});
  const db=fixture(noon);
  const legacy={...config,annual:[{year:'2027',issuedAt:new Date(noon-86400000).toISOString(),
    months:[{month:'2027-01',orders:1}]}],monthly:[],history:[]};
  db.data.set('forecast',legacy);
  const amount=x=>({orders:x,gross:10*x,net:x/2});
  const project=t.mock.method(greenfield2027,'project',()=>({days:Array.from({length:365},(_,i)=>({
    d:forecastEngine.add('2027-01-01',i),...amount(1),low:amount(0.5),high:amount(1.5),
    hours:[1],restaurants:[{}]
  }))}));
  await recordForecast(db,{monthlyOnly:true});
  const saved=await db.get('forecast');
  const {revised2027,...unchanged}=saved;
  assert.deepEqual(unchanged,legacy);
  assert.equal(revised2027.issuedAt,new Date(noon).toISOString());
  assert.equal(revised2027.year,'2027');
  assert.equal(revised2027.months.length,12);
  assert.deepEqual(revised2027.months[1],{month:'2027-02',...amount(28),low:amount(14),high:amount(42)});
  assert.equal(revised2027.months.reduce((n,r)=>n+r.orders,0),365);
  const changed=await saveForecast(db,{...config,capacity:4});
  assert.deepEqual(changed.forecast.revised2027,revised2027);
  assert.deepEqual(changed.forecast.annual,legacy.annual);
  assert.equal((await saveForecast(db,{...config,version:1,revised2027:null})).status,400);
  await recordForecast(db);
  assert.equal(project.mock.callCount(),1);
});

test('An unavailable revision never blocks existing archives, and cannot be backfilled after year-end',async t=>{
  t.mock.timers.enable({apis:['Date'],now:evening});
  const db=fixture();
  t.mock.method(console,'warn',()=>{});
  const project=t.mock.method(greenfield2027,'project',()=>{throw Error('Missing inputs')});
  const {forecast}=await saveForecast(db,config);
  assert.equal(forecast.revised2027,null);
  assert.equal(forecast.annual.length,1);
  assert.equal(forecast.history.length,1);
  assert.equal(forecast.monthly.length,1);
  project.mock.mockImplementation(()=>({days:[]}));
  await recordForecast(db);
  assert.equal((await db.get('forecast')).revised2027,null);
  assert.equal(project.mock.callCount(),2);
  t.mock.timers.tick(14*86400000);
  await recordForecast(db);
  assert.equal(project.mock.callCount(),2);
});

test('The revised archive matches each monthly sum from the browser model on a synthetic report',async t=>{
  t.mock.timers.enable({apis:['Date'],now:evening+3*3600000});
  const db=fixture();
  db.data.set('forecast',{...config,schedules:[{...closed,d:'2027-01-03'}],history:[]});
  const before=await db.transaction(tx=>forecastDashboard(tx));
  const {days}=greenfield2027.project(before,before.forecast);
  await recordForecast(db,{monthlyOnly:true});
  const {revised2027}=await db.get('forecast');
  assert.equal(revised2027.months.length,12);
  assert.equal(revised2027.issuedAt,before.refreshed);
  for(const entry of revised2027.months){
    const subset=days.filter(day=>day.d.startsWith(entry.month));
    for(const select of [r=>r,r=>r.low,r=>r.high])for(const field of ['orders','gross','net']){
      const expected=subset.reduce((total,row)=>total+select(row)[field],0);
      assert.equal(select(entry)[field],expected);
    }
  }
});

test('LiveJobs freezes an evening estimate independently of report publication',async t=>{
  t.mock.timers.enable({apis:['Date'],now:evening});
  const db=new Store();
  const env={STRIPE_READ_KEY:'rk_live_test_sql',STRIPE_DIRECT_KEY:'rk_live_test_direct',
    ACCESS_TEAM_DOMAIN:'team.invalid',ACCESS_AUD:'mock'};
  const charges=Array.from({length:14},(_,i)=>({
    object:'charge',id:'ch_test'+i,created:evening/1000-i*86400-3600,livemode:true,
    amount:2500,amount_refunded:0,status:'succeeded',captured:true,disputed:false,
    customer:null,currency:'ron',metadata:{order_id:'order_'+i},application_fee_amount:300,
    transfer_data:{destination:'acct_test'},transfer:'tr_test',
    balance_transaction:{object:'balance_transaction',currency:'ron',amount:2500,fee:100}
  }));
  const fake=async()=>Response.json({object:'list',has_more:false,url:'/v1/charges',data:charges});
  const jobs=new LiveJobs(db,env,{restaurants:'mock'},{
    directReport:(key,now,fetcher,collector)=>directReport(key,now,fake,collector)
  });
  const sync=async()=>{
    await jobs.start('manual');
    t.mock.timers.tick(200);
    await jobs.step();
    assert.equal((await jobs.status()).failure,null);
    assert.equal((await db.get('snapshot')).syncedAt,new Date(Date.now()).toISOString());
  };
  await sync();
  const recorded=await db.get('forecast');
  assert.equal(recorded.history[0].gross,2500);
  assert.equal(recorded.history[0].net,200);
  // Simulate deployment over the previous Worker, with a successful evening
  // report but no monthly reference yet. Next sync brings a changed amount.
  delete db.data.get('forecast').monthly;
  delete db.data.get('forecast').annual;
  charges[0].amount=charges[0].balance_transaction.amount=5000;
  t.mock.timers.tick(61000);
  await sync();
  const migrated=await db.get('forecast');
  assert.deepEqual(migrated.monthly,recorded.monthly);
  assert.deepEqual(migrated.annual,recorded.annual);
  assert.equal(migrated.annual[0].issuedAt,new Date(evening+200).toISOString());
  assert.equal(migrated.monthly[0].issuedAt,new Date(evening+200).toISOString());
  assert.notEqual(migrated.history[0].issuedAt,recorded.history[0].issuedAt);
  assert.equal((await db.get('snapshot')).days.at(-1).gross,5000);
  db.fail='forecast';
  t.mock.timers.tick(61000);
  t.mock.method(console,'warn',()=>{});
  await sync();
  assert.deepEqual(await db.get('forecast'),migrated);
  assert.equal(console.warn.mock.callCount(),1);
});
