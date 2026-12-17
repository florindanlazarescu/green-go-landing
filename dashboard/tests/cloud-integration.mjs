// Run node cloud/prepare.mjs before this test. All outbound requests are simulated.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {setTimeout as wait} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';
import {reportWindow} from '../report.mjs';
const {Miniflare}=createRequire(import.meta.url)(process.env.MINIFLARE_PATH||'miniflare');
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
const admin=await sign(ownerEmail,'owner'), partner=await sign(partnerEmail,'partner');
const unlisted=await sign('other@example.invalid','unlisted');

const {end:d,boundary,partialDay}=reportWindow();
const refreshed=new Date().toISOString();
let until;
const days={d,currency:'ron',n:1,gross:1700,fees:126,refunds:0,ref_n:0,missing:0,identified_n:1,
  disputed_n:0,failed:1,other_n:0,s1:1,s2:0,s3:0,s4:0,hours:'13:1:1700'};
const contacts={d,currency:'ron',prev_d:null,second_d:null,contacts:1,payments:1};
const calls=[];
async function outboundService(req){
  if(req.url==='https://'+team+'/cdn-cgi/access/certs')return Response.json({keys:[jwk]});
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
const server=new Miniflare({
  compatibilityDate:'2026-06-16',outboundService,
  bindings:{OWNER_EMAIL:'owner@example.invalid',DASHBOARD_ORIGIN:'https://dashboard.example.invalid',ACCESS_TEAM_DOMAIN:team,ACCESS_AUD:aud,STRIPE_READ_KEY:'rk_live_fake',PARTNER_EMAILS:partnerEmail},
  durableObjects:{REPORTS:{className:'GreenGoStore',useSQLite:true}},
  modules:[{type:'ESModule',path:path('cloud/test-entry.mjs'),contents},
    ...['worker','access','jobs','stripe','render'].map(s=>({type:'ESModule',path:path('cloud/'+s+'.mjs')})),
    {type:'ESModule',path:path('report.mjs')},
    ...['sql/plati.sql','sql/clienti.sql','cloud/generated/page.txt'].map(s=>({type:'Text',path:path(s)}))]
});
const send=(name,method='GET',jwt=admin)=>server.dispatchFetch(origin+name,{method,headers:{
  'Cf-Access-Jwt-Assertion':jwt,'X-Green-Go':'1',Origin:origin
}});
const snapshotOf=html=>JSON.parse(html.match(/const SNAPSHOT = (.+);/)[1]);
try{
  assert.equal((await server.dispatchFetch(origin+'/')).status,403);
  for(const [name,method] of [['/','GET'],['/api/status','GET'],['/api/refresh','POST'],['/api/snapshot','GET']]){
    assert.equal((await send(name,method,unlisted)).status,403);
  }
  assert.equal((await send('/api/snapshot','GET',partner)).status,403);
  assert.equal((await send('/api/snapshot')).status,404);
  assert.deepEqual((await (await send('/api/status')).json()).history,[]);
  assert.equal((await send('/api/refresh','POST',partner)).status,403);
  const initialStatus=await send('/api/status','GET',partner);
  assert.equal(initialStatus.status,200);
  assert.deepEqual(await initialStatus.json(),{running:false,failure:null,end:null,syncedAt:null});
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
  const {history,...publicStatus}=state;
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
  assert.equal((await send('/api/snapshot','GET',partner)).status,403);
  assert.equal((await send('/api/snapshot?anything=1')).status,404);
  assert.match(page,/<button[^>]*id="refresh"/);
  const partnerStatus=await send('/api/status','GET',partner);
  assert.equal(partnerStatus.status,200);
  assert.deepEqual(await partnerStatus.json(),publicStatus);
  const report=await send('/','GET',partner);
  assert.equal(report.status,200);
  const partnerPage=await report.text();
  assert.deepEqual(snapshotOf(partnerPage),snapshot);
  assert.match(partnerPage,/<button[^>]*id="export"[^>]*>.*Exportă CSV/);
  assert.match(partnerPage,/\$\('#export'\)\.onclick=csv/);
  assert.doesNotMatch(partnerPage,/id="refresh"|Apasă „Actualizează”|butonul Actualizează/);
  for(const sensitive of [partnerEmail,ownerEmail]){
    assert.ok(![page,partnerPage,JSON.stringify(state)].some(body=>body.includes(sensitive)));
  }
  assert.equal((await send('/','GET',unlisted)).status,403);
  assert.equal((await send('/api/refresh','POST',partner)).status,403);
  assert.equal((await send('/api/refresh','POST')).status,429);
  assert.equal(calls.length,4);
  assert.equal((await server.dispatchFetch(origin+'/')).status,403);
  console.log('OK · workerd Access, owner refresh, partner report and CSV, SQLite alarms and rate limit');
}finally{await server.dispose()}
