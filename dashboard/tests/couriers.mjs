import {test} from 'node:test';
import assert from 'node:assert/strict';
import {CourierFeed} from '../cloud/couriers.mjs';

const origin='https://app.green-go.ro',count=origin+'/api/users/available-couriers';
const env={GREENGO_COURIERS_PATH:'/api/admin/courier-presence',GREENGO_COURIERS_TOKEN:'synthetic-example'};
const privateURL=origin+env.GREENGO_COURIERS_PATH;
const person={id:1,name:'Daria',online:true,available:true};
const feed=()=>({asOf:new Date().toISOString(),couriers:[person]});

test('Checkout number is live independently of Stripe, including zero, with shared concurrent checks',async t=>{
  let now=Date.now(),requests=0;
  t.mock.method(Date,'now',()=>now);
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    requests++;
    assert.equal(url,count);
    assert.equal(options.method,'GET');
    assert.equal(options.redirect,'manual');
    assert.equal(options.headers.Authorization,undefined);
    return Response.json(requests-1);
  });
  const client=new CourierFeed({});
  const [a,b]=await Promise.all([client.read(),client.read()]);
  assert.equal(a.available,0);
  assert.deepEqual(a,b);
  assert.equal((await client.read()).available,0);
  assert.equal(requests,1);
  now+=15000;
  assert.equal((await client.read()).available,1);
  assert.equal(requests,2);
});

test('An unavailable, unexpected or malformed response never turns into zero couriers',async t=>{
  const cases=[...[-1,0.5,'1',null,false,[],{count:1}].map(v=>Response.json(v)),
    new Response('0'),Response.redirect('https://example.invalid/'),Response.json(0,{status:503}),
    new Response('{',{headers:{'Content-Type':'application/json'}}),null];
  t.mock.method(globalThis,'fetch',async()=>{
    const res=cases.shift();
    if(!res)throw Error('offline');
    return res;
  });
  while(cases.length)assert.equal(await new CourierFeed({}).read(),null);
});

test('Only show online or unconfirmed available couriers and discard private fields',async t=>{
  const body=feed();
  body.couriers=[{...person,email:'hidden@example.invalid',phone:'1234',location:{lat:1,lng:2}},
    {...person,id:2,name:'Mihai',online:null},
    {...person,id:3,name:'Victor',available:false},
    {...person,id:4,name:'Offline',online:false},
    {...person,id:5,name:'Absent',online:null,available:false}];
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    assert.equal(url,privateURL);
    assert.equal(options.headers.Authorization,'Bearer synthetic-example');
    assert.equal(options.redirect,'manual');
    return Response.json(body);
  });
  assert.deepEqual(await new CourierFeed(env).read(),{asOf:body.asOf,couriers:[
    {name:'Daria',online:true,available:true},
    {name:'Mihai',online:null,available:true},
    {name:'Victor',online:true,available:false}
  ]});
});

test('A 44-second-old roster expires on the 45-second boundary, even during the shared cache window',async t=>{
  let now=Date.now(),asOf=new Date(now-44000).toISOString();
  const calls=[];
  t.mock.method(Date,'now',()=>now);
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    calls.push([url,options.headers.Authorization]);
    return url===privateURL?Response.json({asOf,couriers:[person]}):Response.json(0);
  });
  const client=new CourierFeed(env);
  const first=await client.read();
  assert.equal(first.couriers[0].name,person.name);
  now+=999;
  assert.deepEqual(await client.read(),first);
  assert.equal(calls.length,1);
  now++;
  const [a,b]=await Promise.all([client.read(),client.read()]);
  assert.deepEqual(a,{asOf:new Date(now).toISOString(),available:0,rosterUnavailable:true});
  assert.deepEqual(b,a);
  const authorized=[privateURL,'Bearer '+env.GREENGO_COURIERS_TOKEN];
  assert.deepEqual(calls,[authorized,authorized,[count,undefined]]);
  now+=10000;
  asOf=new Date(now).toISOString();
  assert.deepEqual(await client.read(),{...first,asOf});
});

test('Expired names stay cleared when both sources fail, then a later count can restore availability',async t=>{
  let now=Date.now(),reachable=false;
  const body={asOf:new Date(now-44999).toISOString(),couriers:[person]};
  t.mock.method(Date,'now',()=>now);
  t.mock.method(globalThis,'fetch',async url=>{
    if(url===privateURL)return Response.json(body);
    if(!reachable)throw Error('offline');
    return Response.json(2);
  });
  const client=new CourierFeed(env);
  assert.equal((await client.read()).couriers.length,1);
  now+=2;
  assert.equal(await client.read(),null);
  reachable=true;
  now+=3000;
  assert.deepEqual(await client.read(),{asOf:new Date(now).toISOString(),available:2,rosterUnavailable:true});
});

test('Stale, partial and untrusted rosters fall back to the public number without credentials',async t=>{
  const base=feed();
  const cases=[{cursor:2},{complete:false},{asOf:new Date(Date.now()-90000).toISOString()},
    {asOf:new Date(Date.now()+90000).toISOString()},{asOf:null},
    {couriers:[person,person]},{couriers:[{...person,name:'bad@example.invalid'}]},
    {couriers:[{...person,available:'true'}]},{couriers:[{...person,online:undefined}]},
    {couriers:[{...person,name:'<img>'}]},null];
  let i=0;
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    if(url===privateURL){
      const bad=cases[i++];
      return bad?Response.json({...base,...bad}):new Response('denied',{status:403});
    }
    assert.equal(url,count);
    assert.equal(options.headers.Authorization,undefined);
    return Response.json(4);
  });
  for(const _ of cases){
    const result=await new CourierFeed(env).read();
    assert.equal(result.available,4);
    assert.equal(result.rosterUnavailable,true);
    assert.equal(result.couriers,undefined);
  }
  assert.equal(i,cases.length);
});

test('Invalid endpoint configuration can only request the fixed checkout URL',async t=>{
  const calls=[];
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    calls.push([url,options.headers.Authorization]);
    return Response.json(1);
  });
  for(const path of ['https://other.invalid/api/admin/roster','/api/users/check-in','/api/admin/../users','/api/admin/test?x=1']){
    const result=await new CourierFeed({...env,GREENGO_COURIERS_PATH:path}).read();
    assert.equal(result.available,1);
  }
  assert.deepEqual(calls,Array(4).fill([count,undefined]));
});
