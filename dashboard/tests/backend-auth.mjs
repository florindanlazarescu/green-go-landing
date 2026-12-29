import {test} from 'node:test';
import assert from 'node:assert/strict';
import {adminEnabled,createBackendAuth} from '../cloud/backend-auth.mjs';

const loginUrl='https://app.green-go.ro/api/users/login';
const feedUrl='https://app.green-go.ro/api/deliveries/search';
const env={GREENGO_ADMIN_EMAIL:'ops@example.invalid',GREENGO_ADMIN_PASSWORD:'p@ss"wörd\\{x}'};
const start=Date.UTC(2026,11,1,10);
const b64=value=>Buffer.from(JSON.stringify(value)).toString('base64url');
const jwt=(exp,tag='s')=>b64({alg:'HS256'})+'.'+b64({sub:'1',exp})+'.'+tag;
const seconds=ms=>Math.floor(ms/1000);
// Same shape as the backend LoginResponse: the JWT is only in userToken.token.
const granted=(token,expires)=>Response.json({action:'authenticated',email:'admin@example.invalid',token:'',userToken:{id:1,email:'admin@example.invalid',token,expires,merchantId:null,available:false}});

// Simulated backend: logins are served from a queue, feed calls by a handler.
function backend(logins,feed=()=>new Response('ok')){
  const state={now:start,logins:0,feeds:[]};
  const fetch=async(url,init)=>{
    if(url===loginUrl){
      state.logins++;
      state.lastLogin=init;
      const next=logins.shift();
      if(!next)throw Error('unexpected login');
      return typeof next==='function'?next(state):next;
    }
    assert.equal(url,feedUrl);
    state.feeds.push(init);
    return feed(init.headers.Authorization,state);
  };
  state.auth=createBackendAuth(env,{fetch,now:()=>state.now});
  return state;
}
const fresh=(tag='s')=>state=>granted(jwt(seconds(state.now)+3600,tag),seconds(state.now)+3600);

test('Admin credentials must both be non-empty strings',()=>{
  for(const config of [undefined,null,{},{GREENGO_ADMIN_EMAIL:'a@b'},{GREENGO_ADMIN_PASSWORD:'x'},
    {GREENGO_ADMIN_EMAIL:' ',GREENGO_ADMIN_PASSWORD:'x'},{GREENGO_ADMIN_EMAIL:'a@b',GREENGO_ADMIN_PASSWORD:'\t'},
    {GREENGO_ADMIN_EMAIL:1,GREENGO_ADMIN_PASSWORD:'x'},{GREENGO_ADMIN_EMAIL:'a@b',GREENGO_ADMIN_PASSWORD:true},
    {GREENGO_DELIVERIES_TOKEN:'legacy',GREENGO_COURIERS_TOKEN:'legacy'}])
    assert.equal(adminEnabled(config),false);
  assert.equal(adminEnabled(env),true);
});

test('Without credentials no request is ever made',async()=>{
  let calls=0;
  const auth=createBackendAuth({GREENGO_DELIVERIES_TOKEN:'legacy'},{fetch:async()=>{calls++}});
  assert.equal(await auth.authorizedFetch(feedUrl,{}),null);
  assert.equal(calls,0);
});

test('Login sends exact JSON credentials; the feed request carries the bearer and keeps its options',async()=>{
  const state=backend([fresh('one')],(authorization)=>Response.json({authorization}));
  const init={method:'POST',body:'{"q":1}',headers:{Accept:'application/json','Content-Type':'application/json'}};
  const res=await state.auth.authorizedFetch(feedUrl,init);
  assert.equal(res.status,200);
  const login=state.lastLogin;
  assert.equal(login.method,'POST');
  assert.equal(login.redirect,'manual');
  assert.equal(login.cache,'no-store');
  assert.ok(login.signal instanceof AbortSignal);
  assert.equal(login.headers['Content-Type'],'application/json');
  assert.equal(login.headers.Accept,'application/json');
  assert.equal(login.headers.Authorization,undefined);
  assert.deepEqual(JSON.parse(login.body),{email:env.GREENGO_ADMIN_EMAIL,password:env.GREENGO_ADMIN_PASSWORD});
  const [sent]=state.feeds;
  assert.equal(sent.method,'POST');
  assert.equal(sent.body,init.body);
  assert.equal(sent.headers.Accept,'application/json');
  assert.equal(sent.headers.Authorization,'Bearer '+jwt(seconds(start)+3600,'one'));
  assert.equal(init.headers.Authorization,undefined,'Caller options must not be mutated');
});

test('Invalid login responses yield null, never reach the feed, and back off for 60 s',async t=>{
  const warnings=t.mock.method(console,'warn',()=>{});
  const ok=jwt(seconds(start)+3600);
  const cases=[
    Response.json({action:'otp_required',email:'admin@example.invalid',maskedPhone:'07** *** 123',userId:1,token:ok}),
    Response.json({action:'authenticated',userToken:{expires:seconds(start)+3600}}),
    ...['abc','a.b','a.b.c d','a.b.c.d','a.b+.c'].map(token=>granted(token,seconds(start)+3600)),
    granted(b64({})+'.'+b64({sub:1})+'.s',undefined),
    Response.json({action:'authenticated',userToken:{token:b64({})+'.'+b64({sub:1})+'.s',expires:'soon'}}),
    Response.json({action:'authenticated',token:ok,userToken:{expires:seconds(start)+3600}}),
    granted(jwt(seconds(start)+240),seconds(start)+240),
    granted(jwt(seconds(start)+3600),seconds(start)-1),
    Response.json({action:'authenticated',userToken:{token:ok,expires:seconds(start)+3600}},{status:401}),
    Response.json({action:'authenticated',userToken:{token:ok,expires:seconds(start)+3600}},{status:403}),
    new Response(JSON.stringify({action:'authenticated',userToken:{token:ok,expires:seconds(start)+3600}}),{headers:{'Content-Type':'text/html'}}),
    new Response('{',{headers:{'Content-Type':'application/json'}}),
    new Response(null,{status:302,headers:{Location:'https://example.invalid/'}}),
    ()=>{throw Error('network down')}
  ];
  for(const response of cases){
    const state=backend([response,fresh()]);
    assert.equal(await state.auth.authorizedFetch(feedUrl,{}),null);
    assert.equal(state.feeds.length,0);
    state.now+=59999;
    assert.equal(await state.auth.authorizedFetch(feedUrl,{}),null);
    assert.equal(state.logins,1,'No login during back-off');
    state.now+=1;
    assert.equal((await state.auth.authorizedFetch(feedUrl,{})).status,200);
    assert.equal(state.logins,2);
  }
  // One reason per failed login, without the credentials or any token.
  const logged=warnings.mock.calls.map(call=>call.arguments.join(' '));
  assert.equal(logged.length,cases.length);
  assert.ok(logged.every(line=>line.startsWith('GreenGO admin login failed: ')));
  assert.ok(logged.includes('GreenGO admin login failed: HTTP 401'));
  assert.ok(logged.includes('GreenGO admin login failed: unexpected response, action "otp_required"'));
  assert.ok(!logged.some(line=>[env.GREENGO_ADMIN_PASSWORD,env.GREENGO_ADMIN_EMAIL,ok].some(secret=>line.includes(secret))));
});

test('Earliest expiry wins; the session is refreshed 5 minutes before it',async()=>{
  const payloadFirst=granted(jwt(seconds(start)+1800,'a'),seconds(start)+3600);
  const declaredFirst=state=>granted(jwt(seconds(state.now)+7200,'b'),seconds(state.now)+1200);
  const state=backend([payloadFirst,declaredFirst,fresh('c')],authorization=>Response.json({authorization}));
  const bearer=async()=>(await (await state.auth.authorizedFetch(feedUrl,{})).json()).authorization;
  assert.match(await bearer(),/\.a$/);
  state.now=start+25*60000-1;
  assert.match(await bearer(),/\.a$/);
  assert.equal(state.logins,1);
  state.now=start+25*60000;
  assert.match(await bearer(),/\.b$/);
  assert.equal(state.logins,2);
  const second=state.now;
  state.now=second+15*60000-1;
  assert.match(await bearer(),/\.b$/);
  state.now=second+15*60000;
  assert.match(await bearer(),/\.c$/);
  assert.equal(state.logins,3);
});

test('Concurrent callers share a single login',async()=>{
  let release;
  const gate=new Promise(resolve=>{release=resolve});
  const state=backend([async s=>{await gate;return fresh()(s)}]);
  const reads=Array.from({length:5},()=>state.auth.authorizedFetch(feedUrl,{}));
  release();
  const results=await Promise.all(reads);
  assert.ok(results.every(res=>res.status===200));
  assert.equal(state.logins,1);
  assert.equal(state.feeds.length,5);
});

test('A stale-token 401 triggers one re-login and one retry',async()=>{
  const state=backend([fresh('old'),fresh('new')],
    authorization=>new Response(null,{status:authorization.endsWith('.old')&&state.revoked?401:200}));
  assert.equal((await state.auth.authorizedFetch(feedUrl,{})).status,200);
  state.revoked=true;
  state.now+=60000;
  const res=await state.auth.authorizedFetch(feedUrl,{});
  assert.equal(res.status,200);
  assert.equal(state.logins,2);
  assert.deepEqual(state.feeds.map(f=>f.headers.Authorization.split('.').pop()),['old','old','new']);
});

test('A stale-token 401 followed by another 401 gives null and backs off',async()=>{
  const state=backend([fresh('old'),fresh('new'),fresh('later')],
    ()=>new Response(null,{status:state.revoked?401:200}));
  assert.equal((await state.auth.authorizedFetch(feedUrl,{})).status,200);
  state.revoked=true;
  assert.equal(await state.auth.authorizedFetch(feedUrl,{}),null);
  assert.equal(state.logins,2);
  assert.equal(state.feeds.length,3);
  state.now+=59999;
  assert.equal(await state.auth.authorizedFetch(feedUrl,{}),null);
  assert.equal(state.logins,2);
  assert.equal(state.feeds.length,3);
});

test('A fresh-token 401 gives null and a 60 s back-off without a second login',async()=>{
  const state=backend([fresh('a'),fresh('b')],()=>new Response(null,{status:state.denied?401:200}));
  state.denied=true;
  assert.equal(await state.auth.authorizedFetch(feedUrl,{}),null);
  assert.equal(state.logins,1);
  assert.equal(state.feeds.length,1);
  state.now+=59999;
  assert.equal(await state.auth.authorizedFetch(feedUrl,{}),null);
  assert.equal(state.logins,1);
  assert.equal(state.feeds.length,1);
  state.now+=1;
  state.denied=false;
  assert.equal((await state.auth.authorizedFetch(feedUrl,{})).status,200);
  assert.equal(state.logins,2);
});

test('403 and other statuses pass through without a new login',async()=>{
  const statuses=[403,404,500,200];
  const state=backend([fresh()],()=>new Response(null,{status:statuses.shift()}));
  for(const status of [403,404,500,200])
    assert.equal((await state.auth.authorizedFetch(feedUrl,{})).status,status);
  assert.equal(state.logins,1);
});

test('No secret appears in logs, results or propagated errors',async t=>{
  const logged=[];
  for(const method of ['log','info','warn','error','debug'])
    t.mock.method(console,method,(...args)=>logged.push(args));
  const state=backend([()=>{throw Error('login failed for '+env.GREENGO_ADMIN_PASSWORD)},fresh('tok')],
    ()=>{throw TypeError('fetch failed')});
  assert.equal(await state.auth.authorizedFetch(feedUrl,{}),null);
  state.now+=60000;
  const error=await state.auth.authorizedFetch(feedUrl,{}).catch(e=>e);
  assert.ok(error instanceof TypeError);
  const token=jwt(seconds(state.now)+3600,'tok');
  assert.doesNotMatch(String(error)+error.stack,new RegExp([env.GREENGO_ADMIN_PASSWORD,token]
    .map(s=>s.replace(/[\\^$.*+?()[\]{}|]/g,'\\$&')).join('|')));
  assert.deepEqual(Object.keys(state.auth),['authorizedFetch']);
  assert.equal(JSON.stringify(state.auth),'{}');
  // A failed login logs only the error name; the message carrying the password is dropped.
  assert.deepEqual(logged,[['GreenGO admin login failed: Error']]);
});
