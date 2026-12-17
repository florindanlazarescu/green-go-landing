import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { validate, readyToPublish } from '../report.mjs';

const model = readFileSync(new URL('../src/model.js', import.meta.url), 'utf8');
const calendar = Array.from({length: 43}, (_, i) =>
  new Date(Date.UTC(2026, 9, 18 + i)).toISOString().slice(0, 10));

// Each list represents one anonymous customer's purchase days. Duplicates are separate payments.
const events = [
  [0, 4, 9, 9, 11, 24], [0, 4, 12], [0, 4], [4, 4], [4, 4, 4],
  [1, 20], [3], [5, 6, 7], [5, 6, 7], [5, 8], [6, 6, 8, 8, 12, 14],
  [6, 10, 10], [10, 11, 13, 14], [12, 15, 16], [18, 19, 19], [24],
  [0, 7], [0, 8], [0, 30], [0, 31], [0, 0],
  [25, 25, 25, 25, 25, 25, 30], [25, 25, 25, 25, 30], [25, 30, 31, 32, 33, 34],
  [25, 25, 25, 25, 25, 30], [35, 42], [12, 42]
].flatMap((days, id) => days.map(i => ({id, d: calendar[i], amount: 100 + 50 * id + i})));
events.push({id: null, d: calendar[2], amount: 4800}, {id: null, d: calendar[4], amount: 4900});

// Mirror sql/clienti.sql. Only the aggregate rows reach the dashboard model.
function snapshot(payments) {
  const histories = new Map(), groups = new Map();
  for (const {id, d, amount} of payments) {
    if (id === null) continue;
    if (!histories.has(id)) histories.set(id, new Map());
    const days = histories.get(id);
    if (!days.has(d)) days.set(d, []);
    days.get(d).push(amount);
  }
  for (const counts of histories.values()) {
    const days = [...counts.keys()].sort();
    const sequence = days.flatMap(d => counts.get(d).map(() => d));
    days.forEach((d, i) => {
      const prev_d = days[i - 1] ?? null;
      const next_d = days[i + 1] ?? null;
      const [second_d, third_d, fourth_d, fifth_d] =
        [1,2,3,4].map(k => sequence[sequence.indexOf(d)+k] ?? null);
      const dates = {prev_d, second_d, next_d, third_d, fourth_d, fifth_d};
      const key = [d, ...Object.values(dates).map(x=>x ?? '~')].join('|');
      if (!groups.has(key)) groups.set(key, {d, currency:'ron', ...dates, contacts:0, payments:0, known_gross:0});
      const row = groups.get(key);
      row.contacts++;
      row.payments += counts.get(d).length;
      row.known_gross += counts.get(d).reduce((sum,x)=>sum+x,0);
    });
  }
  return {
    days: calendar.map(d => {
      const entries=payments.filter(e=>e.d===d), n=entries.length;
      const gross=entries.reduce((sum,e)=>sum+e.amount,0);
      return {d, n, gross, currency:'ron', refunds:0, ref_n:0, fees:0, missing:0,
        identified_n:entries.filter(e=>e.id!==null).length, disputed_n:0, failed:0,
        other_n:0,s1:n,s2:0,s3:0,s4:0,hours:n?'9:'+n+':'+gross:null};
    }),
    contacts: [...groups.keys()].sort().map(key => groups.get(key)),
    end: calendar.at(-1), refreshed:'2026-12-01T04:00:00Z'
  };
}

const load = SNAPSHOT => runInNewContext(model + '\nreport', {SNAPSHOT});

// Independent baseline: count raw events in the inclusive window, once per id.
function bruteForce(a, b) {
  const prior = new Set(), counts = new Map();
  let known = 0, gross = 0;
  for (const {id, d, amount} of events) {
    if (id === null || d > b) continue;
    if (d < a) prior.add(id);
    else {
      known++;
      gross += amount;
      counts.set(id, (counts.get(id) || 0) + 1);
    }
  }
  const unique = counts.size;
  const back = [...counts.keys()].filter(id => prior.has(id)).length;
  const repeatCustomers = [...counts.values()].filter(n => n >= 2).length;
  const frequency = [0,0,0,0,0];
  for(const qty of counts.values()) frequency[Math.min(qty,5)-1]++;
  function retention(n) {
    let eligible=0, returned=0;
    for (const id of counts.keys()) {
      if(prior.has(id)) continue;
      const days=events.filter(e=>e.id===id).map(e=>calendar.indexOf(e.d));
      const first=Math.min(...days), deadline=first+n;
      if(deadline>=calendar.length) continue;
      eligible++;
      if(days.some(i=>i>first && i<=deadline)) returned++;
    }
    return {eligible,returned,rate:eligible ? returned / eligible : null};
  }
  return {unique, fresh: unique - back, back, known, repeatCustomers, frequency,
    retention7:retention(7), retention30:retention(30), valuePerCustomer:unique ? gross/unique : null,
    recurrenceRate: unique ? repeatCustomers / unique : null};
}

test('all 946 date ranges match individual payment histories, including one-day windows', () => {
  const data = snapshot(events);
  validate(data);
  const report = load(data);
  const daily = new Map(calendar.map(d => [d, bruteForce(d, d)]));
  for (const [i, a] of calendar.entries()) {
    for (const b of calendar.slice(i)) {
      const {cust, rows} = report(a, b);
      assert.deepEqual(structuredClone(cust), bruteForce(a, b), a + ' … ' + b);
      for (const {d, fresh, again, known, repeats} of rows) {
        const day = daily.get(d);
        assert.deepEqual([fresh, again, known, repeats],
          [day.fresh, day.back, day.known, day.known - day.fresh], d);
      }
    }
  }
});

test('same-day and split pairs count once, excluding earlier and later payments', () => {
  const report = load(snapshot(events));
  const [a, b] = [calendar[4], calendar[5]];
  const {cust} = report(a, b);
  assert.deepEqual(structuredClone(cust), {...bruteForce(a,b), unique: 8, fresh: 5, back: 3, known: 11,
    repeatCustomers: 2, recurrenceRate: 2 / 8});
  assert.equal(report(calendar[5], calendar[6]).cust.repeatCustomers, 3);
  assert.equal(report(calendar[5], calendar[7]).cust.repeatCustomers, 3);
});

test('unknown customers and payment-free days have no recurrence denominator', () => {
  const report = load(snapshot(events.filter(e => e.id === null)));
  for (const i of [2, 3]) {
    const {cust, total} = report(calendar[i], calendar[i]);
    assert.equal(total.n, i === 2 ? 1 : 0);
    assert.deepEqual(structuredClone(cust), {unique: 0, fresh: 0, back: 0, known: 0,
      repeatCustomers: 0, recurrenceRate: null, frequency:[0,0,0,0,0], valuePerCustomer:null,
      retention7:{eligible:0,returned:0,rate:null}, retention30:{eligible:0,returned:0,rate:null}});
  }
});

test('missing payment offsets suppress only affected metrics and only in windows containing them', () => {
  const data = snapshot(events);
  const legacy = data.contacts.find(r => r.d === calendar[4] && r.second_d === r.d);
  delete legacy.second_d;
  const report = load(data);
  for (const [i, j] of [[0, 3], [4, 4], [0, 25], [5, 25]]) {
    const a = calendar[i], b = calendar[j], expected = bruteForce(a, b);
    if (i <= 4 && j >= 4) expected.frequency = expected.repeatCustomers = expected.recurrenceRate = null;
    assert.deepEqual(structuredClone(report(a, b).cust), expected);
  }
});

test('retention includes day N after the selection, excludes same-day repeats and immature cohorts', () => {
  const data = snapshot([[0,0],[0,7],[0,30],[0,31],[35,42],[12,42]].flatMap((days,id)=>
    days.map(i=>({id,d:calendar[i],amount:100}))));
  const report=load(data);
  const first=report(calendar[0],calendar[0]).cust;
  assert.equal(first.repeatCustomers,1);
  assert.deepEqual(structuredClone(first.retention7),{eligible:4,returned:1,rate:0.25});
  assert.deepEqual(structuredClone(first.retention30),{eligible:4,returned:2,rate:0.5});
  const partial={...data,end:calendar[41],partialDay:calendar[42],refreshed:calendar[42]+'T10:00:00Z'};
  validate(partial);
  const before=load(partial);
  for (const [i,key] of [[35,'retention7'],[12,'retention30']]) {
    const d=calendar[i];
    assert.deepEqual(structuredClone(before(d,d).cust[key]),{eligible:0,returned:0,rate:null});
    assert.deepEqual(structuredClone(report(d,d).cust[key]),{eligible:1,returned:1,rate:1});
  }
});

test('legacy snapshots remain readable and cannot replace a richer snapshot', () => {
  const data=snapshot(events.filter(e=>e.id===0));
  const old=structuredClone(data);
  for(const row of old.contacts) {
    for (const key of ['next_d','third_d','fourth_d','fifth_d','known_gross']) delete row[key];
  }
  validate(old);
  const legacy=load(old)(calendar[0],calendar.at(-1)).cust;
  assert.equal(legacy.recurrenceRate,1);
  for(const field of ['frequency','valuePerCustomer','retention7','retention30']) assert.equal(legacy[field],null);
  assert.doesNotThrow(()=>readyToPublish(old,data));
  assert.throws(()=>readyToPublish(data,old),{message:'INCOMPLETE'});
  for(const row of old.contacts) delete row.second_d;
  validate(old);
  assert.equal(load(old)(calendar[0],calendar.at(-1)).cust.recurrenceRate,null);
});

test('extended validation reconciles daily known gross, offsets and next-day links', () => {
  const data=snapshot(events.filter(e=>e.id===0));
  validate(data);
  for (const change of [
    rows=>rows[0].known_gross++,
    rows=>rows[0].known_gross--,
    rows=>{delete rows[1].known_gross},
    rows=>{rows[0].next_d=rows[0].d},
    rows=>{rows[0].next_d=null},
    rows=>{rows[0].third_d=null},
    rows=>{rows[0].fifth_d=calendar[13]},
    rows=>{rows[1].prev_d=null},
    rows=>{rows[0].fourth_d=calendar[2]},
    rows=>{rows[0].third_d=calendar[6]},
    rows=>{rows[0].contact='unexpected'}
  ]) {
    const broken=structuredClone(data);
    change(broken.contacts);
    assert.throws(()=>validate(broken));
  }
});
