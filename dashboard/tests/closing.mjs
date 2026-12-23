import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import assert from 'node:assert/strict';
import test from 'node:test';

const model=readFileSync(new URL('../src/model.js',import.meta.url),'utf8');
const shift=(day,offset)=>new Date(Date.parse(day)+offset*86400000).toISOString().slice(0,10);
function api(date,partial=true){
  const end=shift(date,-1),days=[{d:shift(date,-45),n:1},{d:shift(date,-14),n:1},{d:end,n:3}];
  return runInNewContext(model+';({presetRange,periods,hasToday,availableEnd})',{
    SNAPSHOT:{end,partialDay:partial?date:undefined,days,contacts:[]}
  });
}
for(const [date,hour] of [['2026-03-29',18],['2026-10-25',19],['2027-01-01',19]]){
  test('Bucharest 21:00 cutoff retains exactly 14 calendar dates on '+date,()=>{
    const {presetRange,periods,hasToday,availableEnd}=api(date);
    const time=Date.parse(date+'T'+hour+':00:00Z');
    const before=new Date(time-1),after=new Date(time);
    const full=[shift(date,-14),shift(date,-1)],closed=[shift(date,-13),date];
    assert.deepEqual([...presetRange('14',before)],full);
    assert.deepEqual([...presetRange('14',after)],closed);
    for(const k of ['7','30','90','all','today'])
      assert.deepEqual([...presetRange(k,before)],[...presetRange(k,after)]);
    const [range,prior]=periods(...closed);
    assert.equal(range.rows.length,14);
    assert.equal(range.rows.at(-1).n,0);
    assert.equal(range.total.n,3);
    assert.equal(prior,null);
    const morning=new Date(time+11*3600000);
    assert.equal(hasToday(morning),false);
    assert.equal(availableEnd(morning),date);
    assert.deepEqual([...presetRange('14',morning)],closed);
    assert.deepEqual([...api(shift(date,1)).presetRange('14',morning)],closed);
    assert.deepEqual([...api(date,false).presetRange('14',after)],full);
  });
}
