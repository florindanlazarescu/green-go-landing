import test from 'node:test';
import assert from 'node:assert/strict';
import {mirror} from '../mirror.mjs';

// All reads, clock ticks, locks and writes are synthetic.
const start=Date.parse('2026-01-15T10:00:00Z');
function snapshot(sync=start) {
  const end='2026-01-14';
  return {
    end,partialDay:'2026-01-15',refreshed:'2026-01-15T05:00:00Z',syncedAt:new Date(sync).toISOString(),
    days:[{d:end,currency:'ron',n:1,gross:1700,fees:126,refunds:0,ref_n:0,missing:0,
      identified_n:1,disputed_n:0,failed:1,other_n:0,s1:1,s2:0,s3:0,s4:0,hours:'13:1:1700'}],
    contacts:[{d:end,currency:'ron',prev_d:null,second_d:null,contacts:1,payments:1}]
  };
}
function fixture(){
  const state={now:start,old:snapshot(start-3600000),saved:[],reads:0,locks:0,inside:false};
  const outside=()=>assert.equal(state.inside,false);
  const args={
    now:()=>state.now,
    sleep:async ms=>{outside();assert.equal(ms,30000);state.now+=ms},
    read:()=>{outside();state.reads++;return state.text},
    stdin:()=>{outside();return state.stdin},
    locked:async fn=>{
      outside();state.locks++;state.inside=true;
      try{return await fn()}finally{state.inside=false}
    },
    local:()=>{assert.equal(state.inside,true);return state.old},
    save:copy=>{assert.equal(state.inside,true);state.saved.push(copy);state.old=copy}
  };
  return {state,args};
}

test('one local copy, preserved source timestamp, idempotent retry',async()=>{
  const {state,args}=fixture();
  state.text='\n'+JSON.stringify(snapshot())+'\r\n';
  const {syncedAt}=snapshot();
  assert.deepEqual(await mirror('--once',args),{status:'UPDATED',syncedAt});
  assert.deepEqual(await mirror('--once',args),{status:'CURRENT',syncedAt});
  assert.deepEqual(state.saved,[snapshot()]);
  assert.equal(state.locks,2);
});

test('stdin import never touches the export file and rejects invalid data, rollback and lost coverage',async()=>{
  const {state,args}=fixture();
  state.stdin='\uFEFF'+JSON.stringify(snapshot());
  assert.equal((await mirror('--import',args)).status,'UPDATED');
  for(const [copy,code] of [
    [snapshot(start-1000),'STALE'],[snapshot(start+120000),'INVALID'],
    [{...snapshot(),contacts:[]},'INCOMPLETE'],[{...snapshot(),syncedAt:undefined},'INVALID'],
    [{...snapshot(),unexpected:'private'},'INVALID'],[{...snapshot(),days:[]},'INVALID']
  ]) {
    state.stdin=JSON.stringify(copy);
    await assert.rejects(mirror('--import',args),{code});
  }
  state.stdin='malformed private input';
  await assert.rejects(mirror('--import',args),e=>e.code==='INVALID'&&!e.message.includes('private'));
  assert.equal(state.reads,0);
  assert.deepEqual(state.saved,[snapshot()]);
});

test('hourly schedule rejects last hour until the current copy propagates, without locking during waits',async()=>{
  const {state,args}=fixture();
  const pending=JSON.stringify(snapshot(start-1000));
  const latest=snapshot(start+45000);
  const next=JSON.stringify(latest);
  const read=args.read;
  args.read=()=>{
    state.text=state.reads<2?pending:next;
    return read();
  };
  assert.equal((await mirror('--scheduled',args)).status,'UPDATED');
  assert.equal(state.now,start+60000);
  assert.equal(state.reads,3);
  assert.equal(state.locks,1);
  assert.deepEqual(state.saved,[latest]);
});

test('Bucharest 12–22 hours in both seasons, stale timeout, no waiting with --once',async()=>{
  for(const [day,first] of [['2026-01-15',10],['2026-07-15',9]]){
    for(let i=0;i<24;i++){
      const {state,args}=fixture();
      state.now=Date.parse(day+'T00:00:00Z')+i*3600000;
      state.text='invalid';
      if(i>=first&&i<=first+10) await assert.rejects(mirror('--scheduled',args),{code:'INVALID'});
      else assert.equal((await mirror('--scheduled',args)).status,'SKIPPED');
      assert.equal(state.reads,i>=first&&i<=first+10?1:0);
      assert.equal(state.locks,0);
    }
  }
  const {state,args}=fixture();
  state.text=JSON.stringify(snapshot(start-7200000));
  await assert.rejects(mirror('--once',args),{code:'STALE'});
  assert.equal(state.now,start);
  await assert.rejects(mirror('--scheduled',args),{code:'STALE'});
  assert.equal(state.now,start+600000);
  assert.equal(state.saved.length,0);
});

test('a concurrent newer sync wins, malformed JSON never reaches the lock',async()=>{
  const {state,args}=fixture();
  state.text='{malformed';
  await assert.rejects(mirror('--once',args),{code:'INVALID'});
  assert.equal(state.locks,0);
  state.text=JSON.stringify(snapshot());
  const lock=args.locked;
  args.locked=fn=>{state.old=snapshot(start+1000);return lock(fn)};
  await assert.rejects(mirror('--once',args),{code:'STALE'});
  assert.equal(state.saved.length,0);
});

test('fixed path relative to the project, missing file fails immediately with instructions',async()=>{
  const {state,args}=fixture();
  const expected=new URL('../data/Green-Go-PC.json',import.meta.url);
  args.read=(file,encoding)=>{
    assert.equal(file.href,expected.href);
    assert.equal(encoding,'utf8');
    throw Object.assign(Error('private'),{code:'ENOENT'});
  };
  await assert.rejects(mirror('--scheduled',args),e=>e.code==='ABSENT'&&
    e.message.includes('data/Green-Go-PC.json')&&e.message.includes('Chrome'));
  assert.equal(state.now,start);
  assert.equal(state.locks,0);
  args.read=()=>{throw Object.assign(Error('private'),{code:'EACCES'})};
  await assert.rejects(mirror('--once',args),e=>e.code==='READ'&&!e.message.includes('private'));
  args.read=(file,encoding)=>{
    assert.equal(file.href,expected.href);
    assert.equal(encoding,'utf8');
    return '\uFEFF'+JSON.stringify(snapshot());
  };
  assert.equal((await mirror('--once',args)).status,'UPDATED');
});

test('first valid import works before the local report exists',async()=>{
  const {state,args}=fixture();
  state.old=null;
  state.stdin=JSON.stringify(snapshot());
  assert.equal((await mirror('--import',args)).status,'UPDATED');
  assert.deepEqual(state.saved,[snapshot()]);
});
