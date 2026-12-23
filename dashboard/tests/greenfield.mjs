import test from 'node:test';
import assert from 'node:assert/strict';
import {greenfield2027 as model} from '../src/greenfield.mjs';
import {forecastEngine} from '../src/forecast.mjs';
const end='2026-12-18';
function sample(){
  const days=Array.from({length:14},(_,i)=>({d:forecastEngine.add(end,i-13)}));
  const rows=days.flatMap(({d})=>Array.from({length:4},(_,i)=>({
    d,key:String(i),name:'Merchant '+i,orders:1,unverified:0,gross:8000,fees:200,
    net:600,app:900,appBack:100,hours:[[12+i,1,8000]]
  })));
  const contacts=[{d:days[0].d,contacts:6,prev_d:null,second_d:end},
    {d:days[0].d,contacts:7,prev_d:'2026-10-01',second_d:end},
    {d:days[0].d,contacts:4,prev_d:null,second_d:null}];
  return {end,days,restaurants:{rows},contacts};
}
const near=(x,y)=>assert.ok(Math.abs(x-y)<1e-6,x+' != '+y);
const dates=(start,length,orders)=>Array.from({length},(_,i)=>({d:forecastEngine.add(start,i),orders}));
test('The customer pays the pre-processing gap. No second charge for historical Stripe costs',()=>{
  const data=sample(),quote=model.delivery(data,end);
  assert.equal(quote.commission,800);
  assert.equal(quote.fee,600);
  assert.equal(quote.processingRate,.025);
  near(quote.after,1400-(8000+600)*.025);
  const year=model.budget(dates('2027-01-01',250,20));
  const second=model.sensitivity(year,quote);
  near(second.result,5000*quote.after-12*(500000+442231));
  assert.deepEqual(second.firstHalf,[1,2].map(n=>Math.ceil((500000+n*442231)/quote.after)));
  assert.deepEqual(model.sensitivity(year,{after:0}).firstHalf,[null,null]);
  assert.equal(model.sensitivity(year,null),null);
  data.restaurants.rows.push({...data.restaurants.rows[0],d:'2027-01-03',app:2000});
  assert.equal(model.delivery(data,'2027-01-03').fee,600);
  data.restaurants.rows[0].fees=null;
  assert.equal(model.delivery(data,end).after,null);
  assert.equal(model.sensitivity(year,model.delivery(data,end)),null);
  data.restaurants.rows[0].appBack=null;
  assert.equal(model.delivery(data,end),null);
  for(const row of data.restaurants.rows)Object.assign(row,{app:2000,appBack:0});
  assert.equal(model.delivery(data,end).fee,0);
});
test('Cohort, January slope, staffing, full plan, partial hours and closures reconcile',()=>{
  const data=sample();
  const settings={capacity:2};
  const normal=model.project(data,settings),special=model.project(data,{...settings,schedules:[
    {key:'0',d:'2027-02-01',from:0,to:0},{key:'1',d:'2027-02-01',from:9,to:13}
  ]});
  assert.equal(normal.plan.repeat,6);
  assert.equal(normal.plan.fresh,10);
  assert.equal(normal.days.length,365);
  near(normal.days[0].orders,4+6/14*3/2);
  near(normal.days.reduce((n,r)=>n+r.high.orders,0),22932);
  near(normal.days.reduce((n,r)=>n+r.low.orders,0),4*365);
  for(const k of ['low','high',null]){
    const get=r=>k?r[k]:r;
    const day=special.days[31],before=normal.days[31];
    near(get(day).orders,get(before).orders/2);
    near(get(day).orders,get(day).hours.reduce((n,h)=>n+h,0));
    for(const field of ['orders','gross','net']){
      near(get(day)[field],day.restaurants.reduce((n,r)=>n+get(r)[field],0));
      near(get(normal.days[32])[field],get(special.days[32])[field]);
    }
  }
  assert.equal(normal.days[0].low.net,2400);
  const high=p=>model.budget(p.days.map(day=>({d:day.d,orders:day.high.orders})));
  const full=high(normal),closed=high(special);
  assert.equal(full.firstDouble,'2027-02-01');
  assert.equal(full.fullFrom,'2027-02-13');
  assert.equal(full.secondDays,365-31);
  assert.equal(closed.firstDouble,'2027-02-02');
  assert.equal(closed.fullFrom,'2027-02-14');
  assert.equal(closed.secondDays,full.secondDays-1);
  assert.equal(full.excess,0);
  near(full.months[5].result,2160*(1400-125)-500000-2*442231);
  near(full.result,22932*(1400-125)-12*500000-23*442231);
});
test('Demand is independent of the hourly peak setting and the number of restaurants',()=>{
  const data=sample();
  data.contacts[0].contacts=16;
  const four=model.project(data,{capacity:1});
  data.restaurants.rows=data.days.map(({d})=>({
    d,key:'0',name:'Merchant 0',orders:4,unverified:0,gross:32000,fees:800,
    net:2400,app:3600,appBack:400,hours:[[12,4,32000]]
  }));
  const one=model.project(data,{capacity:1}),fast=model.project(data,{capacity:20});
  near(four.days.at(-1).orders,4+16/14*3*11.5);
  assert.ok(four.days.at(-1).orders>40);
  for(const p of [one,fast])for(const [i,day] of p.days.entries()){
    near(day.orders,four.days[i].orders);
    near(day.low.orders,four.days[i].low.orders);
    near(day.high.orders,four.days[i].high.orders);
  }
});
test('Peak days remain in the full-plan forecast while the budget only monetizes deliverable volume',()=>{
  const data=sample();
  for(const row of data.restaurants.rows)if(new Date(row.d).getUTCDay()===5){
    row.orders=3;row.gross=24000;row.hours=[[12,3,24000]];
  }
  const planned=model.project(data).days.map(day=>({d:day.d,orders:day.high.orders}));
  const year=model.budget(planned);
  const peaks=planned.filter(day=>day.orders>80+1e-9);
  assert.ok(peaks.length>0);
  near(planned.reduce((sum,day)=>sum+day.orders,0),22932);
  near(year.demand,22932);
  assert.equal(year.overDays,peaks.length);
  near(year.excess,peaks.reduce((sum,day)=>sum+day.orders-80,0));
  near(year.revenue,(22932-year.excess)*1400);
});
test('Daily dispatch uses unrounded total demand, activates at 30 and preserves paid orders above 80',()=>{
  assert.equal(model.capacity.trigger,30);
  assert.equal(model.capacity.maximum,40);
  for(const [orders,drivers] of [[0,0],[.1,1],[29.99,1],[30,2],[30.01,2],[40,2],[60,2],[60.1,2],[80,2]]){
    assert.deepEqual(model.dispatch(orders),{drivers,served:orders,excess:0,stretch:orders>60});
  }
  assert.deepEqual(model.dispatch(80.5),{drivers:2,served:80,excess:.5,stretch:true});
  assert.deepEqual(model.dispatch(88,85),{drivers:2,served:85,excess:3,stretch:true});
  assert.deepEqual(model.dispatch(93,93),{drivers:2,served:93,excess:0,stretch:true});
  for(const args of [[-1],[NaN],[30,-1],[30,31],[30,Infinity]])
    assert.throws(()=>model.dispatch(...args),RangeError);
  const row={d:'2027-01-01',orders:20};
  assert.throws(()=>model.budget([row,row]),RangeError);
  assert.throws(()=>model.budget([{...row,d:'2027-02-29'}]),RangeError);
});
test('Both consecutive seven-day averages must strictly exceed 37 before the following day',()=>{
  const weeks=(a,b)=>[...dates('2027-01-01',7,a),...dates('2027-01-08',7,b)];
  for(const rows of [[],weeks(37,39),weeks(39,37),weeks(37,37),weeks(36.999,39),dates('2027-01-01',13,39)]){
    const roster=model.roster(rows);
    assert.equal(roster.fullFrom,null);
    assert.equal(roster.weeks,null);
  }
  const roster=model.roster(weeks(37.001,39).reverse());
  assert.equal(roster.fullFrom,'2027-01-15');
  near(roster.weeks[0],37.001);
  near(roster.weeks[1],39);
  assert.equal(roster.byDate.get('2027-01-14').mode,'flex');
  assert.equal(roster.byDate.get('2027-01-15').mode,'full');
  assert.equal(roster.byDate.get('2027-01-15').drivers,0);
});
test('Rolling windows cross months, keep closed dates and retain the second salary through a slowdown',()=>{
  const days=[
    {d:'2027-01-01',orders:29.99},{d:'2027-01-02',orders:30},
    ...dates('2027-01-20',7,38),...dates('2027-01-27',7,39),
    {d:'2027-02-03',orders:10},{d:'2027-02-04',orders:0}
  ];
  const {byDate,fullFrom,weeks}=model.roster(days.reverse());
  assert.equal(byDate.size,365);
  assert.equal(fullFrom,'2027-02-03');
  assert.deepEqual(weeks,[38,39]);
  assert.equal(byDate.get('2027-01-01').mode,'none');
  assert.equal(byDate.get('2027-01-02').mode,'flex');
  assert.equal(byDate.get('2027-01-03').mode,'none');
  assert.equal(byDate.get('2027-02-02').mode,'flex');
  assert.equal(byDate.get('2027-02-03').mode,'full');
  assert.equal(byDate.get('2027-02-03').drivers,2);
  for(const d of ['2027-02-04','2027-12-31']){
    assert.equal(byDate.get(d).mode,'full');
    assert.equal(byDate.get(d).drivers,0);
  }
  const broken=[...dates('2027-01-01',7,38),...dates('2027-01-09',7,38)];
  assert.equal(model.roster(broken).fullFrom,null);
  assert.equal(model.roster([...broken,{d:'2027-01-08',orders:0}]).fullFrom,null);
  assert.equal(model.roster([...broken,{d:'2027-01-08',orders:38}]).fullFrom,'2027-01-15');
});
test('The permanent roster uses served volume, including paid orders above the forecast capacity',()=>{
  const days=[...dates('2027-01-01',6,29),{d:'2027-01-07',orders:90},...dates('2027-01-08',7,38)];
  const limited=model.roster(days);
  assert.equal(limited.byDate.get('2027-01-07').served,80);
  assert.equal(limited.fullFrom,null);
  days[6].observed=85;
  assert.equal(model.roster(days).fullFrom,null); // 6 × 29 + 85 = 259, exactly 37 per day.
  days[6].observed=86;
  const paid=model.roster(days);
  assert.equal(paid.fullFrom,'2027-01-15');
  near(paid.weeks[0],260/7);
  assert.equal(paid.byDate.get('2027-01-07').excess,4);
});
test('A December trigger only charges the permanent position for days within the year',()=>{
  const last=model.budget(dates('2027-12-17',14,38));
  assert.equal(last.fullFrom,'2027-12-31');
  assert.equal(last.flexDays,14);
  assert.equal(last.fullDays,1);
  assert.equal(last.secondDays,15);
  assert.equal(last.secondary,Math.round(432500*15/31)+Math.round(9731*15/31));
  const late=model.budget(dates('2027-12-18',14,38));
  assert.equal(late.fullFrom,null);
  assert.equal(late.fullDays,0);
  assert.equal(late.secondDays,14);
  assert.equal(model.budget(dates('2027-12-17',14,38),{full:true}).secondary,442231);
});
test('The first salary is fixed even at zero orders, with optional July and CAM assumptions',()=>{
  assert.deepEqual(model.payroll(1),{wage:432500,cam:9731,total:442231});
  assert.equal(model.payroll(12).total,442231);
  assert.equal(model.payroll(6,{july:true}).total,442231);
  assert.equal(model.payroll(7,{july:true}).total,470350);
  assert.equal(model.payroll(1,{relief:true}).total,441781);
  assert.equal(model.payroll(7,{relief:true}).total,442006);
  assert.equal(model.payroll(7,{july:true,relief:true}).total,470125);
  assert.throws(()=>model.payroll(13),RangeError);
  const idle=model.budget([],{full:true});
  assert.equal(idle.result,-12*(500000+442231));
  assert.equal(idle.secondary,0);
  assert.equal(idle.firstDouble,null);
  assert.equal(model.budget(dates('2027-01-01',365,29.99)).courier,idle.courier);
});
test('Monthly pricing combines flexible days and permanent coverage without duplicating salary',()=>{
  const days=[
    {d:'2027-01-21',orders:30.1},{d:'2027-01-04',orders:30},{d:'2027-01-01',orders:29.9},
    ...dates('2027-02-01',14,30),...dates('2027-06-01',30,60),
    {d:'2027-07-01',orders:85},{d:'2027-07-02',orders:93,observed:93}
  ];
  for(const options of [{},{full:true},{july:true},{relief:true},{full:true,relief:true,july:true}]){
    const year=model.budget(days,options);
    assert.equal(year.firstDouble,'2027-01-04');
    // The first qualifying week includes two zero days, May 30–31, and five days of 60.
    assert.equal(year.fullFrom,'2027-06-13');
    assert.equal(year.flexDays,2+14+12);
    assert.equal(year.fullDays,18+184);
    assert.equal(year.secondDays,year.flexDays+year.fullDays);
    assert.equal(year.stretchDays,2);
    assert.equal(year.overDays,1);
    assert.equal(year.excess,5);
    near(year.orders,year.demand-5);
    const extra=(i,n,length)=>{
      const {wage,cam}=model.payroll(i,options);
      return options.full?wage+cam:Math.round(wage*n/length)+Math.round(cam*n/length);
    };
    assert.equal(year.months[0].secondary,extra(1,2,31));
    assert.equal(year.months[1].secondary,extra(2,14,28));
    assert.equal(year.months[2].secondary,0);
    assert.equal(year.months[5].secondary,year.months[5].primary);
    assert.equal(year.months[6].secondary,model.payroll(7,options).total);
    assert.equal(year.months[11].secondary,model.payroll(12,options).total);
    assert.equal(year.months[11].orders,0);
    for(const field of ['orders','demand','excess','flexDays','fullDays','secondDays','primary','secondary','gross','cam','courier','overhead','processing','result'])
      near(year[field],year.months.reduce((sum,m)=>sum+m[field],0));
    near(year.revenue,year.orders*1400);
    near(year.basket,year.orders*7000);
    near(year.result,year.orders*(1400-125)-year.overhead-year.primary-year.secondary);
    const after=1389.65,alt=model.sensitivity(year,{after});
    near(alt.result,year.orders*after-year.overhead-year.courier);
    const thresholds=month=>[1,2].map(n=>Math.ceil((500000+n*model.payroll(month,options).total)/after));
    assert.deepEqual(alt.firstHalf,thresholds(1));
    assert.deepEqual(alt.secondHalf,thresholds(7));
  }
});
test('An in-progress report never rescales receipts already observed. Null amounts stay unknown',()=>{
  const data=sample();
  data.end='2026-12-31';data.partialDay='2027-01-01';data.refreshed='2027-01-01T14:00:00Z';
  for(const r of data.restaurants.rows)r.d=forecastEngine.add(r.d,13);
  data.restaurants.rows.push({...data.restaurants.rows.at(-1),d:'2027-01-01',net:null});
  const result=model.project(data,{});
  assert.equal(result.days[0].d,data.partialDay);
  for(const r of [result.days[0],result.days[0].low,result.days[0].high]){
    assert.equal(r.orders,1);
    assert.equal(r.gross,8000);
    assert.equal(r.net,null);
  }
  assert.equal(model.project({...data,end:'2027-12-31',partialDay:null},{}),null);
});
test('An in-progress day above capacity only loses estimated future demand in the operating budget',()=>{
  const data=sample(),d='2027-01-01';
  data.end='2026-12-31';data.partialDay=d;data.refreshed=d+'T11:00:00Z';
  for(const r of data.restaurants.rows)r.d=forecastEngine.add(r.d,13);
  data.restaurants.rows.push({...data.restaurants.rows[0],d,orders:85,gross:680000,hours:[[12,85,680000]]});
  const day=model.project(data).days[0];
  for(const scenario of [day,day.low,day.high]){
    assert.equal(scenario.orders,88);
    const year=model.budget([{d,orders:scenario.orders,observed:85}]);
    assert.equal(year.demand,88);
    assert.equal(year.orders,85);
    assert.equal(year.excess,3);
    assert.equal(year.revenue,85*1400);
  }
});
