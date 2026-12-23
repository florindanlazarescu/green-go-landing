import test from 'node:test';
import assert from 'node:assert/strict';
import {OrdersCollector} from '../cloud/orders.mjs';
import {digest,restaurantReport} from '../cloud/restaurants.mjs';
import {pollRestaurants} from '../cloud/stripe.mjs';

const d='2026-12-19',asOf='2026-12-20T08:00:00Z',created=Date.parse(d+'T09:00:00Z')/1000;
const dest='acct_Fixture',rid=await digest(dest),orderKey=await digest('order:GG-42');
const id=await digest('charge:ch_Fixture');
const charge={
  object:'charge',id:'ch_Fixture',created,status:'succeeded',captured:true,livemode:true,
  amount:3400,amount_refunded:3400,currency:'ron',disputed:false,application_fee_amount:300,
  transfer_data:{destination:dest,amount:null},transfer:'tr_original',
  customer:{id:'cus_Example',name:'Ana Pop',email:'ana@example.invalid'},
  balance_transaction:{amount:3400,currency:'ron',fee:110}
};
const row={rid,d,brand:'Bistro',currency:'ron',gross:3400,n:1,orders:1,unverified:0,ref_n:1,
  app:300,app_back:300,refunds:3400,sent:3400,recovered:3400,missing:0,
  matches:[id,orderKey,3400,3400,300,300,3400,3400].join(':')};
const poll=(...rows)=>pollRestaurants('rk_live_fake','qrun_fixture',async()=>Response.json({
  object:'v2.data.query_run',livemode:true,id:'qrun_fixture',status:'succeeded',refreshed_at:asOf,
  result:{row_count:rows.length,inline:{rows:rows.map(data=>({data}))}}
}));
async function customer(book,props={}){
  const collector=new OrdersCollector();
  collector.add({...charge,...props},d);
  const [result]=await collector.finish(book,{customers:true});
  return result;
}

test('Checkout and metadata match across different payments, without changing Comenzi LIVE',async()=>{
  const book=await poll(row);
  const collector=new OrdersCollector();
  collector.add(charge,d);
  collector.add({...charge,id:'ch_Retry',created:created+1,metadata:{order_id:' GG-42 '},amount_refunded:0},d);
  const [metadata,checkout]=await collector.finish(book,{customers:true});
  assert.equal(metadata.orderKey,orderKey);
  assert.equal(checkout.orderKey,orderKey);
  assert.equal(checkout.order,null);
  assert.equal(checkout.settled,true);
  assert.equal(checkout.net,-110);
  assert.equal(metadata.settled,false);
  assert.equal(metadata.net,190);
  const [,live]=await collector.finish(book);
  assert.equal(live.net,null);
  assert.ok(!('settled' in live || 'orderKey' in live));
  assert.doesNotMatch(JSON.stringify(book),/ch_Fixture|acct_|GG-42|Ana|ana@/);
  const facts={rows:[{...row,app:300,fees:110,missingFees:0,missingApp:0}]};
  const report=restaurantReport(facts,book);
  assert.equal(report.rows[0].net,checkout.net);
  assert.ok(!JSON.stringify(report).includes(orderKey));
});

test('No estimate for pending refunds or stale settlement, even if a fallback reference is available',async()=>{
  const {matches,...old}=row;
  for(const entry of [old,{...row,matches:null},{...row,matches:''}]){
    const r=await customer(await poll(entry));
    assert.deepEqual([r.net,r.orderKey,r.settled],[null,null,false]);
  }
  const book=await poll(row);
  for(const override of [{amount_refunded:1700},{disputed:true},{balance_transaction:null},
    {application_fee_amount:280},{amount:3500},{transfer:null},{transfer:{id:'tr_fixture',amount_reversed:1000}},
    {application_fee:{amount_refunded:120}}]){
    const r=await customer(book,override);
    assert.deepEqual([r.net,r.settled],[null,false]);
  }
  const wrongDay=await poll({...row,d:'2026-12-20'});
  const wrongShop=await poll({...row,rid:await digest('acct_Another')});
  for(const other of [wrongDay,wrongShop,{...book,asOf:'2026-12-18T19:00:00Z'}]){
    const r=await customer(other);
    assert.deepEqual([r.net,r.orderKey,r.settled],[null,null,false]);
  }
  const onlyKey=await poll({...row,matches:id+':'+orderKey,refunds:0,app_back:0,ref_n:0,recovered:0});
  const stale=await customer(onlyKey);
  assert.deepEqual([stale.orderKey,stale.net,stale.settled],[orderKey,null,false]);
});

test('Partial refunds, transfer adjustments and processing fees use charge-level amounts',async()=>{
  const partial=await poll({...row,refunds:800,app_back:70,recovered:600,
    matches:[id,'',3400,800,300,70,3400,600].join(':')});
  const r=await customer(partial,{amount_refunded:800,metadata:{order_id:'GG-42'}});
  assert.deepEqual([r.net,r.orderKey,r.settled],[-80,orderKey,true]);
  const split=await poll({...row,refunds:0,ref_n:0,app_back:0,sent:3000,recovered:0,
    matches:[id,orderKey,3400,0,300,0,3000,0].join(':')});
  const s=await customer(split,{amount_refunded:0,transfer_data:{destination:dest,amount:3000}});
  assert.deepEqual([s.net,s.orderKey,s.settled],[590,orderKey,true]);
  const p=await customer(split,{amount_refunded:0,transfer_data:{destination:dest,amount:3100}});
  assert.equal(p.net,null);
});

test('Allow omitted empty entries but reject private raw fields, duplicate keys and impossible settlements',async()=>{
  const {matches,...old}=row;
  const mixed=await poll({...old,d:'2026-12-18',refunds:0,ref_n:0,app_back:0,recovered:0},row);
  assert.equal(mixed.rows[0].matches,null);
  assert.equal((await customer(mixed)).orderKey,orderKey);
  for(const invalid of ['ch_Fixture:'+orderKey,id+':GG-42',id+':',id+':'+orderKey+':99',
    id+'::3400:3400:300:301:3400:3400',id+'::9999:10:30:0:9999:0',
    id+'::3400:0:100:-1:3400:0',id+'::3400:0:0:0:100:101','x'.repeat(169)]){
    await assert.rejects(poll({...row,matches:invalid}),/INCOMPLETE/);
  }
  await assert.rejects(poll({...row,n:2,matches:[id+':'+orderKey,id+':'+orderKey].join(',')}),/INCOMPLETE/);
});
