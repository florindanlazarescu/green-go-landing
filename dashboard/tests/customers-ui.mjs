// Run node cloud/prepare.mjs before this test. Synthetic orders only. No outbound traffic.
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {mkdirSync,readFileSync} from 'node:fs';
import {createRequire,registerHooks} from 'node:module';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {directReport} from '../cloud/direct.mjs';
import {customerReport} from '../cloud/customers.mjs';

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

const origin='https://green-go.invalid',syncedAt='2026-12-23T17:43:00.000Z';
const bistro='Bistro & Grădină',cafe='Patiseria din Greenfield';
const names=['Ioana Popescu','Radu Mironescu','Elena Dumitru','Andrei Dumitrache','Violeta Georgescu'];
const key=i=>i.toString(16).padStart(32,'0');
function payment(i,day,user,restaurant,amount,refund,net){
  return {id:key(i),created:Date.parse(day+'T14:00:00+02:00')/1000,day,
    client:names[user],email:'client'+user+'@example.invalid',customerKey:key(100+user),
    order:'GG-'+(800+i),orderKey:key(200+i),restaurantKey:'r-'+(restaurant===bistro?'1':'2').repeat(16),
    restaurant,amount,refund,net,settled:true,disputed:false};
}
// Two customers paid twice last week. Only one made two retained orders.
const rows=[
  payment(7,'2026-12-23',4,cafe,1900,0,90),
  payment(6,'2026-12-22',0,bistro,8500,1000,620),
  payment(5,'2026-12-21',1,cafe,2000,2000,-100),
  payment(4,'2026-12-20',1,cafe,2000,0,100),
  payment(3,'2026-12-16',0,cafe,4500,0,320),
  payment(2,'2026-12-08',2,bistro,2800,0,180), // 14 days ago
  ...Array.from({length:3},(_,i)=>payment(8+i,'2026-12-0'+(7-i),2,bistro,2800,0,180)),
  payment(1,'2026-11-22',3,bistro,7500,0,650), // 30 days ago
  ...Array.from({length:9},(_,i)=>payment(11+i,'2026-11-'+(21-i),3,bistro,7500,0,650))
];
const data=rows.map(r=>({
  object:'charge',id:'ch_'+r.id,currency:'ron',livemode:true,status:'succeeded',captured:true,
  created:r.created,amount:r.amount,amount_refunded:r.refund,disputed:false,
  customer:{object:'customer',livemode:true,email:r.email},
  balance_transaction:{object:'balance_transaction',currency:'ron',amount:r.amount,fee:100}
}));
const snapshot=await directReport(['rk','live','mock'].join('_'),Date.parse(syncedAt),
  async()=>Response.json({object:'list',url:'/v1/charges',has_more:false,data}));
snapshot.syncedAt=syncedAt;
snapshot.restaurants={asOf:'2026-12-23T10:00:00.000Z',rows:[]};

const sensitive=/example\.invalid|Popescu|Mironescu|Dumitru|Dumitrache|Georgescu|GG-8\d{2}|0{28}[0-9a-f]{4}/;
const personal=/\b(?:Ioana|Radu|Elena|Andrei|Violeta)\b/i;
async function fits(page){
  await page.evaluate(()=>document.fonts.ready);
  const width=await page.evaluate(()=>{
    const dialog=document.querySelector('dialog[open]');
    return [document.documentElement.scrollWidth-innerWidth,dialog?dialog.scrollWidth-dialog.clientWidth:0];
  });
  assert.ok(width.every(v=>v<=1),'Unexpected horizontal overflow '+width);
  const content=await page.innerText('#view');
  assert.doesNotMatch(content,/NaN|undefined|Infinity/);
  assert.doesNotMatch(content,sensitive);
}
async function privateState(page){
  const state=await page.evaluate(()=>JSON.stringify([localStorage,sessionStorage,location.href]));
  assert.doesNotMatch(state,sensitive);
  assert.doesNotMatch(state,personal);
}
async function screenshot(page,width,profile=false){
  if(!process.argv.includes('--screenshots'))return;
  const out=new URL('../tmp/',import.meta.url);
  mkdirSync(out,{recursive:true});
  const file='clients-'+(profile?'profile-':'')+width+'.png';
  await page.screenshot({path:fileURLToPath(new URL(file,out)),fullPage:!profile,animations:'disabled'});
  if(!profile)await page.locator('.ci-groups').screenshot({
    path:fileURLToPath(new URL('clients-segments-'+width+'.png',out)),animations:'disabled'
  });
}
async function aggregateCSV(page,button){
  const [file]=await Promise.all([page.waitForEvent('download'),page.click(button)]);
  assert.match(file.suggestedFilename(),/_2026-12-16_2026-12-22\.csv$/);
  const csv=readFileSync(await file.path(),'utf8');
  await file.delete();
  assert.ok(csv.startsWith('\uFEFF')&&csv.includes('2026-12-22'));
  assert.doesNotMatch(csv,sensitive);
  assert.doesNotMatch(csv,personal);
  assert.doesNotMatch(csv,/undefined|NaN/);
  const [header,...data]=csv.slice(1).trimEnd().split(/\r?\n/).map(line=>line.split(';'));
  assert.equal(data.length,button==='#export'?7:1);
  for(const row of data)assert.equal(row.length,header.length);
  return Object.fromEntries(header.map((label,i)=>[label,data[0][i]]));
}

const browser=await chromium.launch({channel:'chrome',headless:true});
try{
  for(const [role,width] of [['admin',1440],['partner',390]]){
    const page=await browser.newPage({viewport:{width,height:900},timezoneId:width===390?'Asia/Tokyo':'UTC',serviceWorkers:'block'});
    const errors=[],requests=[];
    let unavailable=false,denied;
    page.setDefaultTimeout(7500);
    page.on('pageerror',err=>errors.push(err.message));
    page.on('console',msg=>{
      if(msg.type()==='error'&&!(unavailable&&msg.text().includes('503'))&&
        !(denied&&msg.text().includes('403')))errors.push(msg.text());
      if(sensitive.test(msg.text())||personal.test(msg.text()))errors.push('Private information in console');
    });
    await page.clock.setFixedTime(new Date(syncedAt));
    await page.addInitScript(()=>{
      const interval=window.setInterval.bind(window);
      window.setInterval=(cb,ms,...rest)=>{
        if(ms===15000||ms===90000){window.checkStatus=cb;return 0}
        return interval(cb,ms,...rest);
      };
    });
    await page.route('**/*',async route=>{
      const req=route.request(),url=new URL(req.url());
      if(url.origin===origin&&req.method()==='GET'){
        if(url.pathname==='/api/customers'){
          const a=url.searchParams.get('from'),b=url.searchParams.get('to');
          requests.push([a,b]);
          if(req.headers()['x-green-go']!=='1'||url.searchParams.size!==2)errors.push('Invalid customer request');
          if(unavailable)return route.fulfill({status:503,body:'Acces indisponibil.'});
          const json={syncedAt,refreshed:syncedAt,restaurantVersion:snapshot.restaurants.asOf,report:customerReport(rows,a,b)};
          if(sensitive.test(JSON.stringify(json)))errors.push('Raw personal details or keys in report');
          return route.fulfill({headers:{'Cache-Control':'private, no-store'},json});
        }
        if(url.pathname==='/'){
          const nonce=randomBytes(16).toString('base64');
          const body=render(snapshot,nonce,true,role);
          if(sensitive.test(body)||personal.test(body))errors.push('Personal information in dashboard HTML');
          return route.fulfill({contentType:'text/html; charset=utf-8',headers:{
            'Content-Security-Policy':"default-src 'none'; script-src 'nonce-"+nonce+"'; style-src 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'self'",
            'Cache-Control':'private, no-store'
          },body});
        }
        if(url.pathname==='/api/status'){
          if(denied){
            await denied;
            return route.fulfill({status:403,body:''});
          }
          return route.fulfill({json:{mode:'live',running:false,syncedAt,restaurantVersion:snapshot.restaurants.asOf}});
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

    const clients=page.locator('#ci-list [data-ci-client]'),dialog=page.locator('#ci-dialog');
    const select=async(id,value)=>page.selectOption('#ci-'+id,value);
    const waitForClients=async n=>page.waitForFunction(n=>document.querySelectorAll('#ci-list [data-ci-client]').length===n,n);
    const search=page.locator('#ci-search');
    await page.goto(origin);
    await page.waitForFunction(()=>window.greenSyncStatus?.mode==='live');
    await page.click('[data-page="payments"]');
    assert.equal(requests.length,0);
    await page.click('[data-page="customers"]');
    await waitForClients(2);
    assert.deepEqual(requests,[['2026-12-16','2026-12-22']]);
    assert.match(await page.innerText('#ci-active'),/\b2\b/);
    assert.match(await page.innerText('#ci-rate'),/50,0%/);
    assert.match(await page.innerText('.customer-stats'),/100,0%/);
    assert.doesNotMatch(await page.innerText('#customer-insights'),/Violeta/);
    assert.deepEqual(await page.locator('.ci-week strong').allTextContents(),['1 / 1','0 / 2']);
    const tiles=page.locator('.ci-groups button');
    const positions=await tiles.evaluateAll(buttons=>buttons.map(b=>[b.offsetLeft,b.offsetTop]));
    assert.equal(positions.length,6);
    for(let i=0;i<6;i+=2){
      assert.equal(positions[i][1],positions[i+1][1]);
      assert.ok(positions[i][0]<positions[i+1][0]);
      if(i)assert.ok(positions[i][1]>positions[i-2][1]);
    }
    assert.deepEqual(await page.locator('.ci-share small').allTextContents(),Array(4).fill('25,0%'));
    assert.deepEqual(await page.locator('.ci-groups strong').allTextContents(),Array(6).fill('1'));
    await fits(page);
    await screenshot(page,width);
    await aggregateCSV(page,'#export');
    const csv=await aggregateCSV(page,'#customer-summary');
    assert.equal(csv['Recurență la comenzi (%)'],'50,0');
    assert.equal(csv['Clienți cu 2+ comenzi'],'1');
    assert.equal(csv['Clienți la 2+ restaurante'],'1');
    assert.equal(csv['Rambursate integral'],'1');

    await search.fill('ioanA');
    await waitForClients(1);
    assert.match(await clients.first().innerText(),/Ioana P\./);
    await clients.first().click();
    await dialog.waitFor({state:'visible'});
    const profile=await dialog.innerText();
    assert.ok(await dialog.locator('.gg-mark.gg-loop').isVisible());
    for(const value of ['Ioana P.','130,00','120,00','9,40','6,0 zile',bistro,cafe])
      assert.ok(profile.includes(value),'Missing in profile '+value);
    await fits(page);
    await screenshot(page,width,true);
    await privateState(page);
    await page.keyboard.press('Escape');
    await dialog.waitFor({state:'hidden'});
    await search.fill('gradina');
    await waitForClients(1);
    assert.match(await clients.first().innerText(),/Ioana P\./);
    await search.fill('');
    await waitForClients(2);
    await select('segment','new');
    await waitForClients(1);
    assert.match(await clients.first().innerText(),/Radu M\./);
    await select('segment','repeat');
    await waitForClients(1);
    assert.match(await clients.first().innerText(),/Ioana P\./);
    await select('segment','vip');
    await waitForClients(0);
    await select('segment','all');
    await page.check('#ci-multi');
    await waitForClients(1);
    assert.match(await clients.first().innerText(),/Ioana P\./);
    await page.uncheck('#ci-multi');
    await select('recency','risk');
    await waitForClients(1);
    assert.equal(await page.inputValue('#ci-period'),'history');
    assert.match(await clients.first().innerText(),/Elena D\./);
    await select('recency','inactive');
    await waitForClients(1);
    assert.match(await clients.first().innerText(),/Andrei D\./);
    await select('recency','all');
    await waitForClients(4);
    await select('sort','gap');
    assert.match(await clients.first().innerText(),/Andrei D\./);
    for(const [filter,id,mark,name] of [
      ['group','new','user','Radu M.'],['group','repeat','loop','Ioana P.'],
      ['group','loyal','star','Elena D.'],['group','vip','gem','Andrei D.'],
      ['age','risk','hour','Elena D.'],['age','inactive','pause','Andrei D.']
    ]){
      const tile=page.locator('[data-ci-'+filter+'="'+id+'"]');
      const symbol='.gg-mark.gg-'+mark+'[aria-hidden="true"]';
      const glyph=tile.locator(symbol+' svg.gg-icon');
      assert.ok(await glyph.isVisible(),mark);
      if(id==='vip')await tile.press('Enter');
      else await glyph.click();
      await waitForClients(1);
      assert.equal(await page.inputValue('#ci-period'),'history');
      assert.equal(await page.inputValue(filter==='age'?'#ci-recency':'#ci-segment'),id);
      assert.ok((await clients.first().innerText()).includes(name));
      assert.ok(await clients.first().locator(symbol).isVisible());
      if(filter==='age'){
        await clients.first().click();
        await dialog.waitFor({state:'visible'});
        assert.ok(await dialog.locator(symbol).isVisible());
        await fits(page);
        await page.keyboard.press('Escape');
        await dialog.waitFor({state:'hidden'});
      }
    }
    await page.click('#ci-reset');
    await waitForClients(2);
    await fits(page);
    assert.equal(requests.length,1,'Local filters should reuse the private report');
    await search.fill('Radu');
    await waitForClients(1);
    await page.click('[data-page="overview"]');
    assert.equal(await page.locator('#customer-insights,#ci-dialog,#ci-search').count(),0);
    assert.doesNotMatch(await page.innerText('#view'),personal);
    await privateState(page);
    assert.equal(requests.length,1);

    unavailable=true;
    await page.click('[data-page="customers"]');
    await page.waitForSelector('#ci-retry');
    assert.equal(await clients.count(),0);
    assert.doesNotMatch(await page.innerText('#view'),personal);
    assert.ok(await page.isVisible('.customer-stats'));
    const fallback=await aggregateCSV(page,'#customer-summary');
    assert.equal(fallback['Analiză comenzi'],'Indisponibil');
    assert.equal(fallback['Recurență la comenzi (%)'],'');
    unavailable=false;
    await page.click('#ci-retry');
    await waitForClients(2);
    assert.equal(await search.inputValue(),'');
    await page.click('#range');
    await page.click('[data-days="today"]');
    await waitForClients(1);
    assert.deepEqual(requests.at(-1),['2026-12-23','2026-12-23']);
    assert.match(await clients.first().innerText(),/Violeta G\./);
    await fits(page);
    await privateState(page);

    // Let an already-started status check expire while a profile is open.
    let release;
    denied=new Promise(resolve=>{release=resolve});
    await Promise.all([page.waitForRequest(origin+'/api/status'),page.evaluate(()=>window.checkStatus())]);
    await clients.first().click();
    await dialog.waitFor({state:'visible'});
    release();
    await page.waitForSelector('#ci-relogin');
    assert.equal(await dialog.count(),0);
    assert.equal(await clients.count(),0);
    assert.doesNotMatch(await page.innerText('#view'),personal);
    assert.ok(await page.isVisible('.customer-stats'));
    await privateState(page);
    assert.deepEqual(errors,[]);
    await page.close();
    console.log('OK · Clienți',role,width);
  }
}finally{await browser.close()}
