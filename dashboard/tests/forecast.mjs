import test from 'node:test';
import assert from 'node:assert/strict';
import {forecastEngine} from '../src/forecast.mjs';

const {add,cutoff,project}=forecastEngine;
const end='2026-12-18',start=add(end,1);
const saturday=add(start,-7),earlier=add(start,-14);
function sale(d,key,hours,rate=.1){
  const n=hours.reduce((s,[,count])=>s+count,0);
  const gross=hours.reduce((s,[,,g])=>s+g,0);
  return {d,key,name:'Restaurant '+key,hours,n,orders:n,gross,net:gross*rate};
}
const sample=()=>({
  end,days:[{d:earlier}],restaurants:{rows:[
    sale(earlier,'a',[[12,2,10000],[17,1,7000]]),
    sale(earlier,'b',[[15,1,3000]],.05),
    sale(saturday,'a',[[12,4,30000],[17,2,8000]]),
    sale(saturday,'b',[[15,2,14000]],.05)
  ]}
});
const special=(key,from=0,to=0,d=start)=>({key,d,from,to});
const sum=arr=>arr.reduce((s,x)=>s+x,0);
const near=(x,y)=>assert.ok(Math.abs(x-y)<1e-8,x+' ≈ '+y);

test('calendar cutoffs follow Bucharest coverage, including weekends, DST and year changes',()=>{
  for(const [d,utcHour] of [['2026-03-29',18],['2026-10-25',19],['2027-01-01',19]]){
    const instant=Date.parse(d+'T'+utcHour+':00:00Z');
    const snapshot={end:add(d,-1),partialDay:d,refreshed:new Date(instant-1).toISOString()};
    assert.equal(cutoff(snapshot),snapshot.end);
    snapshot.refreshed=new Date(instant).toISOString();
    assert.equal(cutoff(snapshot),d);
    assert.equal(add(cutoff(snapshot),-1),snapshot.end);
    delete snapshot.partialDay;
    assert.equal(cutoff(snapshot),snapshot.end);
  }
});

test('paid orders, restaurant earnings rates, scenarios and hourly totals reconcile',()=>{
  const snapshot=sample(),original=structuredClone(snapshot);
  const result=project(snapshot,{},add(start,7));
  assert.equal(result.referenceStart,earlier);
  assert.equal(result.referenceDays,14);
  assert.equal(result.limited,true); // only two selling days
  assert.equal(result.estimatedHours,false);
  assert.equal(result.days.length,8);
  assert.equal(result.start,start);
  const [first,second]=result.days;
  assert.equal(first.special,false);
  assert.deepEqual([first.orders,first.gross,first.net],[6,36000,3175]);
  assert.deepEqual([first.hours[12],first.hours[15],first.hours[17]],[3,1.5,1.5]);
  assert.deepEqual([second.orders,second.gross,second.net],[0,0,0]);
  assert.deepEqual({...first,d:add(start,7)},result.days.at(-1));
  near(first.low.orders,4);
  near(first.high.orders,8);
  for(const day of result.days)for(const level of ['low','high',null]){
    const selected=row=>level?row[level]:row;
    const expected=selected(day);
    for(const field of ['orders','gross','net']){
      near(expected[field],sum(day.restaurants.map(row=>selected(row)[field])));
    }
    near(expected.orders,sum(expected.hours));
    for(let i=0;i<24;i++)near(expected.hours[i],sum(day.restaurants.map(row=>selected(row).hours[i])));
  }
  assert.deepEqual(snapshot,original);
});

test('schedule applies only to the chosen restaurant and date, including the opening hour and excluding closing',()=>{
  const config={schedules:[special('a',12,17),special('b'),special('a',0,0,add(start,7))]};
  const {days}=project(sample(),config,add(start,7));
  assert.equal(days[0].special,true);
  assert.equal(days[1].special,false);
  assert.deepEqual([days[0].orders,days[0].gross,days[0].net],[3,20000,2000]);
  assert.equal(days[0].hours[17],0);
  assert.equal(days[0].restaurants[1].high.orders,0);
  assert.deepEqual([days[7].orders,days[7].gross,days[7].net],[1.5,8500,425]);
  const [closed]=project(sample(),{schedules:[special('a'),special('b')]},start).days;
  assert.equal(closed.high.gross,0);
  assert.equal(closed.low.orders,0);
});

test('unobserved open days are zero while prior explicit closures do not suppress a normal day',()=>{
  const snapshot=sample();
  snapshot.restaurants.rows.shift();
  const expected=project(snapshot,{},start).days[0];
  assert.equal(expected.orders,4.5);
  const adjusted=project(snapshot,{schedules:[special('a',0,0,earlier)]},start).days[0];
  assert.equal(adjusted.orders,7.5);
  assert.equal(adjusted.special,false);
});

test('an unfinished day holds known orders fixed and estimates only remaining hours, even after a schedule change',()=>{
  const snapshot=sample();
  snapshot.partialDay=start;
  snapshot.refreshed=start+'T13:30:00Z'; // 15:30 in Bucharest
  snapshot.restaurants.rows.push(sale(start,'a',[[12,9,18000]],.25));
  const projection=project(snapshot,{},add(start,7));
  assert.equal(projection.partial,true);
  const [day]=projection.days;
  assert.equal(day.hours[12],9);
  assert.equal(day.hours[15],.75);
  assert.equal(day.hours[17],1.5);
  assert.equal(day.orders,11.25);
  assert.equal(day.net,4500+4250*.05+7500*.1);
  assert.equal(day.low.hours[12],9);
  assert.equal(day.high.hours[12],9);
  assert.equal(day.low.orders,10.5);
  assert.equal(day.high.orders,12);
  assert.equal(projection.days[7].orders,6);
  const [closed]=project(snapshot,{schedules:[special('a'),special('b')]},start).days;
  assert.equal(closed.orders,9);
  assert.equal(closed.low.net,4500);
  assert.equal(closed.high.gross,18000);
  snapshot.refreshed=start+'T19:00:00Z';
  const evening=project(snapshot,{},add(start,1));
  assert.equal(evening.partial,false);
  assert.equal(evening.start,add(start,1));
  assert.equal(evening.days.length,1);
});

test('old snapshots use platform hourly shares, preserving verified order totals, unknown earnings and refunds',()=>{
  const snapshot=sample();
  snapshot.days[0].hours='12:3:10000,15:1:10000';
  const first=snapshot.restaurants.rows[0];
  delete first.hours;
  first.orders=1;
  first.unverified=1;
  first.net=null;
  const result=project(snapshot,{},start);
  assert.equal(result.unverified,1);
  assert.equal(result.estimatedHours,true);
  const [day]=result.days;
  assert.equal(day.orders,5);
  assert.equal(day.gross,36000);
  assert.equal(day.hours[12],2.375);
  assert.equal(day.net,null);
  assert.equal(day.high.net,null);
  assert.equal(day.restaurants[1].net,425);
  const [reduced]=project(snapshot,{schedules:[special('a',12,13),special('b')]},start).days;
  assert.equal(reduced.gross,(8500+30000)/2);
  first.net=-4000;
  assert.equal(project(snapshot,{},start).days[0].restaurants[0].net,-100);
});

test('consecutive active weeks extend history with a four week cap, a sparse week stops expansion',()=>{
  for(const count of [7,14,21,28,35]){
    const rows=Array.from({length:count},(_,i)=>sale(add(end,-i),'a',[[13,1,5000]]));
    const snapshot={end,days:[{d:rows.at(-1).d}],restaurants:{rows}};
    const result=project(snapshot,{},add(end,365));
    assert.equal(result.referenceDays,Math.min(28,count));
    assert.equal(result.limited,count<14);
    assert.equal(result.days.length,365);
    assert.equal(sum(result.days.map(d=>d.orders)),365);
    if(count===35){
      rows.splice(14,4);
      assert.equal(project(snapshot,{},start).referenceDays,14);
    }
  }
});

test('calendar-year projections align weekdays across the gap and isolate the selected year',()=>{
  const data=sample();
  const year=project(data,{schedules:[special('a'),special('b')]},'2027-12-31','2027-01-01');
  assert.equal(year.days.length,365);
  assert.equal(year.days[0].orders,0); // Friday
  assert.equal(year.days[1].orders,6); // Saturday
  assert.equal(sum(year.days.map(d=>d.orders)),52*6);
  const leap=project(data,{},'2028-12-31','2028-01-01');
  assert.equal(leap.days.length,0); // Outside next-year bound.
  const shift=d=>add(d,365);
  const next={end:shift(end),days:[{d:shift(earlier)}],restaurants:{rows:data.restaurants.rows.map(r=>({...r,d:shift(r.d)}))}};
  const leapYear=project(next,{},'2028-12-31','2028-01-01');
  assert.equal(leapYear.days.length,366);
  assert.equal(leapYear.days[59].d,'2028-02-29');
  assert.equal(leapYear.days[1].orders,6);
  const reduced=project(data,{schedules:[special('a',0,0,'2027-01-02')]},'2027-12-31','2027-01-01');
  assert.equal(reduced.days[1].orders,1.5);
  assert.equal(reduced.days[8].orders,6);
  assert.equal(project(data,{},'2027-01-04','2026-12-15').days.length,0);
});

test('missing or stale reference data never produce a fabricated zero forecast',()=>{
  for(const snapshot of [null,{end}, {...sample(),end:add(end,31)}, {...sample(),restaurants:{rows:[]}}]){
    const result=project(snapshot,{},add(end,35));
    assert.equal(result.limited,true);
    assert.deepEqual(result.days,[]);
  }
  assert.deepEqual(project(sample(),{},end).days,[]);
  assert.deepEqual(project(sample(),{},'2027-02-29').days,[]);
  assert.deepEqual(project(sample(),{},'2099-12-31').days,[]);
});
