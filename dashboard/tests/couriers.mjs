import {test} from 'node:test';
import assert from 'node:assert/strict';
import {CourierFeed,displayName} from '../cloud/couriers.mjs';

const origin='https://app.green-go.ro',count=origin+'/api/users/available-couriers';
const rosterURL=origin+'/api/admin/couriers',loginURL=origin+'/api/users/login';
const env={GREENGO_ADMIN_EMAIL:'ops@example.invalid',GREENGO_ADMIN_PASSWORD:'synthetic-password'};
const person={id:1,name:'Daria Popescu',available:true};
const feed=(couriers=[person])=>({asOf:new Date(Date.now()).toISOString(),couriers});
const b64=value=>Buffer.from(JSON.stringify(value)).toString('base64url');

// Simulated backend: admin login, Admin roster and the public checkout count.
// Every handler can be replaced per test; unknown URLs fail the test.
function mockBackend(t,{login,roster=()=>Response.json(feed()),checkout=()=>Response.json(4)}={}){
  const backend={logins:0,rosters:[],counts:[]};
  t.mock.method(globalThis,'fetch',async(url,init)=>{
    if(url===loginURL){
      backend.logins++;
      if(login)return login();
      const expires=Math.floor(Date.now()/1000)+3600;
      backend.token=b64({alg:'HS256'})+'.'+b64({sub:'1',exp:expires})+'.synthetic';
      return Response.json({action:'authenticated',token:backend.token,userToken:{token:backend.token,expires}});
    }
    if(url===rosterURL){
      backend.rosters.push(init);
      return roster(init);
    }
    assert.equal(url,count);
    backend.counts.push(init);
    return checkout(init);
  });
  return backend;
}

test('displayName keeps the first name and the last initial, otherwise the courier id',()=>{
  const cases=[
    ['Daria','Daria'],['Victor Ionescu','Victor I.'],['Victor  Ionescu Pop','Victor P.'],
    ['  ștefan \t marin\n ionescu ','ștefan I.'],['Ana ștefan','Ana Ș.'],['Ana 😀x','Ana 😀.'],
    [null,'Curier #7'],[undefined,'Curier #7'],['','Curier #7'],['   ','Curier #7'],
    ['ana@example.com','Curier #7'],['Ana <b>','Curier #7'],['<img> Ana','Curier #7'],['Ana>','Curier #7'],
    ['Ana\u0000','Curier #7'],['Ana\u200bB','Curier #7'],['Ana 07123','Ana 0.'],['0712345678 Ana','Curier #7'],['12345','Curier #7'],
    ['Ana 1234','Ana 1.'],['A'.repeat(101),'Curier #7'],['A'.repeat(100),'A'.repeat(100)],
    ['A'.repeat(120)+' Pop','Curier #7'],['Ana '+'B'.repeat(200),'Ana B.']
  ];
  for(const [name,expected] of cases)assert.equal(displayName(7,name),expected,JSON.stringify(name));
});

test('Without admin credentials only the public number is read, including zero, with shared concurrent checks',async t=>{
  let now=Date.now(),served=0;
  t.mock.method(Date,'now',()=>now);
  const backend=mockBackend(t,{checkout:init=>{
    assert.equal(init.method,'GET');
    assert.equal(init.redirect,'manual');
    assert.equal(init.headers.Authorization,undefined);
    return Response.json(served++);
  }});
  const legacy={GREENGO_COURIERS_PATH:'/api/admin/courier-presence',GREENGO_COURIERS_TOKEN:'legacy-token',
    GREENGO_DELIVERIES_TOKEN:'legacy-token',GREENGO_ADMIN_EMAIL:env.GREENGO_ADMIN_EMAIL};
  const client=new CourierFeed(legacy);
  const [a,b]=await Promise.all([client.read(),client.read()]);
  assert.deepEqual(a,{asOf:new Date(now).toISOString(),available:0});
  assert.deepEqual(a,b);
  assert.equal((await client.read()).available,0);
  assert.equal(backend.counts.length,1);
  now+=54999;
  assert.equal((await client.read()).available,0);
  assert.equal(backend.counts.length,1);
  now++;
  assert.deepEqual(await client.read(),{asOf:new Date(now).toISOString(),available:1});
  assert.equal(backend.counts.length,2);
  assert.equal(backend.logins+backend.rosters.length,0,'Legacy or partial credentials never reach the Admin roster');
});

test('An unavailable, unexpected or malformed count never turns into zero couriers',async t=>{
  const cases=[...[-1,0.5,'1',null,false,[],{count:1}].map(v=>Response.json(v)),
    new Response('0'),Response.redirect('https://example.invalid/'),Response.json(0,{status:503}),
    new Response('{',{headers:{'Content-Type':'application/json'}}),null];
  mockBackend(t,{checkout:()=>{
    const res=cases.shift();
    if(!res)throw Error('offline');
    return res;
  }});
  while(cases.length)assert.equal(await new CourierFeed({}).read(),null);
});

test('The Admin roster lists every courier in backend order with display names and no private fields',async t=>{
  const body=feed([
    {id:9,name:'Victor Ionescu Pop',available:false,online:false,email:'hidden@example.invalid',phone:'0712345678',location:{lat:1,lng:2}},
    {id:3,name:null,available:true,online:null},
    {id:5,name:'Daria',available:true},
    {id:4,name:'ana@example.invalid',available:false}
  ]);
  const backend=mockBackend(t,{roster:init=>{
    assert.equal(init.method,'GET');
    assert.equal(init.redirect,'manual');
    assert.equal(init.cache,'no-store');
    assert.ok(init.signal instanceof AbortSignal);
    assert.equal(init.headers.Authorization,'Bearer '+backend.token);
    return Response.json(body);
  }});
  const result=await new CourierFeed(env).read();
  assert.deepEqual(result,{asOf:body.asOf,couriers:[
    {name:'Victor P.',available:false},{name:'Curier #3',available:true},
    {name:'Daria',available:true},{name:'Curier #4',available:false}
  ]});
  assert.doesNotMatch(JSON.stringify(result),/online|hidden|0712|lat|Ionescu|example|synthetic/);
  assert.equal(backend.logins,1);
  assert.equal(backend.counts.length,0);
});

test('Stale, partial and untrusted rosters fall back to the public number with rosterUnavailable',async t=>{
  const now=Date.now();
  t.mock.method(Date,'now',()=>now);
  const cases=[{cursor:2},{complete:false},{couriers:{}},{asOf:new Date(Date.now()-90000).toISOString()},
    {asOf:new Date(Date.now()+5000).toISOString()},{asOf:null},{asOf:Date.now()},{asOf:'yesterday'},
    {couriers:[person,person]},{couriers:[{...person,id:0}]},{couriers:[{...person,id:'1'}]},{couriers:[null]},
    {couriers:[{...person,available:'true'}]},{couriers:[{...person,available:null}]},{couriers:[{id:1,name:'Ana'}]},
    {couriers:[{...person,name:42}]},{couriers:[{...person,name:{first:'Ana'}}]},{couriers:[{id:1,available:true}]}];
  let i=0;
  mockBackend(t,{roster:()=>Response.json({...feed(),...cases[i++]})});
  for(const _ of cases){
    const result=await new CourierFeed(env).read();
    assert.deepEqual(Object.keys(result).sort(),['asOf','available','rosterUnavailable']);
    assert.equal(result.available,4);
    assert.equal(result.rosterUnavailable,true);
  }
  assert.equal(i,cases.length);
});

test('Login failures, rejected tokens, errors and non-JSON rosters fall back to the public number',async t=>{
  const fresh=()=>new CourierFeed(env);
  const scenarios=[
    ['login rejected',{login:()=>Response.json({message:'Invalid credentials'},{status:401})},0],
    ['login offline',{login:()=>{throw Error('offline: synthetic-password')}},0],
    ['fresh-token 401',{roster:()=>new Response('',{status:401})},1],
    ['403',{roster:()=>new Response('denied',{status:403})},1],
    ['404 before the backend deploy',{roster:()=>new Response('missing',{status:404})},1],
    ['500',{roster:()=>Response.json({error:true},{status:500})},1],
    ['redirect',{roster:()=>Response.redirect('https://example.invalid/')},1],
    ['HTML',{roster:()=>new Response('<html>',{headers:{'Content-Type':'text/html'}})},1],
    ['broken JSON',{roster:()=>new Response('{',{headers:{'Content-Type':'application/json'}})},1],
    ['timeout',{roster:()=>{throw new DOMException('The operation timed out.','TimeoutError')}},1]
  ];
  for(const [name,handlers,rosters] of scenarios){
    const backend=mockBackend(t,handlers);
    const result=await fresh().read();
    assert.equal(result.available,4,name);
    assert.equal(result.rosterUnavailable,true,name);
    assert.equal(result.couriers,undefined,name);
    assert.equal(backend.logins,1,name);
    assert.equal(backend.rosters.length,rosters,name);
    assert.doesNotMatch(JSON.stringify(result),/synthetic|ops@/,name);
    t.mock.restoreAll();
  }
});

test('One admin session serves repeated roster reads; a 403 does not trigger another login',async t=>{
  let now=Date.now(),status=200;
  t.mock.method(Date,'now',()=>now);
  const backend=mockBackend(t,{roster:()=>status===200?Response.json(feed()):new Response('',{status})});
  const client=new CourierFeed(env);
  const first=await client.read();
  assert.equal(first.couriers.length,1);
  now+=54999;
  assert.deepEqual(await client.read(),first);
  assert.equal(backend.rosters.length,1);
  for(const next of [403,200,403]){
    now+=55000;
    status=next;
    const result=await client.read();
    assert.equal(next===200?result.couriers.length:result.rosterUnavailable,next===200?1:true);
  }
  assert.equal(backend.logins,1);
  assert.equal(backend.rosters.length,4);
});

test('An injected session is used for the roster without its own Authorization header',async t=>{
  const calls=[];
  const backend=mockBackend(t);
  const client=new CourierFeed(env,{authorizedFetch:async(url,init)=>{
    calls.push([url,init.headers.Authorization]);
    return Response.json(feed());
  }});
  assert.equal((await client.read()).couriers[0].name,'Daria P.');
  assert.deepEqual(calls,[[rosterURL,undefined]]);
  assert.equal(backend.logins+backend.counts.length,0);
});

test('An 89-second-old roster expires on the 90-second boundary, even during the shared cache window',async t=>{
  let now=Date.now(),asOf=new Date(now-89000).toISOString();
  t.mock.method(Date,'now',()=>now);
  const backend=mockBackend(t,{roster:()=>Response.json({asOf,couriers:[person]}),checkout:()=>Response.json(0)});
  const client=new CourierFeed(env);
  const first=await client.read();
  assert.deepEqual(first.couriers,[{name:'Daria P.',available:true}]);
  now+=999;
  assert.deepEqual(await client.read(),first);
  assert.equal(backend.rosters.length,1);
  now++;
  const [a,b]=await Promise.all([client.read(),client.read()]);
  assert.deepEqual(a,{asOf:new Date(now).toISOString(),available:0,rosterUnavailable:true});
  assert.deepEqual(b,a);
  assert.equal(backend.rosters.length,2);
  assert.equal(backend.counts.length,1);
  now+=54999;
  assert.deepEqual(await client.read(),a);
  assert.equal(backend.rosters.length+backend.counts.length,3);
  now++;
  asOf=new Date(now).toISOString();
  assert.deepEqual(await client.read(),{...first,asOf});
  assert.equal(backend.logins,1);
});

test('Expired names stay cleared when both sources fail, then a later count can restore availability',async t=>{
  let now=Date.now(),reachable=false;
  const body={asOf:new Date(now-89999).toISOString(),couriers:[person]};
  t.mock.method(Date,'now',()=>now);
  mockBackend(t,{roster:()=>Response.json(body),checkout:()=>{
    if(!reachable)throw Error('offline');
    return Response.json(2);
  }});
  const client=new CourierFeed(env);
  assert.equal((await client.read()).couriers.length,1);
  now+=2;
  assert.equal(await client.read(),null);
  reachable=true;
  // A failure is cached for 30 s so an outage cannot multiply backend calls.
  now+=29999;
  assert.equal(await client.read(),null);
  now++;
  assert.deepEqual(await client.read(),{asOf:new Date(now).toISOString(),available:2,rosterUnavailable:true});
});

test('A roster from a backend clock up to five seconds ahead is accepted and normalised',async t=>{
  const now=Date.now();
  t.mock.method(Date,'now',()=>now);
  const asOf=new Date(now+4999).toISOString().replace('Z','+00:00');
  mockBackend(t,{roster:()=>Response.json({asOf,couriers:[]})});
  assert.deepEqual(await new CourierFeed(env).read(),{asOf:new Date(now+4999).toISOString(),couriers:[]});
});
