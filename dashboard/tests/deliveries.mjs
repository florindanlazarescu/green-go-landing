import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DeliveryFeed,deliveriesEnabled,deliveryInterval} from '../cloud/deliveries.mjs';

const env={GREENGO_DELIVERIES_TOKEN:'synthetic.operations.token'};
const active={orderId:42,status:'READY_TO_PICK',merchantId:3,merchantName:'Bistro & Grădină',
  courierName:'Ștefan Marin Ionescu',creationTime:'2026-12-22T23:50:00+02:00',
  pickUpTime:'2026-12-23T00:15:00+02:00',chargedTotalCents:8500};
const batch={cursor:null,deliveries:[active]};
const mockBatch=(t,value)=>t.mock.method(globalThis,'fetch',async()=>Response.json(value));

test('Dedicated credentials are required, no fallback to another token or public requests',async t=>{
  const requests=mockBatch(t,batch);
  for(const token of [null,undefined,'',' ','abc\r\nOther: header',true]){
    const config={GREENGO_COURIERS_TOKEN:'another-secret',GREENGO_DELIVERIES_TOKEN:token};
    assert.equal(deliveriesEnabled(config),false);
    assert.deepEqual(await new DeliveryFeed(config).read(),{configured:false});
  }
  assert.equal(requests.mock.callCount(),0);
  assert.equal(deliveriesEnabled(env),true);
  assert.equal(deliveryInterval(env),120);
  assert.equal(deliveryInterval({GREENGO_DELIVERIES_INTERVAL:15}),120);
  assert.equal(deliveryInterval({GREENGO_DELIVERIES_INTERVAL:'15'}),15);
});

test('Android active-only POST, no date restriction, no private fields, zero stays distinct from missing',async t=>{
  const requests=mockBatch(t,{deliveries:[
    {...active,customerName:'Private User',clientEmail:'hidden@example.invalid',address:'Never include',
      phone:'123456789',pickupAddress:'Private pickup',deliveredBy:123,notes:'confidential'},
    {orderId:43,status:'IN_PROGRESS',merchantId:7,pickupAddress:'Private pickup',chargedTotalCents:0},
    {orderId:44,status:'ACCEPTED',courierName:'Alina'},
    {orderId:45,status:'PICKED_UP',courierPickedUpTime:'2026-12-22T22:20:00.123456Z',
      pickUpTime:'2026-12-22T22:15:00Z'}
  ]});
  const feed=new DeliveryFeed({...env,GREENGO_DELIVERIES_PATH:'https://example.invalid/'});
  const result=await feed.read();
  assert.equal(requests.mock.callCount(),1);
  const [url,options]=requests.mock.calls[0].arguments;
  assert.equal(url,'https://app.green-go.ro/api/deliveries/search');
  assert.equal(options.method,'POST');
  assert.equal(options.redirect,'manual');
  assert.equal(options.cache,'no-store');
  assert.ok(options.signal instanceof AbortSignal);
  assert.equal(options.headers.Authorization,'Bearer '+env.GREENGO_DELIVERIES_TOKEN);
  assert.equal(options.headers['Content-Type'],'application/json');
  assert.deepEqual(JSON.parse(options.body),{
    queryFilter:{AllDeliveries:{}},merchants:[],statuses:['IN_PROGRESS','ACCEPTED','READY_TO_PICK','PICKED_UP']
  });
  assert.equal(result.asOf,new Date(result.asOf).toISOString());
  assert.deepEqual(result.deliveries,[
    {orderId:42,status:'READY_TO_PICK',restaurant:'Bistro & Grădină',courier:'Ștefan I.',
      created:'2026-12-22T21:50:00.000Z',deadline:'2026-12-22T22:15:00.000Z',pickedUp:null,amount:8500},
    {orderId:43,status:'IN_PROGRESS',restaurant:'Restaurant #7',courier:null,created:null,deadline:null,pickedUp:null,amount:0},
    {orderId:44,status:'ACCEPTED',restaurant:'Restaurant neidentificat',courier:'Alina',created:null,deadline:null,pickedUp:null,amount:null},
    {orderId:45,status:'PICKED_UP',restaurant:'Restaurant neidentificat',courier:null,created:null,deadline:null,
      pickedUp:'2026-12-22T22:20:00.123Z',amount:null}
  ]);
  assert.doesNotMatch(JSON.stringify({feed,result}),/Ionescu|Private|hidden|Never|123456789|confidential|synthetic/);
});

test('Pickup can be a public restaurant label only by explicit opt-in; discard contact data',async t=>{
  const entries=['Atelier Verde','Strada Exemplu 12','+40 700 000 000','test@example.invalid','<img>'];
  mockBatch(t,{deliveries:entries.map((name,i)=>({
    orderId:i+1,status:'ACCEPTED',merchantId:7,merchantName:null,pickupAddress:name,courierName:'ana@example.invalid'
  })).concat({...active,pickupAddress:'Alternative'})});
  for(const flag of [undefined,true,'1','false','true']){
    const {deliveries}=await new DeliveryFeed({...env,GREENGO_PICKUP_IS_NAME:flag}).read();
    assert.equal(deliveries[0].restaurant,flag==='true'?'Atelier Verde':'Restaurant #7');
    assert.ok(deliveries.slice(1,-1).every(r=>r.restaurant==='Restaurant #7'&&r.courier===null));
    assert.equal(deliveries.at(-1).restaurant,active.merchantName);
  }
});

test('API wall clocks use Bucharest winter and summer offsets independently of host time zone',async t=>{
  mockBatch(t,{deliveries:[{...active,creationTime:'2026-12-22 23:50:00',pickUpTime:'2026-12-23 00:15:00'},
    {...active,orderId:43,creationTime:'2026-06-22 23:50:00',pickUpTime:'2026-06-23 00:15:00'}]});
  const {deliveries:[winter,summer]}=await new DeliveryFeed(env).read();
  assert.equal(winter.created,'2026-12-22T21:50:00.000Z');
  assert.equal(winter.deadline,'2026-12-22T22:15:00.000Z');
  assert.equal(summer.created,'2026-06-22T20:50:00.000Z');
  assert.equal(summer.deadline,'2026-06-22T21:15:00.000Z');
});

test('Reject incomplete, paginated, invalid and duplicate records as a whole; do not cache failures',async t=>{
  const cases=[
    null,[],{}, {deliveries:null},{deliveries:[null]},
    ...[{cursor:0},{cursor:5},{complete:false},{nextCursor:42},{hasMore:true},{partial:true},{total:2}].map(x=>({...batch,...x})),
    {deliveries:[active,active]},{deliveries:[active,{...active,status:'ACCEPTED'}]},
    ...[{orderId:'1'},{orderId:0},{orderId:1.2},{orderId:2**53},{status:'DELIVERED'},{status:null},
      {status:'CANCELLED'},{status:'UNKNOWN'},{chargedTotalCents:-1},{chargedTotalCents:'100'},
      {chargedTotalCents:1.1},{creationTime:'2026-02-31T02:10:00Z'},{pickUpTime:'2026-03-29 03:15:00'},
      {creationTime:'2026-10-25T03:30:00'}].map(x=>({deliveries:[active,{...active,orderId:43,...x}]}))
  ];
  let index=0;
  t.mock.method(globalThis,'fetch',async()=>Response.json(index<cases.length?cases[index++]:{deliveries:[]}));
  const feed=new DeliveryFeed(env);
  for(const _ of cases)assert.equal(await feed.read(),null);
  assert.deepEqual((await feed.read()).deliveries,[]);
  assert.equal(index,cases.length);
});

test('Auth failures, redirects, network and JSON errors never turn into an empty list',async t=>{
  const cases=[
    ...[401,403,429,500,206].map(status=>Response.json(batch,{status})),
    Response.redirect('https://example.invalid/'),new Response(JSON.stringify(batch)),
    new Response('{',{headers:{'Content-Type':'application/json'}}),
    Response.json(batch,{headers:{'Content-Range':'items 0-0/2'}}),null
  ];
  const count=cases.length;
  const requests=t.mock.method(globalThis,'fetch',async()=>{
    const result=cases.shift();
    if(result===null)throw Error('offline: secret');
    return result;
  });
  const feed=new DeliveryFeed(env);
  for(let i=0;i<count;i++)assert.equal(await feed.read(),null);
  assert.equal(requests.mock.callCount(),count);
});

test('Concurrent reads share a single request; only successful snapshots survive to the next interval',async t=>{
  let now=Date.now(),failed=false;
  t.mock.method(Date,'now',()=>now);
  const requests=t.mock.method(globalThis,'fetch',async()=>Response.json(batch,{status:failed?503:200}));
  for(const interval of [120,15]){
    const config=interval===15?{...env,GREENGO_DELIVERIES_INTERVAL:'15'}:env;
    const initial=requests.mock.callCount(),feed=new DeliveryFeed(config);
    const [a,b]=await Promise.all([feed.read(),feed.read()]);
    assert.deepEqual(a,b);
    assert.equal(a.asOf,new Date(now).toISOString());
    now+=interval===120?114000:13000;
    assert.deepEqual(await feed.read(),a);
    assert.equal(requests.mock.callCount(),initial+1);
    now+=6000;
    failed=true;
    assert.equal(await feed.read(),null);
    failed=false;
    assert.notEqual((await feed.read()).asOf,a.asOf);
    assert.equal(requests.mock.callCount(),initial+3);
  }
});
