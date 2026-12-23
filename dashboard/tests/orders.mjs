import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {OrdersCollector} from '../cloud/orders.mjs';
import {directReport} from '../cloud/direct.mjs';
import {RestaurantCollector,restaurantReport} from '../cloud/restaurants.mjs';

const day='2026-12-19',time=Date.parse('2026-12-18T22:04:05Z')/1000;
const account='acct_RestTest',rid=createHash('sha256').update(account).digest('hex').slice(0,32);
const book={rows:[{rid,brand:'Bistro de test'}]};
const charge=(id,change={})=>({
  object:'charge',id:'ch_Sample'+id,status:'succeeded',captured:true,livemode:true,created:time,
  amount:3400,amount_refunded:0,currency:'ron',disputed:false,application_fee_amount:300,
  transfer_data:{destination:account,amount:null},transfer:'tr_original',
  customer:{id:'cus_Demo',object:'customer',livemode:true,email:'  Test@Example.Invalid ',name:'   Maria  Pop  '},
  balance_transaction:{object:'balance_transaction',amount:3400,currency:'ron',fee:110,id:'txn_Private'},
  metadata:{order_id:'  GG-140  ',extra:'never-include'},payment_method:'pm_Private',
  billing_details:{name:'Billing',email:'billing@example.invalid',address:{line1:'sensitive-address'}},
  receipt_email:'receipt@example.invalid',...change
});
async function collect(list,menu=book){
  const collector=new OrdersCollector();
  for(const entry of list)collector.add(entry,day,0);
  return collector.finish(menu);
}
test('Charge data is isolated from reports, with the same local date, restaurant key and net as the ranking',async()=>{
  const c=charge(1),collector=new OrdersCollector(),restaurants=new RestaurantCollector();
  const snapshot=await directReport('rk_live_fake',(time+3600)*1000,async()=>Response.json({
    object:'list',has_more:false,url:'/v1/charges',data:[c]
  }),{add(...args){collector.add(...args);restaurants.add(...args)}});
  const facts=await restaurants.finish(snapshot);
  assert.doesNotMatch(JSON.stringify({snapshot,facts,collector}),/Maria|example\.invalid|GG-140|acct_|ch_Sample|cus_Demo/);
  const [payment]=await collector.finish(book);
  assert.match(payment.id,/^[a-f0-9]{32}$/);
  assert.match(payment.customerKey,/^[a-f0-9]{32}$/);
  assert.deepEqual(payment,{
    id:payment.id,created:time,day,order:'GG-140',client:'Maria Pop',email:'test@example.invalid',
    customerKey:payment.customerKey,restaurant:'Bistro de test',restaurantKey:'r-'+rid.slice(0,16),
    amount:3400,refund:0,net:190,disputed:false
  });
  const r=restaurantReport(facts,book).rows[0];
  assert.deepEqual([payment.restaurantKey,payment.restaurant,payment.net],[r.key,r.name,r.net]);
  assert.doesNotMatch(JSON.stringify(payment),/ch_Sample|acct_|cus_Demo|tr_original|pm_Private|txn_Private|sensitive-address|never-include/);
});
test('Keep distinct payments for one order, deduplicate a repeated charge, preserve keys after a refund and refresh of the book',async()=>{
  const list=[charge(1),charge(2,{created:time+5}),charge(3,{created:time+1})];
  const initial=await collect(list,null);
  assert.equal(new Set(initial.map(r=>r.id)).size,3);
  assert.deepEqual(initial.map(r=>r.created),[time+5,time+1,time]);
  assert.ok(initial.every(r=>r.order==='GG-140'&&r.restaurant.startsWith('Restaurant · ')));
  const updated=await collect([...list,charge(1,{amount_refunded:3400})]);
  assert.deepEqual(updated.map(r=>r.id),initial.map(r=>r.id));
  assert.equal(updated[2].net,null);
  assert.equal(updated[2].refund,3400);
  assert.equal(updated[2].restaurant,'Bistro de test');
});
test('Only normalized email or an available customer identifier links payments, with billing and receipt fallbacks',async()=>{
  const anonymous={customer:null,billing_details:{name:'Maria Pop'},receipt_email:null};
  const linked={...anonymous,customer:{id:'cus_Other',name:'Maria Pop',email:null}};
  const [a,b,c,d,e,f,g,h]=await collect([
    charge(1),charge(2,{customer:null,billing_details:{email:'test@example.invalid',name:'Billed'}}),
    charge(3,{customer:null,billing_details:null}),charge(4,anonymous),charge(5,anonymous),
    charge(6,linked),charge(7,linked),charge(8,{...anonymous,customer:{id:'cus_Other',deleted:true}})
  ]);
  assert.equal(a.customerKey,b.customerKey);
  assert.equal(b.client,'Billed');
  assert.equal(c.client,null);
  assert.equal(c.email,'receipt@example.invalid');
  assert.notEqual(c.customerKey,a.customerKey);
  assert.equal(d.customerKey,null);
  assert.equal(e.customerKey,null);
  assert.equal(f.customerKey,g.customerKey);
  assert.ok(f.customerKey&&f.customerKey!==a.customerKey);
  assert.equal(h.customerKey,null);
});
test('No accidental Stripe identifiers, uncontrolled metadata, or malformed names in the view',async()=>{
  const list=['<img onerror=alert(1)>','ch_Private','cus_Secret','evt_123','pi_abc','GG-py_123','GG-123@invalid','rk_live_key',{},'x'.repeat(100)];
  const rows=await collect(list.map((order_id,i)=>charge(i,{metadata:{order_id},customer:null,
    billing_details:{name:'<script>bad</script>',email:'invalid'},receipt_email:null})),
    {rows:[{rid,brand:'wrong@example.invalid'}]});
  assert.equal(rows.length,list.length);
  for(const row of rows){
    assert.equal(row.order,null);
    assert.equal(row.client,null);
    assert.equal(row.email,null);
    assert.match(row.restaurant,/^Restaurant · [A-F0-9]{5}$/);
  }
  const [entry]=await collect([charge('a',{metadata:{order_id:'5722'},customer:{name:'Ana\u202e\nȘerban'},
    billing_details:null,receipt_email:null,transfer_data:null})]);
  assert.equal(entry.client,'Ana Șerban');
  assert.equal(entry.order,'5722');
  assert.equal(entry.restaurant,'Fără restaurant');
  assert.equal(entry.net,null);
  const [untrusted]=await collect([charge('b',{metadata:{order_id:'order_SyntheticPrivate'}})],
    {rows:[{rid,brand:'pm_Private'}]});
  assert.equal(untrusted.order,'order_SyntheticPrivate');
  assert.match(untrusted.restaurant,/^Restaurant · [A-F0-9]{5}$/);
});
test('Only successful captured Live RON charges qualify, with captured amounts and cautious per-payment earnings',async()=>{
  const invalid=[{status:'failed'},{status:'pending'},{captured:false},{currency:'eur'},{livemode:false},
    {amount_captured:0},{amount_captured:3401},{amount_captured:2,amount_refunded:5},{id:'invalid'},{amount:-1}];
  assert.deepEqual(await collect(invalid.map((props,i)=>charge(i,props))),[]);
  const unknown=[{disputed:true},{amount_refunded:500},{balance_transaction:null},{application_fee_amount:null},
    {transfer:null},{transfer_data:{destination:account,amount:3100}},{transfer:{id:'tr_example',reversed:true}},
    {transfer:{id:'tr_example',currency:'usd'}},{application_fee:{amount_refunded:1}},
    {application_fee:{amount:600}},{application_fee:{amount:300,currency:'usd'}},
    {transfer_data:{destination:account},destination:'acct_other'},
    {balance_transaction:{amount:3400,currency:'eur',fee:100}},{amount_captured:2000}];
  const rows=await collect(unknown.map((props,i)=>charge(i,props)));
  assert.equal(rows.length,unknown.length);
  assert.ok(rows.every(r=>r.net===null));
  assert.ok(rows[0].disputed);
  assert.equal(rows[1].refund,500);
  assert.equal(rows.at(-1).amount,2000);
  const [entry]=await collect([charge(1,{amount_captured:2400,application_fee_amount:0,
    transfer_data:{destination:{id:account}},balance_transaction:{amount:2400,currency:'ron',fee:80}})]);
  assert.equal(entry.net,-80);
  assert.equal(entry.amount,2400);
  assert.equal(entry.restaurant,'Bistro de test');
});
