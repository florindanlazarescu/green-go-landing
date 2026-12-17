import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import test from 'node:test';
import assert from 'node:assert/strict';

const source=['model','business'].map(p=>readFileSync(new URL('../src/'+p+'.js',import.meta.url),'utf8')).join('\n;\n');
function app(refreshed='2025-02-17T15:35:00Z',syncedAt='2025-02-17T17:01:00Z'){
  const time=Date.parse(syncedAt);
  const snapshot={end:'2025-02-16',partialDay:'2025-02-17',syncedAt,refreshed,contacts:[],days:[
    {d:'2025-02-10',n:8,gross:8200,hours:'0:1:200,16:3:3600,17:3:3700,23:1:700'},
    {d:'2025-02-17',n:6,gross:4700,hours:'12:2:1500,16:1:700,17:3:2500'}]};
  const ctx={SNAPSHOT:snapshot,Date:class extends Date{constructor(...a){super(...(a.length?a:[time]))}}};
  runInNewContext(source+';const hh=h=>String(h).padStart(2,"0")+":00";',ctx);
  return ctx;
}
test('Partial payments stay in the daily total but the comparison ends on the last completed hour for both days',()=>{
  const api=app();
  const match=api.sameHourComparison('2025-02-17');
  assert.equal(match.through,17);
  assert.equal(match.today.gross,2200);
  assert.equal(match.today.n,3);
  assert.equal(match.prior.gross,3800);
  assert.equal(match.prior.n,4);
  assert.equal(api.report('2025-02-17','2025-02-17').total.gross,4700);
  assert.equal(api.sameHourComparison('2025-02-10'),null);
});
test('Romanian next run, grace period, overnight and source delay are independent',()=>{
  const {syncSchedule}=app();
  const at=t=>syncSchedule(new Date(t));
  assert.equal(at('2025-02-17T17:55Z').next,'azi, 20:00');
  assert.equal(at('2025-02-17T18:14Z').late,false);
  assert.equal(at('2025-02-17T18:15Z').late,true);
  assert.equal(at('2025-02-17T19:01Z').next,'azi, 22:00');
  assert.equal(at('2025-02-17T20:01Z').next,'mâine, 12:00');
  assert.equal(at('2025-02-18T07:01Z').next,'azi, 12:00');
  assert.equal(at('2026-06-18T09:00Z').next,'azi, 13:00');
  const late=app('2025-02-17T16:00:00Z','2025-02-17T20:03:00Z').syncSchedule(new Date('2025-02-18T07:00Z'));
  assert.equal(late.lag,true);
  assert.equal(late.late,false);
});
