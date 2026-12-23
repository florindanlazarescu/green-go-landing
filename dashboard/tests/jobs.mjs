import {strict as assert} from 'node:assert';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {runInNewContext} from 'node:vm';
import {Jobs, isSyncHour} from '../cloud/jobs.mjs';
import {LiveJobs} from '../cloud/live.mjs';
import {reportWindow, validate} from '../report.mjs';

const templates = Object.fromEntries([['days','plati'],['contacts','clienti']].map(([key,file]) =>
  [key,readFileSync(new URL('../sql/'+file+'.sql',import.meta.url),'utf8')]));
const env={ACCESS_TEAM_DOMAIN:'team.invalid',ACCESS_AUD:'mock',STRIPE_READ_KEY:['rk','live','mock'].join('_')};
const ids={days:'qrun_daily',contacts:'qrun_contacts'};
const end='2026-03-29', start=Date.parse('2026-03-30T09:00:00Z');
const complete={
  done:true,refreshed:'2026-03-30T04:00:00.000Z',
  days:[
    {d:'2026-03-28',currency:'ron',n:1,gross:4200,fees:150,refunds:500,ref_n:1,missing:0,
      identified_n:1,disputed_n:0,failed:1,other_n:0,s1:1,s2:0,s3:0,s4:0,hours:'13:1:4200'},
    {d:end,currency:'ron',n:2,gross:19000,fees:400,refunds:0,ref_n:0,missing:0,
      identified_n:2,disputed_n:0,failed:0,other_n:0,s1:0,s2:1,s3:1,s4:0,hours:'12:1:7000,19:1:12000'}
  ],
  contacts:[
    {d:'2026-03-28',currency:'ron',prev_d:null,second_d:end,contacts:1,payments:1},
    {d:end,currency:'ron',prev_d:'2026-03-28',second_d:null,contacts:1,payments:1},
    {d:end,currency:'ron',prev_d:null,second_d:null,contacts:1,payments:1}
  ]
};

// Model isolated reads and a single atomic commit for writes and alarm scheduling.
class Store {
  data=new Map();
  alarm=null;
  queue=Promise.resolve();
  async get(key){return structuredClone(this.data.get(key))}
  async put(key,value){this.data.set(key,structuredClone(value))}
  transaction(fn){
    const task=this.queue.then(async()=>{
      const draft=structuredClone(this.data);
      let alarm=this.alarm;
      const result=await fn({
        get:async k=>structuredClone(draft.get(k)),
        put:async(k,v)=>draft.set(k,structuredClone(v)),
        setAlarm:async when=>{
          if(this.failAlarm)throw Error('ALARM_UNAVAILABLE');
          alarm=+when;
        }
      });
      this.data=draft;
      this.alarm=alarm;
      return result;
    });
    this.queue=task.catch(()=>{});
    return task;
  }
}

function fixture(t,results=[complete],starts=[]){
  t.mock.timers.enable({apis:['Date'],now:start});
  const db=new Store(),calls={starts:[],polls:[]};
  const api={
    async startQueries(secret,sql){
      assert.equal(secret,env.STRIPE_READ_KEY);
      calls.starts.push(sql);
      const created=starts.shift()||ids;
      if(created instanceof Error)throw created;
      return created;
    },
    async pollQueries(secret,state){
      assert.equal(secret,env.STRIPE_READ_KEY);
      calls.polls.push(state);
      const value=results.shift();
      if(value instanceof Error)throw value;
      return structuredClone(value);
    }
  };
  const jobs=new Jobs(db,env,templates,api);
  const fire=async()=>{
    assert.ok(db.alarm!==null,'An alarm should be pending');
    t.mock.timers.tick(Math.max(0,db.alarm-Date.now()));
    db.alarm=null;
    // Nothing important should be held only in the previous Worker instance.
    await new Jobs(db,env,templates,api).step();
  };
  return {jobs,db,fire,calls};
}

function liveFixture(t){
  t.mock.timers.enable({apis:['Date'],now:start});
  const db=new Store(),calls={read:0,sql:0,poll:0};
  const config={...env,STRIPE_DIRECT_KEY:'rk_live_mock_direct',STRIPE_WEBHOOK_SECRET:'whsec_mock'};
  const day={...complete.days[0],amounts:'13:4200:1',identified_n:0};
  const api={
    async directReport(secret,now){
      assert.equal(secret,config.STRIPE_DIRECT_KEY);
      calls.read++;
      const stamp=new Date(now).toISOString();
      const {end,partialDay}=reportWindow(new Date(now));
      return {days:[{...day}],contacts:[],end,partialDay,syncedAt:stamp,refreshed:stamp};
    },
    async startQueries(secret,sql){
      assert.equal(secret,config.STRIPE_READ_KEY);
      calls.sql++;
      for(const q of Object.values(sql))assert.ok(q.includes("created < TIMESTAMP '2026-03-29 21:00:00'"));
      return ids;
    },
    async pollQueries(){
      calls.poll++;
      return {done:true,refreshed:complete.refreshed,days:[{...day}],contacts:[]};
    }
  };
  const get=()=>new LiveJobs(db,config,templates,api);
  const fire=async()=>{
    assert.notEqual(db.alarm,null);
    t.mock.timers.tick(Math.max(0,db.alarm-Date.now()));
    db.alarm=null;
    await get().step();
  };
  return {jobs:get(),calls,db,fire,api,config};
}

test('Webhook bursts, duplicate delivery, in-flight notifications and retry-safe storage',async t=>{
  const {jobs,db,calls,fire,api}=liveFixture(t);
  const notify=id=>jobs.start('webhook',Date.now(),id.repeat(64));
  db.failAlarm=true;
  await assert.rejects(notify('a'),/ALARM_UNAVAILABLE/);
  assert.equal(await db.get('recentEvents'),undefined);
  db.failAlarm=false;
  await Promise.all([notify('a'),notify('b'),notify('a')]);
  assert.equal((await db.get('recentEvents')).length,2);
  const direct=api.directReport;
  api.directReport=async(...args)=>{
    await notify('c');
    return direct(...args);
  };
  await fire();
  assert.equal((await jobs.status()).running,true);
  await fire();
  await notify('b');
  assert.equal(db.alarm,null);
  assert.equal((await jobs.status()).running,false);
  assert.equal((await jobs.status(true)).history.length,2);
  assert.deepEqual(calls,{read:2,sql:0,poll:0});
  assert.equal((await db.get('snapshot')).days[0].n,1);
});

test('Daily SQL at Bucharest noon covers closed days, survives a webhook, never replaces live data',async t=>{
  const {jobs,db,calls,fire}=liveFixture(t);
  await jobs.start('hourly');
  await fire();
  await fire();
  await jobs.start('webhook',Date.now(),'a'.repeat(64));
  await fire();
  const before=await db.get('snapshot');
  await fire();
  assert.deepEqual(await db.get('snapshot'),before);
  assert.equal((await jobs.status(true)).reconciliation.ok,true);
  assert.ok(!Object.hasOwn(await jobs.status(),'reconciliation'));
  assert.equal(db.alarm,null);
  await jobs.start('hourly',start);
  assert.equal(db.alarm,null);
  for(let n=1;n<=10;n++){
    t.mock.timers.tick(start+n*3600000-Date.now());
    await jobs.start('hourly');
    await fire();
  }
  assert.deepEqual(calls,{read:12,sql:1,poll:1});
  await jobs.start('manual');
  await fire();
  assert.equal((await jobs.start('manual')).failure,'WAIT');
  assert.deepEqual(calls,{read:13,sql:1,poll:1});
});

test('Bad SQL, denied access, timeouts and transient read failures preserve last good snapshot',async t=>{
  const {jobs,db,fire,api,config}=liveFixture(t);
  await jobs.start('hourly');
  await fire();
  const original=await db.get('snapshot');
  api.pollQueries=async()=>({done:true,days:[],contacts:[],refreshed:complete.refreshed});
  await fire();
  await fire();
  assert.equal((await jobs.status(true)).reconciliation.ok,false);
  await jobs.start('manual');
  api.directReport=async()=>{throw Error('RETRY')};
  for(let i=0;i<4;i++)await fire();
  assert.equal((await jobs.status()).failure,'FAILED');
  assert.equal(db.alarm,null);
  await jobs.start('webhook',Date.now(),'b'.repeat(64));
  api.directReport=async()=>{throw Error('ACCESS')};
  await fire();
  assert.equal((await jobs.status()).failure,'STRIPE_ACCESS');
  assert.deepEqual(await db.get('snapshot'),original);
  delete config.STRIPE_WEBHOOK_SECRET;
  assert.equal((await jobs.status()).mode,'direct');
  await assert.rejects(jobs.start('webhook',Date.now(),'b'.repeat(64)),/DISABLED/);
});

test('Eleven hourly triggers from 12:00 to 22:00 Bucharest and local midnight follow both DST changes',()=>{
  for(const [d,utcNoon,utcMidnight] of [
    ['2026-01-15',10,'2026-01-14T22:00:00.000Z'],
    ['2026-03-28',10,'2026-03-27T22:00:00.000Z'],
    ['2026-03-29',9,'2026-03-28T22:00:00.000Z'],
    ['2026-03-30',9,'2026-03-29T21:00:00.000Z'],
    ['2026-07-14',9,'2026-07-13T21:00:00.000Z'],
    ['2026-07-15',9,'2026-07-14T21:00:00.000Z'],
    ['2026-07-17',9,'2026-07-16T21:00:00.000Z'],
    ['2026-10-24',9,'2026-10-23T21:00:00.000Z'],
    ['2026-10-25',10,'2026-10-24T21:00:00.000Z'],
    ['2026-10-26',10,'2026-10-25T22:00:00.000Z']
  ]){
    const time=h=>Date.parse(d+'T00:00:00Z')+h*3600000;
    const triggers=[];
    for(let h=0;h<24;h++){
      if(isSyncHour(time(h)))triggers.push(h);
      for(const minute of [1,30,59])assert.equal(isSyncHour(time(h)+minute*60000),false,d);
    }
    assert.deepEqual(triggers,Array.from({length:11},(_,i)=>utcNoon+i),d);
    assert.equal(reportWindow(new Date(time(utcNoon))).boundary,utcMidnight,d);
  }
});

test('Configured UTC cron and the worker together cover only 12–22, every day of the year',()=>{
  const config=readFileSync(new URL('../cloud/wrangler.example.toml',import.meta.url),'utf8');
  const [,low,high]=config.match(/^crons = \["0 (\d+)-(\d+) \* \* \*"\]/m);
  const localHour=new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Bucharest',hour:'2-digit',hourCycle:'h23'});
  for(let day=Date.UTC(2026,0,1);day<Date.UTC(2027,0,1);day+=86400000){
    const hours=[];
    for(let h=Number(low);h<=Number(high);h++){
      const event=day+h*3600000;
      if(isSyncHour(event))hours.push(Number(localHour.format(event)));
    }
    assert.deepEqual(hours,[12,13,14,15,16,17,18,19,20,21,22],new Date(day).toISOString());
  }
});

test('Scheduled jobs outside the window or delivered in a later hour cannot start queries',async t=>{
  const {jobs,db,calls}=fixture(t);
  t.mock.timers.tick(11*3600000);
  assert.equal((await jobs.start('hourly',Date.now())).running,false);
  assert.equal((await jobs.start('hourly',start+10*3600000)).running,false);
  assert.equal(db.alarm,null);
  assert.deepEqual(calls.starts,[]);
});

test('Current day is opt-in in the UI and both sources share a local-day boundary',async t=>{
  const {jobs,db,fire}=fixture(t,[{...complete,days:[...complete.days,{...complete.days[0],d:'2026-03-30',hours:'4:1:4200'}]}]);
  await jobs.start();await fire();await fire();
  const report=await db.get('snapshot');
  assert.equal(report.days.at(-1).d,report.partialDay);
  assert.equal(report.end,end);
  const {partialDay,...history}=report;
  assert.throws(()=>validate(history));
  assert.throws(()=>validate({...report,partialDay:'2026-03-31'}));
  assert.throws(()=>validate({...report,partialDay:end}));
  assert.throws(()=>validate({...report,refreshed:'2026-03-29T20:59:59Z'}));
  const before=reportWindow(new Date('2026-03-29T20:59:59Z'));
  const after=reportWindow(new Date('2026-03-29T21:00:00Z'));
  assert.equal(before.partialDay,'2026-03-29');
  assert.equal(after.partialDay,'2026-03-30');
  assert.equal(after.end,before.partialDay);
  const historical=reportWindow(new Date('2026-03-30T06:00:00Z'),end);
  assert.equal(historical.until,'2026-03-29 21:00:00');
  assert.equal(historical.partialDay,undefined);
});

test('Simultaneous starts share one job and alarm, then publish both aggregates together',async t=>{
  const {jobs,db,fire,calls}=fixture(t,[{done:false,state:ids},complete]);
  const starts=await Promise.all([jobs.start('hourly',start),jobs.start(),jobs.start()]);
  assert.ok(starts.every(x=>x.running));
  assert.equal(db.alarm,start+200);
  await fire();
  assert.equal(calls.starts.length,1);
  for(const sql of Object.values(calls.starts[0])){
    assert.match(sql,/TIMESTAMP '2026-03-30 09:00:00'/);
    assert.ok(!sql.includes('{{END_UTC}}'));
  }
  await fire();
  assert.deepEqual(await jobs.status(),{running:true,end:null,syncedAt:null,failure:null});
  assert.equal(await db.get('snapshot'),undefined);
  await fire();
  const syncedAt=new Date().toISOString();
  const stored=await db.get('snapshot');
  validate(stored);
  assert.deepEqual(stored,{days:complete.days,contacts:complete.contacts,refreshed:complete.refreshed,end,partialDay:'2026-03-30',syncedAt});
  assert.deepEqual(await jobs.status(),{running:false,end,syncedAt,failure:null});
  assert.deepEqual(calls.polls,[ids,ids]);
  assert.deepEqual(await jobs.start('hourly',start),{running:false,end});
  assert.equal((await jobs.start()).failure,'WAIT');
  assert.equal(db.alarm,null);
  await jobs.step();
  assert.equal(calls.polls.length,2);
});

test('Every scheduled hour publishes once even with late duplicate events on the same day',async t=>{
  const {jobs,db,fire,calls}=fixture(t,Array(11).fill(complete));
  for(let i=0;i<11;i++){
    const scheduled=start+i*3600000;
    t.mock.timers.tick(scheduled-Date.now());
    assert.equal((await jobs.start('hourly',scheduled)).running,true);
    await fire();await fire();
    const status=await jobs.status();
    assert.deepEqual(status,{running:false,end,syncedAt:new Date().toISOString(),failure:null});
    // Retry beyond the throttle window to distinguish deduplication from throttling.
    t.mock.timers.tick(61000);
    assert.deepEqual(await jobs.start('hourly',scheduled),{running:false,end});
    assert.equal(db.alarm,null);
    assert.equal(calls.starts.length,i+1);
    assert.equal(calls.polls.length,i+1);
  }
});

test('Manual refresh is independent of scheduled slots and throttled for exactly 60 seconds',async t=>{
  const {jobs,fire,calls}=fixture(t,[complete,complete,complete]);
  await jobs.start('hourly',start);await fire();await fire();
  t.mock.timers.tick(start+59999-Date.now());
  assert.equal((await jobs.start('manual')).failure,'WAIT');
  t.mock.timers.tick(1);
  assert.equal((await jobs.start('manual')).running,true);
  await fire();await fire();
  const late=start+11*3600000; // 23:00 in Bucharest
  t.mock.timers.tick(late-Date.now());
  assert.equal(isSyncHour(late),false);
  assert.equal((await jobs.start('manual')).running,true);
  await fire();await fire();
  assert.equal(calls.starts.length,3);
  assert.equal((await jobs.status()).failure,null);
});

test('Missing access, wrong mode and failed alarm cannot leave a running sync',async t=>{
  const {jobs,db}=fixture(t);
  for(const config of [{...env,ACCESS_AUD:''},{...env,STRIPE_READ_KEY:'test'}]){
    const disabled=new Jobs(db,config,templates,{});
    assert.equal((await disabled.start()).failure,'DISABLED');
  }
  db.failAlarm=true;
  await assert.rejects(jobs.start(),/ALARM_UNAVAILABLE/);
  assert.equal((await jobs.status()).running,false);
  assert.equal(db.alarm,null);
});

test('Stale, regressed, malformed or failed results leave the previous report intact',async t=>{
  const cases=[
    [{...complete,refreshed:'2026-03-29T20:59:59.999Z'},'STALE'],
    [{...complete,refreshed:'2026-03-30T01:00:00.000Z'},'STALE'],
    [{...complete,contacts:[]},'INCOMPLETE'],
    [{...complete,contacts:complete.contacts.map(({second_d,...r})=>r)},'INCOMPLETE'],
    [{...complete,contacts:complete.contacts.map(r=>({...r,second_d:r.d}))},'INCOMPLETE'],
    [{...complete,contacts:complete.contacts.map(r=>({...r,second_d:null}))},'INCOMPLETE'],
    [{...complete,contacts:complete.contacts.slice(0,1)},'INCOMPLETE'],
    [{...complete,days:[{...complete.days[0],gross:1400}]},'INCOMPLETE'],
    [Error('INCOMPLETE'),'INCOMPLETE'],[null,'INCOMPLETE'],
    [Error('ACCESS'),'STRIPE_ACCESS'],[Error('QUERY_FAILED'),'QUERY_FAILED'],
    [Error('do not expose this text'),'FAILED']
  ];
  const {jobs,db,fire,calls}=fixture(t,[complete,...cases.flatMap(([value,code])=>code==='INCOMPLETE'?[value,value]:[value])]);
  await jobs.start();await fire();await fire();
  const snapshot=await db.get('snapshot');
  for(const [,failure] of cases){
    t.mock.timers.tick(61000);
    const before=calls.starts.length;
    await jobs.start();await fire();await fire();
    if(failure==='INCOMPLETE'){
      assert.equal((await jobs.status()).running,true);
      assert.deepEqual(await db.get('snapshot'),snapshot);
      await fire();await fire();
    }
    assert.equal(calls.starts.length-before,failure==='INCOMPLETE'?2:1);
    assert.deepEqual(await db.get('snapshot'),snapshot);
    assert.deepEqual(await jobs.status(),{running:false,failure,end,syncedAt:snapshot.syncedAt});
    assert.equal((await jobs.status(true)).history[0].failure,failure);
    assert.equal(db.alarm,null);
  }
});

test('A lost historic day remains visible to the admin after one retry, without replacing the snapshot',async t=>{
  const missing={...complete,days:complete.days.slice(0,1),contacts:[{...complete.contacts[0],second_d:null}]};
  const {jobs,db,fire}=fixture(t,[complete,missing,missing]);
  await jobs.start();await fire();await fire();
  const original=await db.get('snapshot');
  t.mock.timers.tick(100000);
  await jobs.start();await fire();await fire();await fire();await fire();
  const entry=(await jobs.status(true)).history[0];
  assert.equal(entry.affectedDay,end);
  assert.equal(entry.retried,true);
  assert.equal(entry.failure,'INCOMPLETE');
  assert.deepEqual(await db.get('snapshot'),original);
  assert.ok(!('affectedDay' in await jobs.status()));
});
test('Incomplete series get one fresh pair at the same cutoff, counted as one scheduled run',async t=>{
  const second={days:'qrun_new_days',contacts:'qrun_new_contacts'};
  const {jobs,db,fire,calls}=fixture(t,[Error('INCOMPLETE'),Error('RETRY'),complete],[ids,second]);
  await jobs.start('hourly',start);
  await fire();await fire();
  assert.equal(db.alarm-Date.now(),30000);
  assert.equal(await db.get('snapshot'),undefined);
  assert.deepEqual((await jobs.status(true)).history,[]);
  await fire();await fire();await fire();
  assert.equal(calls.starts.length,2);
  assert.deepEqual(calls.starts[0],calls.starts[1]);
  assert.deepEqual(calls.polls,[ids,second,second]);
  const status=await jobs.status(true);
  assert.equal(status.running,false);
  assert.deepEqual(status.history,[{started:new Date(start).toISOString(),ended:status.syncedAt,trigger:'hourly',
    failure:null,refreshed:complete.refreshed,retried:true}]);
  assert.equal((await db.get('snapshot')).syncedAt,status.syncedAt);
  assert.ok(!('history' in await jobs.status()));
  assert.deepEqual(await jobs.start('hourly',start),{running:false,end});
});

test('An ambiguous create failure or exhausted time budget cannot trigger additional POSTs',async t=>{
  const {jobs,db,fire,calls}=fixture(t,[Error('INCOMPLETE')],[Error('INCOMPLETE'),ids]);
  await jobs.start();await fire();
  assert.equal((await jobs.status()).failure,'INCOMPLETE');
  assert.equal(db.alarm,null);
  t.mock.timers.tick(61000);
  await jobs.start();await fire();
  t.mock.timers.tick(12*60000-10000);
  await fire();
  assert.equal((await jobs.status()).failure,'INCOMPLETE');
  assert.equal(db.alarm,null);
  assert.equal(calls.starts.length,2);
});

test('History is durable, bounded, and omits payloads and private errors',async t=>{
  const {jobs,db,fire}=fixture(t,[complete,...Array(20).fill(Error('private query information'))]);
  await jobs.start();await fire();await fire();
  const snapshot=await db.get('snapshot');
  for(let i=0;i<20;i++){
    t.mock.timers.tick(61000);
    await jobs.start();await fire();await fire();
  }
  const restarted=new Jobs(db,env,templates);
  const {history,...summary}=await restarted.status(true);
  assert.equal(history.length,20);
  assert.deepEqual(summary,await restarted.status());
  assert.deepEqual(await db.get('snapshot'),snapshot);
  for(const [i,entry] of history.entries()){
    assert.ok(Date.parse(entry.started)<Date.parse(entry.ended));
    if(i>0)assert.ok(Date.parse(entry.ended)<Date.parse(history[i-1].started));
    assert.deepEqual(entry,{started:new Date(entry.started).toISOString(),ended:new Date(entry.ended).toISOString(),
      trigger:'manual',failure:'FAILED',refreshed:null});
  }
});

test('Transient failures retry the same IDs and stop within the deadline',async t=>{
  const {jobs,db,fire,calls}=fixture(t,[Error('RETRY'),Error('RETRY'),complete]);
  await jobs.start();await fire();await fire();
  assert.equal(db.alarm-Date.now(),15000);
  await fire();
  assert.equal(db.alarm-Date.now(),30000);
  await fire();
  assert.equal(calls.starts.length,1);
  assert.deepEqual(calls.polls,[ids,ids,ids]);
  const prior=await db.get('snapshot');
  assert.ok(prior);
  t.mock.timers.tick(61000);
  await jobs.start();
  t.mock.timers.tick(13*60000);
  await fire();
  assert.equal((await jobs.status()).failure,'TIMEOUT');
  assert.deepEqual(await db.get('snapshot'),prior);
  assert.equal(calls.starts.length,1);
});

function watchPage({admin=true,enabled=true,states}){
  const handlers={},events=[],requests=[];
  let reopened=0;
  const button=admin?{
    innerHTML:'Actualizează',lastChild:{},classList:{add(){},remove(){}},setAttribute(){},
    addEventListener(name,fn){handlers[name]=fn}
  }:null;
  const message={};
  const elements={'#refresh':button,'#sync-message':message,'.logout':{addEventListener(){}}};
  const window={addEventListener(){},dispatchEvent(e){events.push(e)}};
  const script=readFileSync(new URL('../cloud/refresh.js',import.meta.url),'utf8');
  runInNewContext(script+'\nwatchStripe(reopen);',{
    SNAPSHOT:{syncedAt:new Date(start).toISOString()},SYNC_ENABLED:enabled,
    document:{querySelector:name=>elements[name]||null,addEventListener(){}},
    window,CustomEvent:class {constructor(type,{detail}){this.type=type;this.detail=detail}},
    setInterval(fn,ms){assert.equal(ms,90000);handlers.check=fn},
    setTimeout(fn){fn()},AbortSignal:{timeout(){}},
    async fetch(path,{method}){
      requests.push([method,path]);
      return Response.json(states.shift());
    },
    reopen(){reopened++}
  });
  return {button,window,requests,message,events,handlers,reopens:()=>reopened};
}

test('The page loads the newest valid report despite a later failure and gives role-specific guidance',async()=>{
  const syncedAt=new Date(start+60000).toISOString();
  for(const admin of [true,false]){
    const page=watchPage({admin,states:[{syncedAt,failure:'STRIPE_ACCESS'}]});
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(page.reopens(),1);
    assert.deepEqual(page.requests,[['GET','/api/status']]);
    const latest=watchPage({admin,states:[{syncedAt:new Date(start).toISOString(),failure:'STRIPE_ACCESS'}]});
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(latest.reopens(),0);
    assert.match(latest.message.textContent,/Ultimul raport valid/);
    assert.equal(latest.message.textContent.includes('permisiunea'),admin);
    assert.equal(latest.window.greenSyncStatus.failure,'STRIPE_ACCESS');
  }
});

test('The initial status read does not run queries. POST and GET updates notify the dashboard',async()=>{
  const history=[{trigger:'manual'}];
  const page=watchPage({states:[{running:false,history},{running:true},{running:false,failure:'INCOMPLETE',history}]});
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(page.requests,[['GET','/api/status']]);
  await page.handlers.click();
  assert.deepEqual(page.requests,[['GET','/api/status'],['POST','/api/refresh'],['GET','/api/status']]);
  assert.deepEqual(page.events.map(e=>e.type),['green-sync','green-sync','green-sync']);
  assert.deepEqual(page.events.map(e=>e.detail.running),[false,true,false]);
  assert.equal(page.events[1].detail.history[0].trigger,'manual');
  assert.equal(page.events[2].detail,page.window.greenSyncStatus);
  assert.match(page.message.textContent,/incomplete/);
  assert.equal(page.button.disabled,false);
  const disabled=watchPage({enabled:false,states:[{running:false,history}]});
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(disabled.requests,[['GET','/api/status']]);
  assert.equal(disabled.button.disabled,true);
  assert.equal(disabled.message.hidden,false);
});
