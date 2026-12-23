import test from 'node:test';
import assert from 'node:assert/strict';
import {customerReport} from '../cloud/customers.mjs';

function row(n,day,changes={}){
  return {id:'private-payment-'+n,created:Date.parse(day+'T11:00:00Z')/1000,day,
    client:'Ana Maria Ionescu',email:'private@example.invalid',customerKey:'private-user',
    order:'secret-code-'+n,restaurantKey:'private-shop',restaurant:'Bistro',
    amount:2500,refund:0,net:125,disputed:false,...changes};
}

test('Selected dates and full history have separate counts, values and exact average elapsed days',()=>{
  const rows=[
    row(1,'2026-12-01',{settled:true}),
    row(2,'2026-12-12',{amount:3400,refund:400,net:100,settled:true}),
    row(3,'2026-12-12',{created:Date.parse('2026-12-12T17:00:00Z')/1000,
      restaurantKey:'private-shop-2',restaurant:'Alt bistro',net:-25}),
    row(4,'2026-12-17',{refund:2500,net:-90,settled:true}),
    row(5,'2026-12-19',{client:'Future Name'}),
    row(6,'2026-12-15',{customerKey:'private-user-2',client:'Mihai P.',refund:2500,net:null}),
  ].reverse();
  const before=structuredClone(rows);
  const report=customerReport(rows,'2026-12-12','2026-12-18');
  assert.deepEqual(rows,before);
  assert.deepEqual([report.active,report.repeat,report.multi,report.orders],[1,1,1,2]);
  assert.deepEqual(report.coverage,{payments:4,eligible:2,refunded:2,unidentified:0,missingOrder:0,ambiguous:0});
  assert.equal(report.historyCoverage.payments,5);
  assert.deepEqual(report.clients,[{name:'Ana I.',age:6,period:{
    payments:3,orders:2,first:'2026-12-12',last:'2026-12-12',averageDays:.25,
    paid:5500,gross:8400,net:-15,estimated:1,missingNet:0,
    restaurants:2,favorites:['Alt bistro','Bistro']
  },history:{
    payments:4,orders:3,first:'2026-12-01',last:'2026-12-12',averageDays:5.625,
    paid:8000,gross:10900,net:110,estimated:1,missingNet:0,
    restaurants:2,favorites:['Bistro']
  }}]);
  assert.doesNotMatch(JSON.stringify(report),/secret|private|@|Maria|Ionescu|Future|Mihai/);
});

test('Deduplicate charges and shop-specific orders, date retries at first retained payment, never duplicate money',()=>{
  const rows=[
    row(1,'2026-11-29',{orderKey:'x'}),
    row(2,'2026-12-01',{orderKey:'x'}),
    row(3,'2026-12-02',{orderKey:'y',refund:2500,net:-115,settled:true}),
    row(4,'2026-12-03',{orderKey:'y'}),
    row(5,'2026-12-04',{orderKey:'y',restaurantKey:'shop2',restaurant:'Terasa'}),
    row(6,'2026-12-04',{order:null,orderKey:'y'}),
    row(6,'2026-12-04',{order:null,orderKey:'y'}),
  ];
  const report=customerReport(rows.reverse(),'2026-12-01','2026-12-04');
  const [{period,history}]=report.clients;
  assert.equal(period.first,'2026-12-03');
  assert.equal(period.orders,2);
  assert.equal(history.orders,3);
  assert.equal(period.gross,12500);
  assert.equal(period.paid,10000);
  assert.equal(period.net,385);
  assert.equal(period.payments,5);
  assert.equal(report.coverage.eligible,4);
  assert.equal(report.coverage.refunded,1);
  assert.equal(history.payments,6);
  assert.equal(history.paid,12500);
  assert.equal(report.repeat,1);
  assert.equal(report.multi,1);
});

test('Order eligibility warnings are disjoint. A conflicting key cannot be silently assigned to either buyer',()=>{
  const day='2026-12-04';
  const rows=[
    row(1,day,{order:'a'}),
    row(2,day,{order:'a',customerKey:'second-person'}),
    row(3,day,{restaurantKey:'r-none'}),
    row(4,day,{order:null}),
    row(5,day,{customerKey:null}),
    row(6,day,{customerKey:null,refund:2500}),
    row(7,day,{order:'b'}),
    row(8,day,{order:'b'}),
    row(9,'2026-12-05',{order:'b',customerKey:'future-person'})
  ];
  const report=customerReport(rows,day,day);
  assert.deepEqual(report.coverage,{payments:8,eligible:2,refunded:1,missingOrder:2,unidentified:1,ambiguous:2});
  assert.equal(report.orders,1);
  assert.equal(report.repeat,0);
  assert.equal(report.clients[0].period.payments,5);
  assert.equal(report.clients[0].period.averageDays,null);
  assert.equal(customerReport(rows,day,'2026-12-05').active,0);
});

test('Never sum incomplete earnings; unknown historical net does not suppress valid period values',()=>{
  const [a,b]=['2026-12-01','2026-12-10'];
  const second={client:'Bálint Țurcanu',customerKey:'second'};
  const rows=[
    row(1,a,{refund:2500,net:null}),
    row(2,b,{net:0,settled:true}),
    row(3,b,{...second,net:null}),
    row(4,b,{...second,net:-11,settled:true}),
  ];
  const {clients:[balint,ana]}=customerReport(rows,b,b);
  assert.equal(balint.name,'Bálint Ț.');
  assert.equal(balint.period.net,null);
  assert.equal(balint.period.missingNet,1);
  assert.equal(ana.period.net,0);
  assert.equal(ana.period.missingNet,0);
  assert.equal(ana.history.net,null);
  assert.equal(ana.history.missingNet,1);
  assert.equal(ana.period.estimated,0);
});

test('At-risk and inactive buyers remain visible even if absent in the chosen period, age uses Bucharest date labels',()=>{
  const ages=[13,14,29,30];
  const day='2026-12-31';
  const rows=ages.map((age,i)=>row(i,'2026-12-'+String(31-age).padStart(2,'0'),{
    customerKey:'person-'+i,client:[null,'Unu','someone@private.invalid','cus_RAW'][i]}));
  const {clients,active,repeat,multi}=customerReport(rows,day,day);
  assert.deepEqual([active,repeat,multi],[0,0,0]);
  assert.deepEqual(clients.map(x=>x.age),ages);
  assert.deepEqual(clients.map(x=>x.name),['Client fără nume','Unu','Client fără nume','Client fără nume']);
  for(const c of clients){
    assert.equal(c.period.orders,0);
    assert.equal(c.period.net,null);
    assert.deepEqual(c.period.favorites,[]);
    assert.equal(c.history.orders,1);
  }
});

test('Weekly trend counts distinct buyers who returned after an earlier calendar week, with clipped and zero weeks',()=>{
  const second={client:'Maria Popescu',customerKey:'other'};
  const rows=[
    row(1,'2026-12-21'), // Monday, before selected Wednesday but not before Monday
    row(2,'2026-12-23'),
    row(3,'2026-12-23'),
    row(4,'2026-12-20',second),
    row(5,'2026-12-27',second),
    row(6,'2026-12-28'),
    row(7,'2027-01-03'),
    row(8,'2027-01-06',{refund:2500}),
  ].reverse();
  const report=customerReport(rows,'2026-12-23','2027-01-06');
  assert.deepEqual(report.weeks,[
    {from:'2026-12-23',to:'2026-12-27',active:2,returning:1,partial:true},
    {from:'2026-12-28',to:'2027-01-03',active:1,returning:1,partial:false},
    {from:'2027-01-04',to:'2027-01-06',active:0,returning:0,partial:true},
  ]);
  assert.equal(report.active,2);
  assert.equal(report.repeat,1);
  assert.deepEqual(customerReport([],'2026-12-20','2026-12-20').clients,[]);
});
