import assert from 'node:assert/strict';
import test from 'node:test';
import {createHash} from 'node:crypto';
import {RestaurantCollector, keepBook, restaurantReport} from '../cloud/restaurants.mjs';
import {directReport} from '../cloud/direct.mjs';
import {pollRestaurants} from '../cloud/stripe.mjs';

const asOf='2026-03-21T18:00:00.000Z',d='2026-03-21';
const key='rk_live_fake',dest='acct_mock',rid=createHash('sha256').update(dest).digest('hex').slice(0,32);
const makeCharge=(id='ch_test',overrides={})=>({
  id,object:'charge',livemode:true,status:'succeeded',captured:true,disputed:false,amount:5000,
  created:Date.parse(asOf)/1000,amount_refunded:0,customer:null,currency:'ron',
  balance_transaction:{object:'balance_transaction',currency:'ron',amount:5000,fee:100},
  metadata:{order_id:'order_'+id},transfer:'tr_original',application_fee_amount:700,
  transfer_data:{destination:dest,amount:null},...overrides
});
async function aggregate(...charges){
  const collector=new RestaurantCollector();
  const report=await directReport(key,Date.parse(asOf)+60000,async()=>Response.json({
    object:'list',has_more:false,url:'/v1/charges',data:charges
  }),collector);
  const facts=await collector.finish(report);
  assert.ok(facts);
  assert.doesNotMatch(JSON.stringify(facts),/acct_|ch_test|order_ch|tr_original/);
  return facts;
}
const row={rid,d,brand:'Pizzerie',gross:5000,n:1,orders:1,unverified:0,ref_n:1,
  app:700,app_back:140,refunds:1000,sent:5000,recovered:1000,missing:0};
const book={asOf,rows:[row]};

test('Connect returns, partial refunds, retained fees and unmatched reversals use actual movements',async()=>{
  const facts=await aggregate(makeCharge('ch_test',{amount_refunded:1000,metadata:{}}));
  const result=b=>restaurantReport(facts,b).rows[0];
  assert.equal(facts.rows[0].rid,rid);
  assert.equal(result(null).net,null);
  assert.equal(result(null).unverified,1);
  assert.equal(result(book).orders,1);
  assert.equal(result(book).appBack,140);
  assert.equal(result(book).net,460);
  assert.deepEqual(result(book).hours,[[20,1,5000]]);
  assert.equal(result({asOf,rows:[{...row,recovered:0}]}).net,-540);
  assert.equal(result({asOf,rows:[{...row,app_back:0}]}).net,600);
  assert.equal(result({asOf,rows:[{...row,refunds:500}]}).net,null);
  assert.equal(result({asOf,rows:[{...row,missing:1}]}).net,null);
  assert.equal(result({asOf,rows:[{...row,brand:'person@example.invalid'}]}).name.includes('@'),false);
});
test('Direct payments appear between SQL extracts, without double counting previously refunded amounts',async()=>{
  const facts=await aggregate(makeCharge('ch_later'),makeCharge('ch_test',{amount_refunded:1000}));
  const r=restaurantReport(facts,book).rows[0];
  assert.deepEqual([r.n,r.orders,r.gross,r.fees,r.app,r.appBack,r.net],[2,2,10000,200,1400,140,1060]);
  const pending=await aggregate(makeCharge('ch_later',{amount_refunded:1}),makeCharge('ch_test',{amount_refunded:1000}));
  assert.equal(restaurantReport(pending,book).rows[0].net,null);
});
test('Distinct orders, DST dates, missing Stripe fee and disputed charges',async()=>{
  const facts=await aggregate(makeCharge(),makeCharge('ch_earlier',{
    metadata:{order_id:'order_ch_test'},created:Date.parse('2026-03-20T21:59:59Z')/1000
  }));
  const r=restaurantReport(facts).rows;
  assert.equal(r.length,2);
  assert.equal(r[0].d,'2026-03-20');
  assert.equal(r[0].orders,1);
  assert.equal(r[1].orders,0);
  assert.equal(r[1].net,600);
  const missing=restaurantReport(await aggregate(makeCharge('ch_test',{balance_transaction:null}))).rows[0];
  assert.equal(missing.fees,null);
  assert.equal(missing.net,null);
  const disputed=restaurantReport(await aggregate(makeCharge('ch_test',{disputed:true}))).rows[0];
  assert.equal(disputed.net,null);
  assert.equal(keepBook(book,{asOf,rows:[]}),false);
  assert.equal(keepBook(book,{asOf,rows:[{...row,gross:4900}]}),false);
  assert.equal(keepBook(book,{asOf,rows:[{...row,app_back:200}]}),true);
});
test('Only complete, unique Connect rows in RON may refresh the cached reconciliation',async()=>{
  const data={...row,currency:'ron'};
  const get=rows=>pollRestaurants(key,'qrun_test',async()=>Response.json({
    object:'v2.data.query_run',livemode:true,id:'qrun_test',status:'succeeded',refreshed_at:asOf,
    result:{row_count:rows.length,inline:{rows:rows.map(data=>({data}))}}
  }));
  const r=await get([data]);
  assert.deepEqual(r,{done:true,...book});
  for(const rows of [[],[data,data],[{...data,extra:'private'}],[{...data,orders:2}],[{...data,currency:'eur'}],
      [{...data,rid:dest}],[{...data,app_back:701}],[{...data,ref_n:-1}]]){
    await assert.rejects(get(rows),/INCOMPLETE/);
  }
});
