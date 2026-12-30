// Run node cloud/prepare.mjs before this test. All outbound requests are simulated.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {setTimeout as wait} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';
import {reportWindow} from '../report.mjs';
const {Miniflare,convertV4MiniflareOptions=options=>options}=createRequire(import.meta.url)(process.env.MINIFLARE_PATH||'miniflare');
const path=name=>fileURLToPath(new URL('../'+name,import.meta.url));
const origin='https://dashboard.example.invalid',team='local-test.cloudflareaccess.com';
const aud='a'.repeat(64),kid='c'.repeat(64);
const alg={name:'RSASSA-PKCS1-v1_5',hash:'SHA-256',modulusLength:2048,publicExponent:Uint8Array.of(1,0,1)};
const {privateKey,publicKey}=await crypto.subtle.generateKey(alg,true,['sign','verify']);
const jwk={...await crypto.subtle.exportKey('jwk',publicKey),kid,use:'sig'};
const b64=obj=>Buffer.from(JSON.stringify(obj)).toString('base64url');
const iat=Math.floor(Date.now()/1000)-10;
const ownerEmail='owner@example.invalid',partnerEmail='reader@example.invalid';
async function sign(email,sub){
  const claims={email,iss:'https://'+team,aud:[aud],type:'app',sub,nbf:iat,iat,exp:iat+3600};
  const data=b64({alg:'RS256',kid,typ:'JWT'})+'.'+b64(claims);
  return data+'.'+Buffer.from(await crypto.subtle.sign(alg,privateKey,Buffer.from(data))).toString('base64url');
}
// Every address in PARTNER_EMAILS is an administrator; other signed addresses are refused.
const admin=await sign(ownerEmail,'owner'), partner=await sign(partnerEmail,'partner');
const unlisted=await sign('other@example.invalid','unlisted');

const {end:d,boundary,partialDay}=reportWindow();
const refreshed=new Date().toISOString();
let until;
const days={d,currency:'ron',n:1,gross:1700,fees:126,refunds:0,ref_n:0,missing:0,identified_n:1,
  disputed_n:0,failed:1,other_n:0,s1:1,s2:0,s3:0,s4:0,hours:'13:1:1700'};
const contacts={d,currency:'ron',prev_d:null,second_d:null,contacts:1,payments:1};
const calls=[];
// Retired secrets stay bound to prove that the Worker ignores them.
const legacyPath='/api/admin/courier-presence',legacyToken='example-readonly-gg';
const roster={asOf:new Date().toISOString(),couriers:[
  {id:1,name:'Nina',online:false,available:true,email:'nina@example.invalid',phone:'+40000000000'},
  {id:2,name:'Teodor  Ionescu',online:true,available:false}
]};
let rosterRequests=0,countRequests=0;
const adminEmail='dashboard-service@example.invalid',adminPassword='synthetic "admin" pässword';
const sessionExpiry=Math.floor(Date.now()/1000)+3600;
const deliveryToken=b64({alg:'HS256'})+'.'+b64({sub:'99',exp:sessionExpiry})+'.synthetic-signature';
let deliveryRequests=0,logins=0;
async function outboundService(req){
  assert.ok(!req.url.includes(legacyPath)&&!(req.headers.get('Authorization')||'').includes(legacyToken));
  if(req.url==='https://'+team+'/cdn-cgi/access/certs')return Response.json({keys:[jwk]});
  if(req.url==='https://app.green-go.ro/api/users/login'){
    logins++;
    assert.equal(req.method,'POST');
    assert.equal(req.headers.get('Content-Type'),'application/json');
    assert.equal(req.headers.get('Authorization'),null);
    assert.equal(req.headers.get('Cookie'),null);
    assert.equal(req.headers.get('Cf-Access-Jwt-Assertion'),null);
    const {email,password}=await req.json();
    if(email!==adminEmail||password!==adminPassword)return Response.json({message:'Invalid credentials'},{status:401});
    return Response.json({action:'authenticated',token:'',userToken:{token:deliveryToken,expires:sessionExpiry}});
  }
  if(req.url==='https://app.green-go.ro/api/deliveries/search'){
    deliveryRequests++;
    assert.equal(req.method,'POST');
    assert.equal(req.headers.get('Authorization'),'Bearer '+deliveryToken);
    assert.equal(req.headers.get('Cookie'),null);
    assert.equal(req.headers.get('Cf-Access-Jwt-Assertion'),null);
    assert.deepEqual(await req.json(),{queryFilter:{AllDeliveries:{}},merchants:[],
      statuses:['IN_PROGRESS','ACCEPTED','READY_TO_PICK','PICKED_UP']});
    return Response.json({deliveries:[{orderId:310,status:'READY_TO_PICK',merchantId:8,
      pickupAddress:'Strada Dialogului 90',courierName:'Teodor Test',chargedTotalCents:6500,
      email:'no-transfer@example.invalid',customerName:'Private',creationTime:'2026-12-01T10:00:00Z'}]});
  }
  if(req.url==='https://app.green-go.ro/api/users/available-couriers'){
    countRequests++;
    assert.equal(req.method,'GET');
    assert.equal(req.headers.get('Authorization'),null);
    return Response.json(3);
  }
  if(req.url==='https://app.green-go.ro/api/admin/couriers'){
    rosterRequests++;
    assert.equal(req.method,'GET');
    assert.equal(req.headers.get('Authorization'),'Bearer '+deliveryToken);
    assert.equal(req.headers.get('Cf-Access-Jwt-Assertion'),null);
    assert.equal(req.headers.get('Cookie'),null);
    return Response.json(roster);
  }
  const url=new URL(req.url);
  assert.equal(url.origin,'https://api.stripe.com');
  assert.equal(req.headers.get('Authorization'),'Bearer rk_live_fake');
  const run={object:'v2.data.query_run',livemode:true,refreshed_at:refreshed};
  if(req.method==='POST'){
    const {query:{sql}}=await req.json();
    const cutoff=sql.match(/created < TIMESTAMP '([^']+)'/)[1];
    until??=cutoff;
    assert.equal(cutoff,until);
    const cutoffTime=Date.parse(cutoff.replace(' ','T')+'Z');
    assert.ok(cutoffTime>=Date.parse(boundary) && Math.abs(cutoffTime-Date.now())<60000);
    const id=sql.includes('prev_d')?'qrun_contacts':'qrun_days';
    calls.push('start '+id);
    return Response.json({...run,status:'running',id});
  }
  const id=url.pathname.split('/').pop();
  calls.push('poll '+id);
  const row=id==='qrun_days'?days:contacts;
  return Response.json({...run,id,status:'succeeded',result:{row_count:'1',inline:{rows:[{data:row}]}}});
}

// Miniflare uses the loopback host header for dispatchFetch. Restore the simulated domain.
const contents=`
  import app from './worker.mjs';
  export {GreenGoStore} from './worker.mjs';
  export default {...app,fetch(req,env,ctx){
    const copy=new Request(req);
    copy.headers.set('Host',new URL(req.url).host);
    return app.fetch(copy,env,ctx);
  }};
`;
const alertPath='/assets/comanda-noua.wav';
let alertReads=0;
const start=password=>new Miniflare(convertV4MiniflareOptions({
  compatibilityDate:'2026-06-16',outboundService,
  serviceBindings:{ASSETS:async req=>{
    alertReads++;
    assert.equal(req.url,origin+alertPath);
    assert.equal(req.headers.get('Cf-Access-Jwt-Assertion'),null);
    return new Response(readFileSync(path('cloud/public'+alertPath)),{headers:{'Content-Type':'audio/wav'}});
  }},
  bindings:{ACCESS_TEAM_DOMAIN:team,ACCESS_AUD:aud,STRIPE_READ_KEY:'rk_live_fake',PARTNER_EMAILS:ownerEmail+', '+partnerEmail,
    GREENGO_COURIERS_PATH:legacyPath,GREENGO_COURIERS_TOKEN:legacyToken,
    GREENGO_ADMIN_EMAIL:adminEmail,GREENGO_ADMIN_PASSWORD:password},
  durableObjects:{REPORTS:{className:'GreenGoStore',useSQLite:true}},
  modules:[{type:'ESModule',path:path('cloud/test-entry.mjs'),contents},
    ...['worker','access','jobs','stripe','render','webhook','live','direct','reconcile','restaurants','orders','customers','couriers','deliveries','backend-auth'].map(s=>({type:'ESModule',path:path('cloud/'+s+'.mjs')})),
    ...['report.mjs','cloud/forecast.mjs','src/forecast.mjs','src/greenfield.mjs'].map(s=>({type:'ESModule',path:path(s)})),
    ...['sql/plati.sql','sql/clienti.sql','sql/restaurante.sql','cloud/generated/page.txt'].map(s=>({type:'Text',path:path(s)}))]
}));
const request=(target,name,method,jwt)=>target.dispatchFetch(origin+name,{method,headers:{
  'Cf-Access-Jwt-Assertion':jwt,'X-Green-Go':'1',Origin:origin
}});
// A cold start with a rejected admin login: the delivery panel is unavailable, never empty.
{
  const rejected=start('wrong password');
  try{
    for(const role of [admin,partner]){
      const response=await request(rejected,'/api/deliveries','GET',role);
      assert.equal(response.status,503);
      assert.ok(!(await response.text()).includes('deliveries'));
    }
    assert.ok((await (await request(rejected,'/','GET',admin)).text()).includes('data-deliveries="true"'));
    // The courier panel falls back to the public checkout number during the back-off.
    const couriers=await request(rejected,'/api/couriers','GET',admin);
    assert.equal(couriers.status,200);
    const fallback=await couriers.json();
    assert.deepEqual(Object.keys(fallback).sort(),['asOf','available','rosterUnavailable']);
    assert.equal(fallback.available,3);
    assert.equal(fallback.rosterUnavailable,true);
    assert.equal(logins,1,'A failed login backs off instead of retrying on every read');
    assert.equal(deliveryRequests+rosterRequests,0);
    assert.equal(countRequests,1);
  }finally{await rejected.dispose()}
  logins=countRequests=0;
}
const server=start(adminPassword);
const send=(name,method='GET',jwt=admin)=>request(server,name,method,jwt);
const snapshotOf=html=>JSON.parse(html.match(/const SNAPSHOT = (.+);/)[1]);
try{
  assert.equal((await server.dispatchFetch(origin+'/')).status,403);
  assert.equal((await server.dispatchFetch(origin+alertPath)).status,403);
  assert.equal((await send(alertPath,'GET',unlisted)).status,403);
  assert.equal(alertReads,0,'Denied requests must not fetch the ringtone');
  const ringtone=readFileSync(path('assets/comanda-noua.wav'));
  // Pin the chosen classic telephone ring followed by the Romanian voice.
  assert.equal(createHash('sha256').update(ringtone).digest('hex'),
    '4a337248cf551e219537c1e8eb2c8e60710daa43d485977836db4223e52433f4');
  for(const jwt of [admin,partner]){
    const sound=await server.dispatchFetch(origin+alertPath,{headers:{'Cf-Access-Jwt-Assertion':jwt}});
    assert.equal(sound.status,200);
    assert.equal(sound.headers.get('Content-Type'),'audio/wav');
    assert.match(sound.headers.get('Cache-Control'),/private, no-store/);
    assert.equal(sound.headers.get('CDN-Cache-Control'),'no-store');
    assert.equal(sound.headers.get('Cross-Origin-Resource-Policy'),'same-origin');
    assert.deepEqual(Buffer.from(await sound.arrayBuffer()),ringtone);
  }
  for(const [name,method] of [['/','GET'],['/api/status','GET'],['/api/refresh','POST'],['/api/snapshot','GET'],['/api/orders','GET'],['/api/couriers','GET']]){
    assert.equal((await send(name,method,unlisted)).status,403);
  }
  const rosterRoute='/api/couriers';
  assert.equal((await send(rosterRoute+'?id=1')).status,404);
  assert.equal((await send(rosterRoute,'POST',partner)).status,404);
  for(const headers of [{},{'X-Green-Go':'0'},{'X-Green-Go':'1',Origin:'https://other.invalid'},
    {'X-Green-Go':'1','Sec-Fetch-Site':'cross-site'}]){
    const res=await server.dispatchFetch(origin+rosterRoute,{headers:{'Cf-Access-Jwt-Assertion':partner,...headers}});
    assert.equal(res.status,403);
  }
  assert.equal(rosterRequests+logins,0,'Denied requests must not log in or fetch the roster');
  for(const jwt of [admin,partner]){
    const response=await send(rosterRoute,'GET',jwt);
    assert.equal(response.status,200);
    assert.match(response.headers.get('Cache-Control'),/private, no-store/);
    assert.match(response.headers.get('CDN-Cache-Control'),/no-store/);
    assert.equal(response.headers.get('Access-Control-Allow-Origin'),null);
    const data=await response.json();
    assert.equal(data.asOf,roster.asOf);
    assert.deepEqual(data.couriers,[{name:'Nina',available:true},{name:'Teodor I.',available:false}]);
    for(const value of [legacyToken,deliveryToken,adminEmail,adminPassword,'Ionescu','online',roster.couriers[0].email,roster.couriers[0].phone]){
      assert.ok(!JSON.stringify(data).includes(value));
    }
  }
  assert.ok(rosterRequests>0);
  assert.equal(countRequests,0,'A valid roster does not need the public number');
  assert.equal(logins,1,'The roster read opens the shared admin session');
  assert.equal((await send('/api/deliveries','GET',unlisted)).status,403);
  assert.equal((await send('/api/deliveries?name=test')).status,404);
  assert.equal((await send('/api/deliveries','POST')).status,404);
  for(const headers of [{},{'X-Green-Go':'1',Origin:'https://other.invalid'},
    {'X-Green-Go':'1','Sec-Fetch-Site':'cross-site'}]){
    const res=await server.dispatchFetch(origin+'/api/deliveries',{headers:{'Cf-Access-Jwt-Assertion':admin,...headers}});
    assert.equal(res.status,403);
  }
  assert.equal(deliveryRequests,0,'Denied requests must not search');
  assert.equal(logins,1,'Denied requests must not log in again');
  for(const role of [admin,partner]){
    const response=await send('/api/deliveries','GET',role);
    assert.equal(response.status,200);
    assert.match(response.headers.get('Cache-Control'),/private, no-store/);
    const data=await response.json();
    assert.equal(data.interval,undefined);
    assert.deepEqual(data.deliveries,[{orderId:310,status:'READY_TO_PICK',restaurant:'Restaurant #8',
      courier:'Teodor T.',amount:6500,created:'2026-12-01T10:00:00.000Z',deadline:null,pickedUp:null}]);
    const page=await (await send('/','GET',role)).text();
    assert.ok(page.includes('data-deliveries="true"'));
    assert.ok(![deliveryToken,adminPassword,adminEmail,'Teodor T.'].some(value=>page.includes(value)));
    assert.ok(![deliveryToken,adminPassword,adminEmail].some(value=>JSON.stringify(data).includes(value)));
  }
  assert.equal(deliveryRequests,1);
  assert.equal(logins,1,'Couriers and deliveries share one admin login after a cold start');
  assert.equal((await send('/api/snapshot','GET',unlisted)).status,403);
  assert.equal((await send('/api/snapshot','GET',partner)).status,404);
  assert.equal((await send('/api/snapshot')).status,404);
  assert.deepEqual((await (await send('/api/status')).json()).history,[]);
  assert.equal((await send('/api/refresh','POST',unlisted)).status,403);
  const initialStatus=await send('/api/status','GET',partner);
  assert.equal(initialStatus.status,200);
  assert.deepEqual(await initialStatus.json(),{running:false,failure:null,end:null,syncedAt:null,history:[]});
  assert.deepEqual(calls,[],'No Stripe request should run for an unauthorized refresh');
  const first=await send('/');
  assert.equal(first.status,200);
  const initialPage=await first.text();
  assert.equal(snapshotOf(initialPage),null);
  assert.match(initialPage,/<button[^>]*id="refresh"/);
  const started=await send('/api/refresh','POST');
  assert.equal(started.status,202);
  assert.deepEqual(await started.json(),{running:true});
  let state;
  for(let i=0;i<60;i++){
    await wait(250);
    state=await (await send('/api/status')).json();
    if(!state.running)break;
  }
  assert.equal(state.failure,null,JSON.stringify({state,calls}));
  assert.equal(state.running,false,JSON.stringify({state,calls}));
  assert.equal(state.end,d);
  const {history}=state;
  assert.equal(history.length,1);
  assert.ok(Date.parse(history[0].started)<=Date.parse(state.syncedAt));
  assert.deepEqual(history[0],{started:history[0].started,ended:state.syncedAt,trigger:'manual',failure:null,refreshed});
  assert.deepEqual(calls.sort(),['poll qrun_contacts','poll qrun_days','start qrun_contacts','start qrun_days']);
  const page=await (await send('/')).text();
  const snapshot=snapshotOf(page);
  assert.deepEqual(snapshot,{days:[days],contacts:[contacts],end:d,partialDay,syncedAt:state.syncedAt,refreshed});
  const download=await send('/api/snapshot');
  assert.equal(download.status,200);
  assert.match(download.headers.get('Content-Type'),/^application\/json/);
  assert.match(download.headers.get('Content-Disposition'),/^attachment; filename="Green-Go-\d{4}-\d{2}-\d{2}\.json"$/);
  assert.match(download.headers.get('Cache-Control'),/private, no-store/);
  assert.equal(download.headers.get('X-Content-Type-Options'),'nosniff');
  assert.deepEqual(await download.json(),snapshot);
  assert.equal((await send('/api/snapshot','GET',unlisted)).status,403);
  assert.deepEqual(await (await send('/api/snapshot','GET',partner)).json(),snapshot);
  assert.equal((await send('/api/snapshot?anything=1')).status,404);
  assert.match(page,/<button[^>]*id="refresh"/);
  const partnerStatus=await send('/api/status','GET',partner);
  assert.equal(partnerStatus.status,200);
  assert.deepEqual(await partnerStatus.json(),state);
  const report=await send('/','GET',partner);
  assert.equal(report.status,200);
  const partnerPage=await report.text();
  assert.deepEqual(snapshotOf(partnerPage),snapshot);
  assert.match(partnerPage,/<button[^>]*id="export"[^>]*>.*Exportă CSV/);
  assert.match(partnerPage,/\$\('#export'\)\.onclick=csv/);
  assert.match(partnerPage,/<button[^>]*id="refresh"/);
  for(const sensitive of [partnerEmail,ownerEmail,legacyToken,deliveryToken,adminPassword,adminEmail,roster.couriers[0].email,roster.couriers[0].phone]){
    assert.ok(![page,partnerPage,JSON.stringify(state)].some(body=>body.includes(sensitive)));
  }
  assert.equal((await send('/','GET',unlisted)).status,403);
  assert.equal((await send('/api/refresh','POST',unlisted)).status,403);
  assert.equal((await send('/api/refresh','POST',partner)).status,429);
  assert.equal((await send('/api/refresh','POST')).status,429);
  assert.equal(calls.length,4);
  assert.equal(logins,1,'The admin session is reused for the lifetime of the Durable Object');
  assert.equal((await server.dispatchFetch(origin+'/')).status,403);
  console.log('OK · workerd Access, admin backend login, private courier roster, refresh and report for every listed admin, refused unlisted addresses, SQLite alarms and rate limit');
}finally{await server.dispose()}
