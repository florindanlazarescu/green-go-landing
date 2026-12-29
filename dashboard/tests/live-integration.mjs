// Run after node cloud/prepare.mjs. Only Miniflare handles requests.
import assert from 'node:assert/strict';
import {createHash,createHmac} from 'node:crypto';
import {createRequire} from 'node:module';
import {setTimeout as wait} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';
const {Miniflare,convertV4MiniflareOptions=options=>options}=createRequire(import.meta.url)(process.env.MINIFLARE_PATH||'miniflare');
const path=name=>fileURLToPath(new URL('../'+name,import.meta.url));
const dashboard='https://dashboard.example.invalid',events='https://stripe-events.example.invalid';
const team='test.cloudflareaccess.com',aud='a'.repeat(64),kid='c'.repeat(64);
const ownerEmail='owner@example.invalid',partnerEmail='partner@example.invalid';
const sqlKey='rk_live_fake_sql',directKey='rk_live_fake_direct',secret='whsec_integration_fake';
const alg={name:'RSASSA-PKCS1-v1_5',hash:'SHA-256',modulusLength:2048,publicExponent:Uint8Array.of(1,0,1)};
const {privateKey,publicKey}=await crypto.subtle.generateKey(alg,true,['sign','verify']);
const jwk={...await crypto.subtle.exportKey('jwk',publicKey),kid,use:'sig'};
const b64=obj=>Buffer.from(JSON.stringify(obj)).toString('base64url');
const iat=Math.floor(Date.now()/1000)-10;
async function sign(email,sub){
  const claims={email,iss:'https://'+team,aud:[aud],type:'app',sub,nbf:iat,iat,exp:iat+3600};
  const data=b64({alg:'RS256',kid,typ:'JWT'})+'.'+b64(claims);
  return data+'.'+Buffer.from(await crypto.subtle.sign(alg,privateKey,Buffer.from(data))).toString('base64url');
}
// Every address in PARTNER_EMAILS is an administrator; other signed addresses are refused.
const admin=await sign(ownerEmail,'owner'),partner=await sign(partnerEmail,'partner');
const unlisted=await sign('other@example.invalid','unlisted');
const charge={object:'charge',livemode:true,id:'ch_SyntheticPrivate',created:iat-86400,amount:1700,
  amount_refunded:0,status:'succeeded',captured:true,disputed:false,currency:'ron',
  transfer_data:{destination:'acct_RestTest',amount:null},transfer:'tr_TestPrivate',
  application_fee:'fee_SyntheticPrivate',application_fee_amount:300,metadata:{order_id:'order_SyntheticPrivate'},
  customer:{object:'customer',livemode:true,id:'cus_Private',name:'Ana Test Privată',email:'customer@example.invalid'},
  balance_transaction:{object:'balance_transaction',id:'txn_Private',amount:1700,currency:'ron',fee:126}};
const d=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Bucharest'}).format(charge.created*1000);
const restaurant={d,currency:'ron',brand:'Bistro de test',
  rid:createHash('sha256').update(charge.transfer_data.destination).digest('hex').slice(0,32),
  n:'1',orders:'1',unverified:'0',gross:'1700',refunds:'0',ref_n:'0',app:'300',app_back:'0',
  sent:'1700',recovered:'0',missing:'0'};
const snapshotOf=html=>JSON.parse(html.match(/const SNAPSHOT = (.+);/)[1]);
function signedEvent(id,type='charge.succeeded'){
  const body=JSON.stringify({object:'event',id,type,livemode:true,
    data:{object:{description:'Private payload',amount:99999999}}});
  const timestamp=Math.floor(Date.now()/1000);
  const mac=createHmac('sha256',secret).update(timestamp+'.'+body).digest('hex');
  return {method:'POST',body,headers:{'Content-Type':'application/json','Stripe-Signature':'t='+timestamp+',v1='+mac}};
}
const payment=signedEvent('evt_SyntheticPayment');
function noLeaks(body,orders=false){
  for(const value of [admin,partner,ownerEmail,partnerEmail,secret,sqlKey,directKey,charge.id,
      charge.transfer_data.destination,charge.transfer,charge.application_fee,
      ...(orders?[]:[charge.metadata.order_id,charge.customer.name,charge.customer.email]),
      charge.customer.id,charge.balance_transaction.id,'Private payload','evt_Synthetic']){
    assert.ok(!body.includes(value),'private fields in response');
  }
}

// Restore the Host header changed by Miniflare's local HTTP dispatch.
const contents=`
  import app from './worker.mjs';
  export {GreenGoStore} from './worker.mjs';
  export default {...app,fetch(req,env,ctx){
    const copy=new Request(req);
    copy.headers.set('Host',new URL(req.url).host);
    return app.fetch(copy,env,ctx);
  }};`;

async function run(live){
  const calls=[],queries=[];
  const query={object:'v2.data.query_run',livemode:true,id:'qrun_restaurants',refreshed_at:new Date().toISOString()};
  let refunded=0,denied=false,courierRequests=0;
  const server=new Miniflare(await convertV4MiniflareOptions({
    compatibilityDate:'2026-06-16',
    bindings:{EVENTS_ORIGIN:events,ACCESS_TEAM_DOMAIN:team,ACCESS_AUD:aud,PARTNER_EMAILS:ownerEmail+', '+partnerEmail,
      STRIPE_READ_KEY:sqlKey,STRIPE_DIRECT_KEY:directKey,...(live?{STRIPE_WEBHOOK_SECRET:secret}:{})},
    durableObjects:{REPORTS:{className:'GreenGoStore',useSQLite:true}},
    modules:[{type:'ESModule',path:path('cloud/test-live-entry.mjs'),contents},
      ...['worker','access','jobs','stripe','render','webhook','live','direct','reconcile','restaurants','orders','customers','couriers','deliveries','backend-auth'].map(s=>({type:'ESModule',path:path('cloud/'+s+'.mjs')})),
      ...['report.mjs','cloud/forecast.mjs','src/forecast.mjs','src/greenfield.mjs'].map(s=>({type:'ESModule',path:path(s)})),
      ...['sql/plati.sql','sql/clienti.sql','sql/restaurante.sql','cloud/generated/page.txt'].map(s=>({type:'Text',path:path(s)}))],
    async outboundService(req){
      if(req.url==='https://'+team+'/cdn-cgi/access/certs')return Response.json({keys:[jwk]});
      if(req.url==='https://app.green-go.ro/api/users/available-couriers'){
        courierRequests++;
        assert.equal(req.method,'GET');
        for(const header of ['Authorization','Cf-Access-Jwt-Assertion','Cookie']){
          assert.equal(req.headers.get(header),null);
        }
        return Response.json(2);
      }
      const url=new URL(req.url);
      if(url.pathname.startsWith('/v2/data/query_runs')){
        queries.push(req.method);
        assert.equal(url.origin,'https://api.stripe.com');
        assert.equal(req.headers.get('Authorization'),'Bearer '+sqlKey);
        if(req.method==='POST'){
          assert.equal(url.pathname,'/v2/data/query_runs');
          const {query:{sql}}=await req.json();
          assert.match(sql,/FROM checkout_sessions/i);
          assert.match(sql,/JOIN application_fees/i);
          assert.doesNotMatch(sql,/\{\{END_UTC\}\}/);
          return Response.json({...query,status:'running'});
        }
        assert.equal(req.method,'GET');
        assert.equal(url.pathname,'/v2/data/query_runs/'+query.id);
        return Response.json({...query,status:'succeeded',result:{row_count:'1',inline:{rows:[{data:restaurant}]}}});
      }
      calls.push(req.method+' '+url.origin+url.pathname);
      assert.equal(req.method,'GET');
      assert.equal(url.origin+url.pathname,'https://api.stripe.com/v1/charges');
      assert.equal(req.headers.get('Authorization'),'Bearer '+directKey);
      assert.deepEqual(url.searchParams.getAll('expand[]').sort(),['data.balance_transaction','data.customer']);
      if(denied)return new Response('Private payload',{status:403});
      return Response.json({object:'list',has_more:false,url:'/v1/charges',
        data:[{...charge,amount_refunded:refunded}]});
    }
  }));
  async function send(url,options,status){
    const res=await server.dispatchFetch(url,options);
    const text=await res.text();
    assert.equal(res.status,status,url);
    const orders=url===dashboard+'/api/orders'&&status===200;
    noLeaks(text,orders);
    assert.match(res.headers.get('Cache-Control'),/no-store/);
    if(orders){
      assert.match(res.headers.get('Cache-Control'),/private/);
      assert.match(res.headers.get('CDN-Cache-Control'),/no-store/);
      assert.match(res.headers.get('Content-Type'),/^application\/json/);
      assert.equal(res.headers.get('Access-Control-Allow-Origin'),null);
    }
    if(status===204)assert.equal(text,'');
    return text;
  }
  const post=(options,status=204)=>send(events+'/stripe',options,status);
  const get=(route,jwt=admin,status=200,method='GET')=>send(dashboard+route,{method,headers:{
    'Cf-Access-Jwt-Assertion':jwt,'X-Green-Go':'1',Origin:dashboard
  }},status);
  const state=async jwt=>JSON.parse(await get('/api/status',jwt));
  const snapshot=async()=>JSON.parse(await get('/api/snapshot'));
  async function orders(){
    // Same-origin browser GETs can omit Origin. Both authorized roles have
    // the same view of the payment, independent of their other permissions.
    const owner=JSON.parse(await send(dashboard+'/api/orders',{headers:{
      'Cf-Access-Jwt-Assertion':admin,'X-Green-Go':'1','Sec-Fetch-Site':'same-origin'
    }},200));
    assert.deepEqual(JSON.parse(await get('/api/orders',partner)),owner);
    return owner;
  }
  async function completed(count,trigger,failure=null){
    let status;
    for(let i=0;i<60;i++){
      status=await state();
      if(!status.running)break;
      await wait(150);
    }
    assert.equal(status.running,false);
    assert.equal(status.history.length,count);
    assert.equal(status.history[0].trigger,trigger);
    assert.equal(status.failure,failure);
    assert.deepEqual(calls,Array(count).fill('GET https://api.stripe.com/v1/charges'));
    return status;
  }
  async function checkPartnerStatus(status){
    assert.deepEqual(await state(partner),status);
  }
  try{
    for(const route of ['/','/api/status','/api/snapshot','/api/orders','/api/couriers','/api/deliveries','/api/refresh','/api/forecast','/stripe']){
      await send(events+route,{headers:{'Cf-Access-Jwt-Assertion':admin}},404);
      await send(dashboard+route,{},403);
    }
    await send(events+'/api/refresh',payment,404);
    await send(events+'/stripe?bypass=1',payment,404);
    await send(dashboard+'/stripe',payment,403);
    await get('/api/refresh',unlisted,403,'POST');
    await get('/api/snapshot',unlisted,403);
    await get('/api/snapshot',partner,404);
    await get('/api/snapshot',admin,404);
    await send(dashboard+'/api/orders',{headers:{'X-Green-Go':'1'}},403);
    await get('/api/orders','invalid',403);
    await get('/api/orders',unlisted,403);
    await get('/api/orders?customer=1',admin,404);
    await get('/api/orders',partner,404,'POST');
    const auth={'Cf-Access-Jwt-Assertion':partner};
    await send(dashboard+'/api/orders',{headers:auth},403);
    for(const headers of [{'X-Green-Go':'0'},{Origin:events},{'Sec-Fetch-Site':'cross-site'}]){
      await send(dashboard+'/api/orders',{headers:{...auth,'X-Green-Go':'1',...headers}},403);
    }
    // The default source provides an anonymous count, not individual identities.
    assert.equal(courierRequests,0);
    for(const jwt of [admin,partner]){
      const count=JSON.parse(await get('/api/couriers',jwt));
      assert.equal(typeof count.asOf,'string');
      assert.equal(new Date(count.asOf).toISOString(),count.asOf);
      assert.deepEqual(count,{asOf:count.asOf,available:2});
    }
    assert.ok(courierRequests>0);
    assert.deepEqual(JSON.parse(await get('/api/deliveries',admin)),{configured:false});
    assert.deepEqual(JSON.parse(await get('/api/deliveries',partner)),{configured:false});
    assert.equal(calls.length,0);
    assert.equal((await state()).mode,live?'live':'direct');
    assert.deepEqual(queries,[]);
    if(live){
      await post({...payment,body:payment.body+' '},400);
      await post({...payment,headers:{}},400);
      await post(signedEvent('evt_SyntheticOther','customer.created'));
      assert.equal((await state()).running,false);
      assert.deepEqual(calls,[]);
      await post(payment);
      await post(payment);
    }else{
      await post(payment,503);
      assert.deepEqual(calls,[]);
      await get('/api/refresh',admin,202,'POST');
    }
    let first=await completed(1,live?'webhook':'manual');
    const data=await snapshot();
    assert.equal(first.syncedAt,data.syncedAt);
    assert.equal(data.days.length,1);
    assert.equal(data.days[0].n,1);
    assert.equal(data.days[0].gross,1700);
    assert.equal(data.days[0].fees,126);
    assert.equal(data.days[0].refunds,0);
    assert.equal(data.contacts[0].known_gross,1700);
    assert.ok(!Object.hasOwn(data,'restaurants'));
    // SQL for Connect runs independently. It can finish after the direct report
    // without replacing the snapshot used by the local backup.
    for(let i=0;i<80&&!first.restaurantVersion;i++){
      await wait(250);
      first=await state();
    }
    assert.deepEqual(queries,['POST','GET']);
    assert.equal(first.restaurantVersion,query.refreshed_at);
    assert.equal(first.syncedAt,data.syncedAt);
    assert.deepEqual(await snapshot(),data);
    await checkPartnerStatus(first);
    await get('/api/snapshot',unlisted,403);
    assert.deepEqual(JSON.parse(await get('/api/snapshot',partner)),data);
    const page=await get('/',partner);
    const {restaurants,forecast,...visible}=snapshotOf(page);
    assert.equal(forecast.version,0);
    assert.deepEqual(visible,data);
    assert.deepEqual(snapshotOf(await get('/')).restaurants,restaurants);
    assert.equal(restaurants.asOf,first.restaurantVersion);
    assert.equal(restaurants.rows.length,1);
    const {key,hours,...ranked}=restaurants.rows[0];
    assert.equal(hours[0][1],1);
    assert.equal(hours[0][2],1700);
    assert.ok(key);
    assert.deepEqual(ranked,{d,name:restaurant.brand,n:1,orders:1,unverified:0,gross:1700,fees:126,
      refunds:0,ref_n:0,app:300,appBack:0,net:174,missing:0});
    assert.match(page,/<button[^>]*id="refresh"/);
    const path='/api/customers?from='+d+'&to='+d;
    await get(path,'invalid',403);
    await get(path+'&from='+d,admin,400);
    await get('/api/customers?from=2026-02-31&to='+d,admin,400);
    await send(dashboard+path,{headers:auth},403);
    await send(dashboard+path,{headers:{...auth,'X-Green-Go':'1',Origin:'https://other.invalid'}},403);
    const customers=JSON.parse(await get(path,admin));
    assert.deepEqual(customers,JSON.parse(await get(path,partner)));
    assert.equal(customers.report.active,1);
    assert.equal(customers.report.clients[0].name,'Ana P.');
    assert.equal(customers.report.clients[0].period.net,174);
    assert.doesNotMatch(JSON.stringify(customers),/customerKey|restaurantKey|orderKey|Ana Test|@/);
    const feed=await orders();
    assert.equal(feed.rows.length,1);
    const {id,customerKey}=feed.rows[0];
    assert.ok(typeof id==='string'&&id.length>=16);
    assert.ok(typeof customerKey==='string'&&customerKey.length>=16);
    assert.notEqual(id,customerKey);
    assert.deepEqual(feed,{syncedAt:first.syncedAt,refreshed:data.refreshed,restaurantVersion:first.restaurantVersion,rows:[{
      id,created:charge.created,day:d,order:charge.metadata.order_id,client:charge.customer.name,
      email:charge.customer.email,customerKey,restaurant:restaurant.brand,restaurantKey:key,
      amount:1700,refund:0,net:174,disputed:false
    }]});
    assert.equal(calls.length,1,'Viewing the warm payment feed must reuse the synchronized data');
    await send(events+'/api/orders',{headers:{...auth,'X-Green-Go':'1'}},404);
    await get('/api/orders',partner.split('.').slice(0,2).join('.')+'.'+admin.split('.')[2],403);
    await send(dashboard+'/api/orders',{headers:auth},403);
    assert.deepEqual(await snapshot(),data);
    // Saving forecast assumptions is a separate, authenticated operation.
    // It may not trigger a Stripe read, change past predictions or affect PC exports.
    const config={version:0,schedules:[{key,d:'2026-12-25',from:0,to:0}],capacity:2.5,
      goals:[{month:'2026-12',orders:100,gross:1500000,net:null}]};
    const save=(status,payload=config,headers={})=>send(dashboard+'/api/forecast',{
      method:'POST',body:JSON.stringify(payload),headers:{
        'Cf-Access-Jwt-Assertion':admin,'Content-Type':'application/json','X-Green-Go':'1',
        Origin:dashboard,...headers
      }
    },status);
    await save(403,config,{'Cf-Access-Jwt-Assertion':unlisted});
    await save(403,config,{'Cf-Access-Jwt-Assertion':''});
    await save(403,config,{'X-Green-Go':'0'});
    await save(403,config,{Origin:events});
    await save(403,config,{'Sec-Fetch-Site':'cross-site'});
    await save(400,config,{'Content-Type':'text/plain'});
    await save(400,{...config,history:[]});
    await save(400,{...config,schedules:[{...config.schedules[0],key:'r-unknown'}]});
    const saved=JSON.parse(await save(200));
    const {history,monthly,annual,revised2027,...settings}=saved;
    assert.ok(revised2027===null||revised2027.year==='2027');
    assert.ok(Array.isArray(annual));
    assert.ok(Array.isArray(monthly));
    assert.ok(Array.isArray(history));
    assert.deepEqual(settings,{...config,version:1});
    await save(409);
    assert.deepEqual(snapshotOf(await get('/',partner)).forecast,saved);
    assert.deepEqual(snapshotOf(await get('/')).forecast,saved);
    assert.deepEqual(await snapshot(),data);
    assert.deepEqual(await state(),{...first,forecastVersion:1});
    assert.equal((await state(partner)).forecastVersion,1);
    assert.equal(calls.length,1);
    assert.equal(queries.length,2);
    if(!live){
      await get('/api/refresh',admin,429,'POST');
      return;
    }
    // Same event after completion, with a new delivery timestamp.
    await post(signedEvent('evt_SyntheticPayment'));
    assert.deepEqual(await state(),{...first,forecastVersion:1});
    refunded=700;
    await post(signedEvent('evt_SyntheticRefund','charge.refunded'));
    await checkPartnerStatus(await completed(2,'webhook'));
    const updated=await snapshot();
    assert.deepEqual(updated.days,[{...data.days[0],refunds:700,ref_n:1}]);
    assert.deepEqual(updated.contacts,data.contacts);
    const afterRefund=snapshotOf(await get('/',partner)).restaurants;
    assert.deepEqual(snapshotOf(await get('/',partner)).forecast.schedules,config.schedules);
    assert.equal(afterRefund.rows.length,1);
    const pending=afterRefund.rows[0];
    assert.equal(pending.key,key);
    assert.equal(pending.name,restaurant.brand);
    assert.equal(pending.refunds,700);
    assert.equal(pending.ref_n,1);
    assert.equal(pending.net,null,'Await Connect reversal totals before reporting earnings');
    assert.equal(pending.missing,1);
    assert.deepEqual(await orders(),{...feed,syncedAt:updated.syncedAt,refreshed:updated.refreshed,
      rows:[{...feed.rows[0],refund:700,net:null}]});
    assert.equal(calls.length,2,'A refund should update the existing payment for both roles');
    assert.deepEqual(await snapshot(),updated);
    assert.deepEqual(queries,['POST','GET'],'Webhook should use direct API and cached reconciliation');
    // Authentication error while re-reading Stripe never replaces the report.
    denied=true;
    await get('/api/refresh',admin,202,'POST');
    await checkPartnerStatus(await completed(3,'manual','STRIPE_ACCESS'));
    assert.deepEqual(await snapshot(),updated);
    assert.deepEqual(snapshotOf(await get('/')).restaurants,afterRefund);
    assert.deepEqual(queries,['POST','GET']);
  }finally{await server.dispose()}
}
await run(true);
await run(false);
console.log('OK · isolated Stripe origin, signed notifications, deduplication, Connect reconciliation, shared private orders, backups, refunds and Access');
