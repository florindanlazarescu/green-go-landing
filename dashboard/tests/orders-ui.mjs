// Run node cloud/prepare.mjs first. All data is synthetic, all requests intercepted.
import assert from 'node:assert/strict';
import {createHash,randomBytes} from 'node:crypto';
import {mkdirSync,readFileSync} from 'node:fs';
import {createRequire,registerHooks} from 'node:module';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

const require=createRequire(import.meta.url);
const {chromium}=require(require.resolve('playwright',{paths:[
  process.cwd(),join(homedir(),'.cache/codex-runtimes/codex-primary-runtime/dependencies/node')
]}));
const hooks=registerHooks({load(url,ctx,next){
  if(url.endsWith('/generated/page.txt'))return {format:'module',
    source:'export default '+JSON.stringify(readFileSync(new URL(url),'utf8')),shortCircuit:true};
  return next(url,ctx);
}});
const {render}=await import('../cloud/render.mjs');
hooks.deregister();

const origin='https://green-go.invalid';
const soundPath='/assets/comanda-noua.wav';
const sound=readFileSync(new URL('../cloud/public'+soundPath,import.meta.url));
assert.equal(createHash('sha256').update(sound).digest('hex'),
  '4a337248cf551e219537c1e8eb2c8e60710daa43d485977836db4223e52433f4',
  'The dashboard must serve the approved Romanian classic phone recording');
const today='2026-12-22',yesterday='2026-12-21';
const initial=today+'T17:43:00.000Z',restaurantVersion=today+'T10:00:00.000Z';
const client={client:'Andrei Popescu',email:'andrei@example.invalid',customerKey:'a'.repeat(32)};
const bistro={restaurantKey:'r-'+'1'.repeat(16),restaurant:'Bistro & Grădină'};
const cafe={restaurantKey:'r-'+'2'.repeat(16),restaurant:'Krepe Cafe'};
const couriers=[
  {name:'Daria P.',available:true},
  {name:'Victor',available:false},
  {name:'Mihai I.',available:true}
];
const courierNames=/\b(?:Daria|Victor|Mihai)\b/;
function workOrders(asOf){
  const at=minutes=>new Date(Date.parse(asOf)+minutes*60000).toISOString();
  return [
    {orderId:704,status:'IN_PROGRESS',restaurant:'Ograda Urbană',courier:null,
      created:at(-3),deadline:at(12),pickedUp:null,amount:8500},
    {orderId:703,status:'ACCEPTED',restaurant:'Krepe Cafe',courier:null,
      created:at(-6),deadline:at(9),pickedUp:null,amount:null},
    {orderId:702,status:'READY_TO_PICK',restaurant:"Sarea'n bucate",courier:'Daria',
      created:at(-19),deadline:at(-4),pickedUp:null,amount:12400},
    {orderId:701,status:'PICKED_UP',restaurant:'Băcănia Yama',courier:'Victor',
      created:at(-24),deadline:at(-9),pickedUp:at(-10),amount:4250}
  ];
}
function payment(i,day,time,amount,shop,fields={}){
  return {id:i.toString(16).padStart(32,'0'),created:Date.parse(day+'T'+time+':00+02:00')/1000,
    day,order:'GG-'+(800+i),client:null,email:null,customerKey:null,...shop,amount,refund:0,net:null,disputed:false,...fields};
}
const fixtures=[
  payment(6,today,'19:42',8500,bistro,{...client,net:621}),
  payment(5,today,'19:38',4250,cafe,{client:'Maria Ionescu',email:'maria@example.invalid',customerKey:'b'.repeat(32)}),
  payment(4,today,'00:01',12400,bistro,{order:null}),
  payment(3,yesterday,'23:59',2300,cafe,{...client,refund:350}),
  payment(2,'2026-12-04','12:00',5800,cafe,{client:'<i data-injected>Test</i>',order:'<b data-injected>TEST</b>',disputed:true}),
  payment(1,'2026-11-02','19:00',7350,bistro,{refund:7350})
];
const snapshot={end:yesterday,partialDay:today,refreshed:initial,syncedAt:initial,contacts:[],
  restaurants:{asOf:restaurantVersion,rows:[]},days:[
    {d:'2026-11-02',n:1,gross:7350,refunds:7350,hours:'19:1:7350'},
    {d:'2026-12-04',n:1,gross:5800,hours:'12:1:5800'},
    {d:yesterday,n:1,gross:2300,refunds:350,hours:'23:1:2300'},
    {d:today,n:3,gross:25150,hours:'0:1:12400,19:2:12750'}
  ]};
const sensitive=new RegExp(/example\.invalid|Popescu|Ionescu|GG-80[1-9]/.source+'|'+courierNames.source);
async function fits(page){
  await page.evaluate(()=>document.fonts.ready);
  const layout=await page.evaluate(()=>{
    const dialog=document.querySelector('dialog[open]');
    return {body:document.documentElement.scrollWidth-innerWidth,dialog:dialog?dialog.scrollWidth-dialog.clientWidth:0};
  });
  assert.ok(layout.body<=1&&layout.dialog<=1,'Horizontal overflow '+JSON.stringify(layout));
  assert.doesNotMatch(await page.innerText('#view'),/NaN|undefined|Infinity/);
}
async function screenshot(page,name,panel,work=false){
  if(!process.argv.includes('--screenshots'))return;
  const out=new URL('../tmp/',import.meta.url);
  mkdirSync(out,{recursive:true});
  const prefix=panel?'couriers-':work?'work-':'orders-';
  await (panel||page).screenshot({path:fileURLToPath(new URL(prefix+name+'.png',out)),animations:'disabled',
    ...(work?{fullPage:true}:{})});
}
async function privacy(page){
  assert.doesNotMatch(await page.evaluate(()=>JSON.stringify([localStorage,sessionStorage,location.href])),sensitive);
}
async function downloadOrders(page,from=today,to=today){
  const [file]=await Promise.all([page.waitForEvent('download'),page.click('#export')]);
  const name=file.suggestedFilename(),csv=readFileSync(await file.path(),'utf8');
  await file.delete();
  assert.ok(name.startsWith('Green-Go_comenzi-live_'+from+'_'+to),name);
  assert.match(name,/^Green-Go_comenzi-live_[\d_-]+(?:_[a-z]+)?(?:_\d+)?\.csv$/);
  assert.ok(csv.startsWith('\uFEFF'));
  assert.doesNotMatch(csv,courierNames);
  assert.doesNotMatch(csv,/Ograda Urbană|Băcănia Yama|READY_TO_PICK|PICKED_UP/);
  assert.doesNotMatch(csv,/example\.invalid|Popescu|Ionescu|[a-f0-9]{32}|r-[a-f0-9]{16}|undefined|NaN/);
  // Split on delimiters outside quoted fields, then unescape embedded quotes.
  const [header,...lines]=csv.slice(1).trimEnd().split(/\r?\n/).map(line=>
    line.split(/;(?=(?:[^"]*"[^"]*")*[^"]*$)/).map(v=>v.replace(/^"(.*)"$/,'$1').replaceAll('""','"')));
  assert.deepEqual(header,['Data','Ora (România)','Client','Restaurant','Număr comandă','Sumă (RON)',
    'Rambursat (RON)','După rambursări (RON)','Câștig GreenGO estimat (RON)','Status']);
  for(const line of lines)assert.equal(line.length,header.length);
  return lines;
}
const browser=await chromium.launch({channel:'chrome',headless:true,args:['--mute-audio']});
try{
  for(const [role,width] of [['admin',1440],['partner',390]]){
    // At 19:43 in Bucharest it's already tomorrow in Tokyo.
    const context=await browser.newContext({viewport:{width,height:900},timezoneId:width===390?'Asia/Tokyo':'UTC',serviceWorkers:'block'});
    const page=await context.newPage();
    const errors=[];
    let rows=structuredClone(fixtures),syncedAt=initial,denied=false,statusDenied=false,loads=0,reads=0;
    let browserTime=initial,courierMode='ready',courierReads=0,workMode='unconfigured',workReads=0,configured=false;
    let soundReads=0,corruptSound=false,statusReads=0;
    page.setDefaultTimeout(6000);
    page.on('pageerror',err=>errors.push(err.message));
    page.on('console',msg=>{
      if(msg.type()==='error'&&[origin+'/api/couriers',origin+'/api/deliveries'].includes(msg.location().url)&&msg.text().includes('503'))return;
      if(msg.type()==='error'&&!((denied||statusDenied)&&msg.text().includes('403')))errors.push(msg.text());
      if(sensitive.test(msg.text()))errors.push('Private data in browser console');
    });
    await page.clock.setFixedTime(new Date(initial));
    await context.addInitScript(()=>{
      const interval=window.setInterval.bind(window);
      window.setInterval=(cb,ms,...rest)=>{
        if(ms===15000||ms===90000){window.checkStatus=cb;window.statusInterval=ms;return 0}
        return interval(cb,ms,...rest);
      };
      // Headless tabs may all be visible. Use the same visibility signals the
      // browser would provide, while retaining the real refresh and audio code.
      window.setTestHidden=hidden=>{
        if(hidden){
          Object.defineProperty(document,'hidden',{value:true,configurable:true});
          Object.defineProperty(document,'visibilityState',{value:'hidden',configurable:true});
        }else{
          delete document.hidden;
          delete document.visibilityState;
        }
      };
      // Keep the actual graph connected in muted Chrome so "ended" fires at
      // the real end of the recording, including the spoken announcement.
      window.alertsPlayed=[];
      const start=AudioBufferSourceNode.prototype.start;
      AudioBufferSourceNode.prototype.start=function(...args){
        const t=this.context.currentTime;
        const note={duration:this.buffer?.duration,channels:this.buffer?.numberOfChannels,at:args[0]??t};
        this.addEventListener('ended',()=>{note.elapsed=this.context.currentTime-t},{once:true});
        start.apply(this,args);
        window.alertsPlayed.push(note);
      };
    });
    await context.route('**/*',async route=>{
      const req=route.request(),url=new URL(req.url());
      if(url.origin===origin&&req.method()==='GET'&&url.pathname==='/api/customers')
        return route.fulfill({json:{syncedAt,report:null}});
      if(url.origin===origin&&req.method()==='GET'&&!url.search){
        if(url.pathname==='/'){
          loads++;
          const nonce=randomBytes(16).toString('base64');
          const body=render({...snapshot,syncedAt},nonce,true,role,configured);
          if(sensitive.test(body))errors.push('Private data in dashboard HTML');
          return route.fulfill({contentType:'text/html; charset=utf-8',headers:{
            'Content-Security-Policy':"default-src 'none'; script-src 'nonce-"+nonce+"'; style-src 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'self'",
            'Cache-Control':'private, no-store'
          },body});
        }
        if(url.pathname==='/api/status'){
          statusReads++;
          return statusDenied?route.fulfill({status:403,body:''}):
            route.fulfill({json:{mode:'live',running:false,syncedAt,restaurantVersion}});
        }
        if(url.pathname==='/api/couriers'){
          courierReads++;
          if(req.headers()['x-green-go']!=='1'||!req.headers().accept?.includes('application/json'))
            errors.push('Missing courier request headers');
          if(courierMode==='error')return route.fulfill({status:503,body:'Unavailable'});
          const age=courierMode==='expired'?91000:courierMode==='expiring'?88000:courierMode==='aged'?55000:0;
          const asOf=new Date(Date.parse(browserTime)-age).toISOString();
          const json=typeof courierMode==='number'?{asOf,available:courierMode}:
            courierMode==='fallback'?{asOf,available:2,rosterUnavailable:true}:
            courierMode==='aged'?{asOf,available:2}:
            // A pre-change Worker shape without availability must not render as a roster.
            courierMode==='legacy'?{asOf,couriers:[{name:'Daria',online:true}]}:
            {asOf,couriers:courierMode==='empty'?[]:couriers};
          return route.fulfill({headers:{'Cache-Control':'private, no-store'},json});
        }
        if(url.pathname==='/api/deliveries'){
          workReads++;
          if(req.headers()['x-green-go']!=='1')errors.push('Missing dashboard request header on deliveries');
          if(workMode==='error')return route.fulfill({status:503,body:'Unavailable'});
          const deliveries=workMode==='empty'?[]:workOrders(browserTime);
          if(workMode==='complete'){
            deliveries[1].amount=4250;
            deliveries[1].courier='Andrei';
          }
          if(workMode==='unsafe')deliveries[2].restaurant='<i data-injected>Restaurant</i>';
          const json=workMode==='unconfigured'?{configured:false}:{asOf:browserTime,deliveries};
          return route.fulfill({headers:{'Cache-Control':'private, no-store'},json});
        }
        if(url.pathname==='/api/orders'){
          reads++;
          if(req.headers()['x-green-go']!=='1')errors.push('Missing dashboard request header');
          if(denied)return route.fulfill({status:403,body:'Acces indisponibil.'});
          return route.fulfill({headers:{'Cache-Control':'private, no-store'},json:{syncedAt,restaurantVersion,rows}});
        }
        if(url.pathname===soundPath){
          soundReads++;
          return route.fulfill({contentType:'audio/wav',body:corruptSound?'invalid WAV':sound,
            headers:{'Cache-Control':'private, no-store'}});
        }
        if(url.pathname.startsWith('/assets/')){
          const file=new URL('../cloud/public'+url.pathname,import.meta.url);
          return route.fulfill({body:readFileSync(file),contentType:url.pathname.endsWith('.png')?'image/png':'font/woff2'});
        }
        if(url.pathname==='/favicon.ico')return route.fulfill({status:204});
      }
      errors.push('Unexpected request '+req.method()+' '+url.pathname);
      return route.abort();
    });
    const payments=page.locator('#live-list [data-payment]');
    const detail=page.locator('#live-detail');
    const period=page.locator('#live-period'),shop=page.locator('#live-restaurant');
    const search=page.locator('#live-search'),audio=page.locator('#live-audio');
    const report=page.locator('#export');
    const panel=page.locator('#live-couriers');
    const activeTab=page.locator('#live-active-tab'),stripeTab=page.locator('#live-payments-tab');
    const operations=page.locator('#live-operations');
    const expectNoRosterRequest=async hidden=>{
      const before=courierReads;
      await page.evaluate(async hidden=>{
        if(hidden)window.setTestHidden(true);
        document.dispatchEvent(new Event('visibilitychange'));
        await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
        if(hidden)window.setTestHidden(false);
      },hidden);
      assert.equal(courierReads,before,hidden?'Hidden tab requested couriers':'Another section requested couriers');
    };
    const checkRoster=async()=>{
      await page.waitForSelector('#live-couriers[data-state="ready"]');
      const roster=await panel.innerText();
      const items=await panel.locator('li').evaluateAll(list=>list.map(li=>[li.className,li.textContent]));
      assert.deepEqual(items,couriers.map(c=>c.available?['fleet-ready',c.name+'Disponibil']:['fleet-paused',c.name+'Indisponibil']));
      assert.match(roster,/Curieri disponibili/);
      assert.match(roster,/Disponibilitate declarată în aplicația GreenGO/);
      assert.doesNotMatch(roster,/online|neconfirmat/i);
      assert.equal(await panel.locator('[data-online-count]').count(),0);
      assert.equal((await panel.locator('[data-available-count]').innerText()).trim(),'2');
      assert.doesNotMatch(await page.innerText('#live-list'),courierNames);
    };
    const refreshRoster=async mode=>{
      courierMode=mode;
      const before=courierReads;
      await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
      const state=typeof mode==='number'||mode==='fallback'||mode==='aged'?'count':
        ['expired','legacy'].includes(mode)?'error':mode==='expiring'?'ready':mode;
      await page.waitForSelector('#live-couriers[data-state="'+state+'"]');
      assert.ok(courierReads>before,'The courier panel should refresh when the tab becomes visible');
      if(state==='ready')return checkRoster();
      assert.doesNotMatch(await panel.textContent(),courierNames);
      if(state==='count'){
        assert.equal((await panel.locator('[data-available-count]').innerText()).trim(),['fallback','aged'].includes(mode)?'2':String(mode));
        assert.equal(await panel.locator('[data-online-count]').count(),0);
        assert.match(await panel.innerText(),mode==='fallback'?/Lista nominală este temporar indisponibilă/:/disponibil/i);
        await fits(page);
      }else if(mode!=='empty'){
        for(const count of await panel.locator('[data-available-count]').allTextContents())
          assert.notEqual(count.trim(),'0','Unavailable counts must not look like a known zero');
        assert.doesNotMatch(await panel.innerText(),/\b0\s+(?:curieri|online|disponibil)/i);
      }
    };
    const count=async n=>page.waitForFunction(n=>document.querySelectorAll('#live-list [data-payment]').length===n,n);
    const notes=()=>page.evaluate(()=>window.alertsPlayed.length);
    const showWork=async mode=>{
      workMode=mode;
      const state=mode==='unsafe'?'ready':mode;
      await Promise.all([
        page.waitForResponse(r=>r.url()===origin+'/api/deliveries'&&r.status()===(mode==='error'?503:200)),
        activeTab.click()
      ]);
      await page.waitForSelector('#live-operations[data-state="'+state+'"]');
      assert.ok(await report.isHidden()&&await audio.isVisible()&&await search.isHidden());
      await checkRoster();
      if(state!=='unconfigured'&&state!=='error')assert.match(await page.innerText('#subtitle'),/Actualizare la 1 min/);
      if(state!=='ready'){
        assert.equal(await operations.locator('[data-work-order]').count(),0);
        assert.doesNotMatch(await operations.innerText(),/Ograda Urbană|Băcănia Yama|#70[1-4]/);
        if(state!=='empty'){
          assert.doesNotMatch(await operations.innerText(),/\b0\b/);
          assert.equal(await operations.locator('[data-stage-count]').count(),0);
        }
      }
      await fits(page);
    };
    const backToStripe=async()=>{
      await stripeTab.click();
      await search.waitFor({state:'visible'});
      assert.ok(await operations.isHidden());
      assert.ok(await audio.isVisible()&&await report.isVisible()&&await report.isEnabled());
      assert.equal(await audio.getAttribute('aria-pressed'),'true');
      assert.equal(await period.inputValue(),'7');
      assert.equal(await shop.inputValue(),cafe.restaurantKey);
      assert.equal(await search.inputValue(),'andrei@example.invalid');
      await count(1);
      assert.match(await payments.first().innerText(),/23:59/);
    };
    const tick=async iso=>{
      syncedAt=iso;
      browserTime=iso;
      await page.clock.setFixedTime(new Date(iso));
      await page.evaluate(()=>{window.checkStatus()});
      await page.waitForFunction(iso=>window.greenSyncStatus?.syncedAt===iso,iso);
    };
    await page.goto(origin);
    await page.waitForFunction(()=>window.statusInterval===15000);
    assert.equal(reads,0,'Only the orders tab needs customer details');
    assert.equal(courierReads,0,'The courier roster is private to the orders tab');
    assert.equal(await panel.count(),0);
    await page.click('[data-page="orders"]');
    await count(3);
    assert.equal(page.url(),origin+'/#orders');
    assert.equal(await page.innerText('#page-title'),'Comenzi LIVE');
    assert.ok(await page.isHidden('#range'));
    assert.ok(await report.isVisible()&&await report.isEnabled());
    assert.match(await report.innerText(),/Exportă CSV/);
    assert.equal(await period.inputValue(),'today');
    assert.equal(await audio.getAttribute('aria-pressed'),'false');
    assert.equal(await notes(),0);
    assert.equal(await page.locator('#live-list .live-new').count(),0);
    for(const label of ['19:42','Andrei P.',bistro.restaurant,'85,00','Plătită'])
      assert.ok((await payments.first().innerText()).includes(label),label);
    assert.match(await payments.last().innerText(),/00:01/);
    assert.doesNotMatch(await page.innerText('#live-list'),/Popescu|Ionescu|@example\.invalid/);
    await checkRoster();
    await fits(page);
    await screenshot(page,String(width));
    await screenshot(page,String(width),panel);
    const initialReport=await downloadOrders(page);
    assert.deepEqual(initialReport[0],[today,'19:42','Andrei P.',bistro.restaurant,'GG-806','85,00','0,00','85,00','6,21','Plătită']);
    assert.equal(initialReport.length,3);
    assert.equal(initialReport[2][4],'');
    await payments.first().click();
    await detail.waitFor({state:'visible'});
    const info=await detail.innerText();
    // Include yesterday's 23 lei order from the other shop and its refund.
    for(const label of [client.client,client.email,'GG-806',bistro.restaurant,'85,00','6,21','108,00','104,50'])
      assert.ok(info.includes(label),'Missing detail: '+label);
    assert.ok(await detail.locator('.live-total .gg-check .gg-icon').isVisible());
    assert.ok(await detail.locator('.live-history .gg-part .gg-icon').isVisible());
    await fits(page);
    await screenshot(page,'detail-'+width);
    await page.keyboard.press('Escape');
    await detail.waitFor({state:'hidden'});

    await period.selectOption('7');
    await count(4);
    await search.fill('popescu');
    await count(2);
    await search.fill('');
    await count(4);
    await shop.selectOption(cafe.restaurantKey);
    await count(2);
    await search.fill('andrei@example.invalid');
    await count(1);
    assert.match(await payments.first().innerText(),/23:59/);
    // Neither the selected restaurant, date range nor search narrows the roster.
    await checkRoster();
    await expectNoRosterRequest(true);
    await refreshRoster('error');
    assert.equal(await payments.count(),1);
    assert.ok(await report.isEnabled());
    await refreshRoster('empty');
    await refreshRoster('expired');
    await refreshRoster('legacy');
    await refreshRoster('fallback');
    await refreshRoster(2);
    await screenshot(page,'count-'+width,panel);
    if(role==='admin'&&process.argv.includes('--poll')){
      // No payment, navigation or visibility change while a courier checks in.
      // Polls follow the snapshot's age: a 55-second-old count is re-read after 5 s,
      // when the one-minute Worker cache has expired.
      await refreshRoster('aged');
      assert.match(await panel.innerText(),/Actualizare la 1 min/);
      const before=courierReads,previousPayments=reads;
      courierMode=3;
      await page.waitForFunction(()=>document.querySelector('[data-available-count]')?.textContent==='3',null,{timeout:9500});
      assert.equal(courierReads,before+1);
      assert.equal(reads,previousPayments);
      // Only two seconds of this roster's lifetime remain. It must disappear
      // before the next poll, even when the Stripe snapshot is still.
      await refreshRoster('expiring');
      const beforeExpiry=courierReads;
      courierMode=2;
      await page.waitForSelector('#live-couriers[data-state="count"]');
      assert.equal(courierReads,beforeExpiry+1);
      assert.equal(reads,previousPayments);
      assert.equal((await panel.locator('[data-available-count]').innerText()).trim(),'2');
      assert.doesNotMatch(await panel.textContent(),courierNames);
    }
    await refreshRoster('ready');
    await refreshRoster(0);
    await refreshRoster('ready');
    assert.equal(await payments.count(),1);
    assert.equal(await notes(),0);

    // Work in progress is independent from successful Stripe payments. Moving
    // between the two views keeps the payment filters and sound preference.
    assert.match(await activeTab.innerText(),/În lucru/);
    assert.match(await stripeTab.innerText(),/Plăți Stripe/);
    assert.equal(workReads,0);
    assert.equal(soundReads,0,'Only download the recording on explicit opt-in');
    if(role==='admin'){
      corruptSound=true;
      await Promise.all([page.waitForResponse(r=>r.url()===origin+soundPath),audio.click()]);
      await page.waitForFunction(()=>!document.querySelector('#live-audio').disabled);
      assert.equal(await audio.getAttribute('aria-pressed'),'false','Decoding failed, allow retry');
      assert.equal(await notes(),0);
      corruptSound=false;
    }
    await audio.click();
    await page.waitForFunction(()=>document.querySelector('#live-audio').getAttribute('aria-pressed')==='true');
    assert.equal(soundReads,role==='admin'?2:1);
    const beforeWork=await notes();
    assert.equal(beforeWork,0,'Enabling alerts should not announce a fictitious order');
    await showWork('unconfigured');
    await screenshot(page,'waiting-'+width,null,true);
    await backToStripe();
    await showWork('ready');
    const order=id=>operations.locator('[data-work-order="'+id+'"]');
    const stage=key=>operations.locator('button[data-stage="'+key+'"]');
    for(const [key,n] of [['all',4],['preparing',2],['ready',1],['picked',1]]){
      assert.equal((await stage(key).locator('[data-stage-count]').innerText()).trim(),String(n));
    }
    const delay=operations.locator('#live-delay');
    assert.match(await delay.innerText(),/\b4\s*min/);
    assert.doesNotMatch(await delay.innerText(),/\b9\s*min|\b701\b/);
    assert.doesNotMatch(await order(703).innerText(),/(?:^|\D)0,00\s*lei/);
    await order(702).click();
    assert.equal(await order(702).getAttribute('aria-expanded'),'true');
    await fits(page);
    await screenshot(page,String(width),null,true);
    for(const [key,expected] of [['preparing',[704,703]],['ready',[702]],['picked',[701]],['all',[704,703,702,701]]]){
      await stage(key).click();
      for(const id of [704,703,702,701])assert.equal(await order(id).isVisible(),expected.includes(id),key+' '+id);
    }
    await privacy(page);
    await backToStripe();
    await showWork('empty');
    await backToStripe();
    await showWork('unsafe');
    assert.equal(await operations.locator('[data-injected]').count(),0);
    await order(702).click();
    assert.equal(await operations.locator('[data-injected]').count(),0);
    await backToStripe();
    await showWork('error');
    await backToStripe();
    assert.equal(await notes(),beforeWork,'Delivery updates must not sound like new payments');
    await audio.click();
    await page.waitForFunction(()=>document.querySelector('#live-audio').getAttribute('aria-pressed')==='false');
    assert.deepEqual(await downloadOrders(page,'2026-12-16'),[
      [yesterday,'23:59','Andrei P.',cafe.restaurant,'GG-803','23,00','3,50','19,50','','Rambursată parțial']
    ]);
    await privacy(page);
    await search.fill('GG-806'); // A real order, but excluded by the current restaurant.
    await count(0);
    assert.ok(await report.isDisabled());
    await checkRoster();
    await search.fill('GG-805');
    await page.waitForFunction(()=>document.querySelector('#live-list')?.innerText.includes('42,50'));
    await search.fill('');
    await shop.selectOption({index:0});
    await period.selectOption('30');
    await count(5);
    await payments.last().click();
    await detail.waitFor({state:'visible'});
    assert.equal(await page.locator('[data-injected]').count(),0);
    await page.keyboard.press('Escape');
    await period.selectOption('all');
    await count(6);
    for(const [index,mark,label] of [[0,'check','Plătită'],[3,'part','Rambursată parțial'],
      [4,'flag','Contestată'],[5,'refund','Rambursată']]){
      const status=payments.nth(index).locator('.live-status');
      assert.equal((await status.textContent()).trim(),label);
      const symbol=status.locator('.gg-mark.gg-'+mark+'[aria-hidden="true"] svg.gg-icon');
      assert.ok(await symbol.isVisible(),mark+' missing at '+width);
      assert.notEqual(await symbol.evaluate(svg=>getComputedStyle(svg).position),'absolute');
    }
    await fits(page);
    await screenshot(page,'statuses-'+width);
    await period.selectOption('custom');
    await page.fill('#live-to',yesterday);
    await count(0);
    assert.ok(await report.isDisabled());
    await page.fill('#live-from',yesterday);
    await count(1);
    assert.match(await payments.first().innerText(),/23:59/);
    assert.equal((await downloadOrders(page,yesterday,yesterday)).length,1);
    await fits(page);
    await period.selectOption('today');
    await count(3);
    await audio.click();
    await page.waitForFunction(()=>document.querySelector('#live-audio').getAttribute('aria-pressed')==='true');
    const initialNotes=await notes();
    assert.equal(initialNotes,0);
    const loadedSounds=soundReads;
    // A late settlement for yesterday is outside today's active filter.
    rows.push(payment(9,yesterday,'20:00',1250,cafe));
    await tick(today+'T17:44:00.000Z');
    await page.waitForFunction(()=>document.querySelector('#asof').textContent.includes('19:44'));
    assert.equal(await payments.count(),3);
    assert.equal(await notes(),initialNotes);
    rows.unshift(payment(7,today,'19:44',9650,bistro,{...client,net:630}));
    await tick(today+'T17:44:05.000Z');
    await count(4);
    await page.waitForFunction(n=>window.alertsPlayed.length>n,initialNotes);
    assert.match(await payments.first().innerText(),/96,50/);
    assert.equal(await page.locator('#live-list .live-new').count(),1);
    const newNotes=await notes();
    assert.equal(newNotes,initialNotes+1);
    // A refund updates the same transaction. No extra row or audible alert.
    Object.assign(rows[0],{refund:9650,net:null});
    await tick(today+'T17:44:25.000Z');
    await page.waitForFunction(()=>/ramburs/i.test(document.querySelector('#live-list [data-payment]')?.innerText));
    assert.equal(await payments.count(),4);
    await page.waitForFunction(()=>window.alertsPlayed[0]?.elapsed>0,null,{timeout:10000});
    const playback=await page.evaluate(()=>window.alertsPlayed[0]);
    assert.equal(playback.channels,1);
    assert.ok(Math.abs(playback.duration-5.329)<.01,'The decoded sample must include both rings and the voice');
    assert.ok(playback.elapsed>=playback.duration-.06,'The spoken ending must not be cut off');
    assert.equal(soundReads,loadedSounds,'Reuse the decoded recording for new orders');
    assert.equal(await notes(),newNotes);
    assert.equal(loads,1,'Live updates should not reload the dashboard');
    await audio.click();
    await page.waitForFunction(()=>document.querySelector('#live-audio').getAttribute('aria-pressed')==='false');
    rows.unshift(payment(8,today,'19:45',1125,cafe));
    await tick(today+'T17:45:05.000Z');
    await count(5);
    assert.equal(await notes(),newNotes);
    const latest=await downloadOrders(page);
    assert.equal(latest.length,5);
    assert.equal(latest[0][4],'GG-808');
    assert.deepEqual(latest[1].slice(4),['GG-807','96,50','96,50','0,00','','Rambursată']);
    await privacy(page);
    await fits(page);
    await search.fill('andrei@example.invalid');
    await count(2);
    // The other sections must reopen on the latest snapshot without the feed
    // or its private filters. Returning to the feed establishes a fresh baseline.
    await Promise.all([page.waitForEvent('load'),page.click('[data-page="customers"]')]);
    await page.waitForSelector('[data-page="customers"][aria-current="page"]');
    assert.equal(await search.count(),0);
    assert.equal(await detail.count(),0);
    assert.equal(await panel.count(),0);
    assert.doesNotMatch(await page.innerText('#view'),sensitive);
    await expectNoRosterRequest(false);
    await privacy(page);
    await page.click('[data-page="orders"]');
    await count(5);
    await checkRoster();
    assert.equal(await search.inputValue(),'');
    assert.equal(await page.locator('#live-list .live-new').count(),0);
    assert.equal(await audio.getAttribute('aria-pressed'),'false');
    assert.equal(await notes(),0);
    await audio.click();
    await page.waitForFunction(()=>document.querySelector('#live-audio').getAttribute('aria-pressed')==='true');
    // Export from page two and check that all matching payments appear exactly once.
    const oddShop={restaurantKey:'r-'+'3'.repeat(16),restaurant:'=1+2;"Cafenea"'};
    rows.unshift(...Array.from({length:20},(_,i)=>payment(100+i,today,'19:46',3000,oddShop,
      {client:'+Test Popescu',net:-125})));
    await tick(today+'T17:46:05.000Z');
    await count(20);
    await page.waitForFunction(()=>window.alertsPlayed.length>0);
    assert.equal(await notes(),1,'One alert for a batch of new matching payments');
    await page.click('#live-next');
    await count(5);
    const allPages=await downloadOrders(page);
    assert.deepEqual(allPages.map(r=>r[4]),rows.filter(r=>r.day===today).map(r=>r.order||''));
    assert.equal(allPages[0][2],"'+Test P.");
    assert.equal(allPages[0][3],"'"+oddShop.restaurant);
    assert.equal(allPages[0][8],'-1,25');
    assert.equal(await page.innerText('#live-page'),'2 / 2');
    // A second update during the recording must wait for the voice to finish.
    rows.unshift(payment(125,today,'19:46',2500,cafe));
    await tick(today+'T17:46:07.000Z');
    await count(6);
    await page.waitForFunction(()=>window.alertsPlayed.length>1);
    const alerts=await page.evaluate(()=>window.alertsPlayed);
    assert.equal(alerts.length,2);
    assert.ok(alerts[1].at>=alerts[0].at+alerts[0].duration);
    await payments.nth(2).click();
    await detail.waitFor({state:'visible'});
    statusDenied=true;
    await page.evaluate(()=>window.checkStatus());
    await page.waitForFunction(()=>window.greenSyncStatus?.failure==='ACCESS');
    await page.waitForSelector('#live-detail',{state:'detached'});
    assert.doesNotMatch(await page.innerText('#view'),sensitive);
    assert.equal(await panel.count(),0);
    assert.equal(await payments.count(),0);
    assert.ok(await report.isDisabled());
    statusDenied=false;
    // Reload on the orders route without a valid orders session.
    denied=true;
    const failure=page.waitForResponse(r=>r.url()===origin+'/api/orders'&&r.status()===403);
    await page.reload();
    await failure;
    await page.waitForFunction(()=>/acces|autentific|sesiun|indisponibil|nu (am|s-au|se pot)|permis/i.test(document.querySelector('#view').innerText));
    assert.equal(await payments.count(),0);
    assert.ok(await report.isDisabled());
    assert.doesNotMatch(await page.innerText('#view'),sensitive);
    await privacy(page);
    // When the server is connected the initial view should fetch operational
    // data only. Access to Stripe payment details remains demand-driven.
    configured=true;
    denied=false;
    workMode='complete';
    courierMode=2;
    const previousReads=reads;
    await page.reload();
    await page.waitForSelector('#live-operations[data-state="ready"]');
    await page.waitForSelector('#live-couriers[data-state="count"]');
    assert.equal(await activeTab.getAttribute('aria-pressed'),'true');
    assert.equal(reads,previousReads);
    assert.match(await operations.locator('.work-foot').innerText(),/294,00/);
    for(const size of (role==='admin'?[320,360,560,610,720,721,780,981,1280,1440]:[390])){
      await page.setViewportSize({width:size,height:900});
      await fits(page);
      if(process.argv.includes('--screenshots')&&[610,1440].includes(size)){
        const area=await page.locator('main').boundingBox();
        await page.screenshot({path:fileURLToPath(new URL('../tmp/work-connected-'+size+'.png',import.meta.url)),
          clip:{x:area.x-6,y:area.y-6,width:area.width+12,height:area.height+12},fullPage:true,animations:'disabled'});
      }
    }
    await stripeTab.click();
    await count(20);
    assert.equal(reads,previousReads+1);
    assert.equal(await operations.locator('[data-work-order]').count(),0);
    // Both the visibility listener and the regular timer must respect the
    // opt-in. The timer must keep working after the initial transition.
    const changeVisibility=async(hidden,expectPoll)=>{
      const before=statusReads;
      await page.evaluate(hidden=>{
        window.statusBeforeVisibility=window.greenSyncStatus;
        window.setTestHidden(hidden);
        document.dispatchEvent(new Event('visibilitychange'));
        if(hidden)window.checkStatus();
      },hidden);
      if(expectPoll){
        await page.waitForFunction(()=>window.greenSyncStatus!==window.statusBeforeVisibility);
        assert.equal(await page.evaluate(()=>window.statusInterval),15000);
      }else{
        await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
        assert.equal(statusReads,before,'Background polling requires sound on the Stripe payments view');
      }
    };
    assert.equal(await audio.getAttribute('aria-pressed'),'false');
    await changeVisibility(true,false);
    await changeVisibility(false,true);
    await audio.click();
    await page.waitForFunction(()=>document.querySelector('#live-audio').getAttribute('aria-pressed')==='true');
    await changeVisibility(true,true);
    assert.equal(await notes(),0,'Hiding the tab must not play past orders');
    // Two tabs with independently enabled audio share a browser profile.
    const other=await context.newPage();
    other.setDefaultTimeout(6000);
    other.on('pageerror',err=>errors.push(err.message));
    await other.goto(origin+'/#orders');
    await other.click('#live-payments-tab');
    await other.waitForSelector('#live-list [data-payment]');
    await other.click('#live-audio');
    await other.waitForSelector('#live-audio[aria-pressed=true]');
    await other.evaluate(()=>{
      window.statusBeforeVisibility=window.greenSyncStatus;
      window.setTestHidden(true);
      document.dispatchEvent(new Event('visibilitychange'));
    });
    // Let the visibility-triggered read finish with the old snapshot so only
    // the first tab discovers the next payment, before testing the race below.
    await other.waitForFunction(()=>window.greenSyncStatus!==window.statusBeforeVisibility);
    const hiddenRosterReads=courierReads;
    rows.unshift(payment(126,today,'19:47',1350,cafe));
    await tick(today+'T17:47:05.000Z');
    // Let playback finish and any cross-tab lock expire before testing focus.
    await page.waitForFunction(()=>document.hidden&&window.alertsPlayed[0]?.elapsed>0,null,{timeout:10000}).catch(async error=>{
      console.error(await Promise.all([page,other].map(p=>p.evaluate(()=>({
        hidden:document.hidden,alerts:window.alertsPlayed,version:window.greenSyncStatus?.syncedAt,
        audio:document.querySelector('#live-audio')?.getAttribute('aria-pressed')
      })))));
      throw error;
    });
    assert.equal(await notes(),1,'New payments must sound before returning to the tab');
    assert.equal(courierReads,hiddenRosterReads,'Only the payment feed needs background updates');
    const checkOther=async()=>{
      await other.evaluate(()=>window.checkStatus());
      await other.waitForFunction(time=>document.querySelector('#asof').textContent.includes(time),'19:'+syncedAt.slice(14,16));
    };
    const otherNotes=()=>other.evaluate(()=>window.alertsPlayed.length);
    await checkOther();
    assert.equal(await otherNotes(),0,'A slower tab must not replay a payment after the first tab finishes');
    await changeVisibility(false,true);
    await tick(today+'T17:48:05.000Z');
    await page.waitForFunction(()=>document.querySelector('#asof').textContent.includes('19:48'));
    assert.match(await payments.first().innerText(),/13,50/);
    assert.equal(await notes(),1,'Returning to the tab and syncing again must not replay a payment');
    // Race a foreground and a background poll on a new version.
    rows.unshift(payment(127,today,'19:49',1650,cafe));
    syncedAt=today+'T17:49:05.000Z';
    await Promise.all([tick(syncedAt),checkOther()]);
    await page.waitForFunction(()=>document.querySelector('#asof').textContent.includes('19:49'));
    await Promise.all([page,other].map(p=>p.evaluate(()=>navigator.locks.query())));
    assert.equal(await notes()+await otherNotes(),2,'Exactly one additional alert across both tabs');
    await other.close();
    await activeTab.click();
    await page.waitForSelector('#live-operations[data-state="ready"]');
    assert.ok(await audio.isVisible()&&await report.isHidden());
    const beforeWorkPayment=await notes();
    await changeVisibility(true,true);
    rows.unshift(payment(128,today,'19:50',2400,cafe));
    await tick(today+'T17:50:05.000Z');
    await page.waitForFunction(n=>window.alertsPlayed.length>n,beforeWorkPayment);
    assert.equal(await notes(),beforeWorkPayment+1,'A new payment sounds while viewing deliveries in the background');
    await changeVisibility(false,true);
    await stripeTab.click();
    await count(20);
    assert.equal(await notes(),beforeWorkPayment+1,'Switching views must not replay the payment');
    await page.reload();
    await page.waitForSelector('#live-operations[data-state="ready"]');
    await audio.click();
    await page.waitForSelector('#live-audio[aria-pressed=true]');
    assert.equal(await notes(),0,'Starting on deliveries does not announce past orders');
    rows.unshift(payment(129,today,'19:51',2100,cafe));
    await tick(today+'T17:51:05.000Z');
    await page.waitForFunction(()=>window.alertsPlayed.length===1);
    await audio.click();
    const preview=page.locator('#live-sound-test');
    assert.ok(await preview.isHidden());
    await audio.click();
    await preview.waitFor();
    const nPayments=rows.length,beforePreview=reads;
    await preview.click();
    await page.waitForFunction(()=>window.alertsPlayed[1]?.elapsed>5,null,{timeout:10000});
    assert.equal(rows.length,nPayments);
    assert.equal(reads,beforePreview,'Preview only plays the already decoded local sound');
    assert.equal(await audio.getAttribute('aria-pressed'),'true');
    await stripeTab.click();
    for(const size of [320,375,390,412,721,981,1060,1440]){
      await page.setViewportSize({width:size,height:900});
      await fits(page);
    }
    await audio.click();
    await changeVisibility(true,false);
    assert.deepEqual(errors,[]);
    await context.close();
    console.log('OK · Comenzi LIVE',role,width);
  }
}finally{await browser.close()}
