import assert from 'node:assert/strict';
import test from 'node:test';
import {readyToPublish,validate} from '../report.mjs';

const active={
  d:'2026-03-28', currency:'ron', n:12, gross:124996, fees:3000,
  refunds:900, ref_n:1, missing:0, identified_n:0, disputed_n:0,
  failed:1, other_n:0, s1:3, s2:3, s3:2, s4:4,
  hours:'0:3:5001,9:3:19999,10:2:24999,23:4:74997',
  amounts:'0:1:2,0:4999:1,9:5000:2,9:9999:1,10:10000:1,10:14999:1,23:15000:1,23:19999:3'
};
const failed={
  ...active,d:'2026-03-29',n:0,gross:0,fees:0,refunds:0,ref_n:0,
  s1:0,s2:0,s3:0,s4:0,hours:null,amounts:null
};
function fixture(){
  return {end:failed.d,refreshed:'2026-03-30T09:00:00Z',days:[{...active},{...failed}],contacts:[]};
}

test('ordered groups reconcile across hours and exact price boundaries, including a failed-only day',()=>{
  const data=fixture();
  validate(data);
  assert.equal(data.days[0].amounts,active.amounts);
  assert.equal(data.days[1].amounts,null);
  for(const amount of ['','0:1:0','0:1:1']) {
    const bad=fixture();
    bad.days[1].amounts=amount;
    assert.throws(()=>validate(bad));
  }
});

test('hour and band mismatches are rejected even with unchanged daily gross and count',()=>{
  for(const patch of [
    {hours:'0:3:5002,9:3:19998,10:2:24999,23:4:74997'},
    {hours:'0:2:5001,9:4:19999,10:2:24999,23:4:74997'},
    {s1:2,s2:4}, {s3:1,s4:5}
  ]) {
    const bad=fixture();
    Object.assign(bad.days[0],patch);
    assert.throws(()=>validate(bad));
  }
});

test('malformed, unordered, duplicate, zero and unsafe groups cannot be published',()=>{
  for(const invalid of [
    null, '', true, [], '0:1', '0:1:2:3', active.amounts+',',
    ...['0:1:1,0:1:1','0:1:0,0:1:2','0:0:1,0:1:2','0:1:02','0:1:2.0',
      '24:1:2','-1:1:2','0:1:3','0:-1:2','0:9007199254740991:2',
      '0:9007199254740992:1','0:1:9007199254740992'].map(x=>active.amounts.replace('0:1:2',x)),
    active.amounts.replace('0:1:2,0:4999:1','0:4999:1,0:1:2'),
    active.amounts.replace('9:5000:2,9:9999:1,10:10000:1','10:10000:1,9:5000:2,9:9999:1')
  ]) {
    const bad=fixture();
    bad.days[0].amounts=invalid;
    assert.throws(()=>validate(bad));
  }
});

test('legacy migration is one-way and mixed daily formats are rejected',()=>{
  const full=fixture(), legacy=fixture();
  for(const day of legacy.days) delete day.amounts;
  validate(legacy);
  readyToPublish(legacy,full);
  assert.throws(()=>readyToPublish(full,legacy),{message:'INCOMPLETE'});
  for(const i of [0,1]) {
    const mixed=fixture();
    delete mixed.days[i].amounts;
    assert.throws(()=>validate(mixed));
  }
});
