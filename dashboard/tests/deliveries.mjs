import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DeliveryFeed,deliveriesEnabled,deliveryInterval} from '../cloud/deliveries.mjs';

const env={GREENGO_ADMIN_EMAIL:'ops@example.invalid',GREENGO_ADMIN_PASSWORD:'synthetic-password'};
const loginUrl='https://app.green-go.ro/api/users/login';
const active={orderId:42,status:'READY_TO_PICK',merchantId:3,merchantName:'Bistro & Grădină',
  courierName:'Ștefan Marin Ionescu',creationTime:'2026-12-22T23:50:00+02:00',
  pickUpTime:'2026-12-23T00:15:00+02:00',chargedTotalCents:8500};
const batch={cursor:null,deliveries:[active]};
const b64=value=>Buffer.from(JSON.stringify(value)).toString('base64url');
const granted=()=>{
  const expires=Math.floor(Date.now()/1000)+3600;
  const token=b64({alg:'HS256'})+'.'+b64({sub:'1',exp:expires})+'.synthetic';
  return {token,res:Response.json({action:'authenticated',token,userToken:{token,expires}})};
};
// Simulated backend: the admin login succeeds unless overridden; every other
// request is a delivery search answered by respond().
function mockBackend(t,respond,login=granted){
  const backend={logins:0,searches:[]};
  t.mock.method(globalThis,'fetch',async(url,init)=>{
    if(url===loginUrl){
      backend.logins++;
      const {token,res}=login();
      backend.token=token;
      return res;
    }
    backend.searches.push([url,init]);
    return respond(url,init);
  });
  return backend;
}
const mockBatch=(t,value)=>mockBackend(t,async()=>Response.json(value));

test('Admin credentials are required, no fallback to legacy tokens or public requests',async t=>{
  const backend=mockBatch(t,batch);
  const configs=[{},{GREENGO_DELIVERIES_TOKEN:'legacy.static.token',GREENGO_COURIERS_TOKEN:'another-secret'},
    {GREENGO_ADMIN_EMAIL:env.GREENGO_ADMIN_EMAIL},{GREENGO_ADMIN_PASSWORD:env.GREENGO_ADMIN_PASSWORD},
    ...[null,undefined,'',' ',true].map(value=>({...env,GREENGO_ADMIN_PASSWORD:value}))];
  for(const config of configs){
    assert.equal(deliveriesEnabled(config),false);
    assert.deepEqual(await new DeliveryFeed(config).read(),{configured:false});
  }
  assert.equal(backend.logins+backend.searches.length,0);
  assert.equal(deliveriesEnabled(env),true);
  assert.equal(deliveryInterval(env),120);
  assert.equal(deliveryInterval({GREENGO_DELIVERIES_INTERVAL:15}),120);
  assert.equal(deliveryInterval({GREENGO_DELIVERIES_INTERVAL:'15'}),15);
});

test('A failed admin login makes the feed unavailable, never empty, without a search',async t=>{
  const failures=[
    ()=>({res:Response.json({message:'Invalid credentials'},{status:401})}),
    ()=>({res:Response.json({action:'otp'})}),
    ()=>({res:new Response('<html>',{headers:{'Content-Type':'text/html'}})}),
    ()=>{throw Error('offline')}
  ];
  for(const login of failures){
    const backend=mockBackend(t,async()=>Response.json({deliveries:[]}),login);
    assert.equal(await new DeliveryFeed(env).read(),null);
    assert.equal(backend.logins,1);
    assert.equal(backend.searches.length,0);
    t.mock.restoreAll();
  }
});

test('An injected session is used as is and a null result is unavailable',async()=>{
  const calls=[];
  const feed=new DeliveryFeed(env,{authorizedFetch:async(...args)=>{calls.push(args);return null}});
  assert.equal(await feed.read(),null);
  assert.equal(calls.length,1);
  assert.equal(calls[0][1].headers.Authorization,undefined);
});

test('Android active-only POST, no date restriction, no private fields, zero stays distinct from missing',async t=>{
  const backend=mockBatch(t,{deliveries:[
    {...active,customerName:'Private User',clientEmail:'hidden@example.invalid',address:'Never include',
      phone:'123456789',pickupAddress:'Private pickup',deliveredBy:123,notes:'confidential'},
    {orderId:43,status:'IN_PROGRESS',merchantId:7,pickupAddress:'Private pickup',chargedTotalCents:0},
    {orderId:44,status:'ACCEPTED',courierName:'Alina'},
    {orderId:45,status:'PICKED_UP',courierPickedUpTime:'2026-12-22T22:20:00.123456Z',
      pickUpTime:'2026-12-22T22:15:00Z'}
  ]});
  const feed=new DeliveryFeed({...env,GREENGO_DELIVERIES_PATH:'https://example.invalid/'});
  const result=await feed.read();
  assert.equal(backend.logins,1);
  assert.equal(backend.searches.length,1);
  const [url,options]=backend.searches[0];
  assert.equal(url,'https://app.green-go.ro/api/deliveries/search');
  assert.equal(options.method,'POST');
  assert.equal(options.redirect,'manual');
  assert.equal(options.cache,'no-store');
  assert.ok(options.signal instanceof AbortSignal);
  assert.equal(options.headers.Authorization,'Bearer '+backend.token);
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
  assert.doesNotMatch(JSON.stringify({feed,result}),/Ionescu|Private|hidden|Never|123456789|confidential|synthetic|ops@example/);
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
  const backend=mockBackend(t,async()=>Response.json(index<cases.length?cases[index++]:{deliveries:[]}));
  const feed=new DeliveryFeed(env);
  for(const _ of cases)assert.equal(await feed.read(),null);
  assert.deepEqual((await feed.read()).deliveries,[]);
  assert.equal(index,cases.length);
  assert.equal(backend.logins,1,'One admin session serves every search');
});

test('Auth failures, redirects, network and JSON errors never turn into an empty list',async t=>{
  // A fresh feed per case: a 401 on a fresh session backs off for 60 s by design.
  const cases=[
    ...[401,403,429,500,206].map(status=>Response.json(batch,{status})),
    Response.redirect('https://example.invalid/'),new Response(JSON.stringify(batch)),
    new Response('{',{headers:{'Content-Type':'application/json'}}),
    Response.json(batch,{headers:{'Content-Range':'items 0-0/2'}}),null
  ];
  const count=cases.length;
  const backend=mockBackend(t,async()=>{
    const result=cases.shift();
    if(result===null)throw Error('offline: secret');
    return result;
  });
  for(let i=0;i<count;i++)assert.equal(await new DeliveryFeed(env).read(),null);
  assert.equal(backend.searches.length,count);
  assert.equal(backend.logins,count);
});

test('Concurrent reads share a single request; only successful snapshots survive to the next interval',async t=>{
  let now=Date.now(),failed=false;
  t.mock.method(Date,'now',()=>now);
  const backend=mockBackend(t,async()=>Response.json(batch,{status:failed?503:200}));
  for(const interval of [120,15]){
    const config=interval===15?{...env,GREENGO_DELIVERIES_INTERVAL:'15'}:env;
    const initial=backend.searches.length,feed=new DeliveryFeed(config);
    const [a,b]=await Promise.all([feed.read(),feed.read()]);
    assert.deepEqual(a,b);
    assert.equal(a.asOf,new Date(now).toISOString());
    now+=interval===120?114000:13000;
    assert.deepEqual(await feed.read(),a);
    assert.equal(backend.searches.length,initial+1);
    now+=6000;
    failed=true;
    assert.equal(await feed.read(),null);
    failed=false;
    assert.notEqual((await feed.read()).asOf,a.asOf);
    assert.equal(backend.searches.length,initial+3);
  }
});
