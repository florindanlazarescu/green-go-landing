// Run node cloud/prepare.mjs first. All data and HTTP responses are synthetic.
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {mkdirSync,readFileSync} from 'node:fs';
import {createRequire,registerHooks} from 'node:module';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {validate} from '../report.mjs';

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

// Revenue share, refunded fraction and order count deliberately sort differently.
const merchants=['Grădina cu Măsline','Pizzeria 27','Café Lin','La Nuc','Brutăria din Parc'];
const rows=[];
function add(day,index,n,price,app,fees,refunds=0,appBack=0){
  const d='2026-03-'+String(day).padStart(2,'0');
  rows.push({d,key:'demo-'+index,name:merchants[index],orders:n,n,unverified:0,
    gross:n*price,fees,refunds,ref_n:refunds?1:0,app,appBack,net:app-appBack-fees,missing:0});
}
[8,5,4,2,1].forEach((n,i)=>add(i+1,i,n,9000,n*800,n*200));
add(8,0,3,6700,2010,354,5200,520);
add(8,1,1,10000,1000,250);
add(9,1,4,10000,4000,1000);
add(9,2,2,7600,1520,272);
add(10,0,2,6700,1340,236);
add(11,3,2,9000,1800,800);
add(12,2,3,7600,2280,408,1200,120);
add(13,0,5,6700,3350,590);
add(13,4,1,10000,1200,200);
add(14,1,3,10000,3000,750);
add(15,1,1,12500,1250,250);
const days=[...new Set(rows.map(r=>r.d))].map(d=>{
  const same=rows.filter(r=>r.d===d);
  const sum=k=>same.reduce((acc,r)=>acc+r[k],0);
  const n=sum('n'),gross=sum('gross');
  const byPrice=band=>same.filter(r=>band(r.gross/r.n)).reduce((acc,r)=>acc+r.n,0);
  return {d,currency:'ron',n,gross,hours:'12:'+n+':'+gross,fees:sum('fees'),
    refunds:sum('refunds'),ref_n:sum('ref_n'),s1:0,s2:byPrice(p=>p<10000),
    s3:byPrice(p=>p>=10000),s4:0,failed:0,other_n:0,disputed_n:0,identified_n:0,missing:0};
});
const base={end:'2026-03-14',partialDay:'2026-03-15',days,contacts:[],
  refreshed:'2026-03-15T12:15:00.000Z',syncedAt:'2026-03-15T12:15:05.000Z'};
validate(base);
const fixture={...base,restaurants:{asOf:'2026-03-15T09:00:00.000Z',rows}};
const origin='https://green-go.invalid';
const out=new URL('../tmp/',import.meta.url);
const shots=process.argv.includes('--screenshots');
if(shots)mkdirSync(out,{recursive:true});
const screenshot=async (page,tag)=>{
  if(!shots)return;
  await page.screenshot({path:fileURLToPath(new URL('restaurants-'+tag+'.png',out)),
    fullPage:true,animations:'disabled'});
};
async function fits(page){
  await page.evaluate(()=>document.fonts.ready);
  const size=await page.evaluate(()=>[innerWidth,document.documentElement.scrollWidth]);
  assert.ok(size[1]<=size[0]+1,'Page overflow at '+size.join(' / '));
  assert.doesNotMatch(await page.innerText('#view'),/NaN|undefined|Infinity/);
}
async function downloadCSV(page){
  const [file]=await Promise.all([page.waitForEvent('download'),page.click('#export')]);
  assert.match(file.suggestedFilename(),/2026-03-08_2026-03-14.*\.csv$/);
  const csv=readFileSync(await file.path(),'utf8');
  await file.delete();
  assert.ok(csv.startsWith('\uFEFF'));
  assert.doesNotMatch(csv,/demo-\d/);
  return csv;
}

const browser=await chromium.launch({channel:'chrome',headless:true});
try{
  for(const [width,role] of [[1440,'admin'],[390,'partner']]){
    const page=await browser.newPage({viewport:{width,height:900},timezoneId:'UTC',serviceWorkers:'block'});
    const errors=[];
    page.setDefaultTimeout(5000);
    page.on('pageerror',e=>errors.push(e.message));
    page.on('console',msg=>{if(msg.type()==='error')errors.push(msg.text())});
    await page.clock.setFixedTime(new Date('2026-03-15T12:17:00Z'));
    await page.addInitScript(()=>{
      const interval=window.setInterval.bind(window);
      window.setInterval=(cb,ms,...rest)=>{
        if(ms===15000||ms===90000){window.checkStatus=cb;return 0}
        return interval(cb,ms,...rest);
      };
    });
    let snapshot=fixture;
    await page.route('**/*',async route=>{
      const req=route.request(), url=new URL(req.url());
      if(url.origin===origin&&req.method()==='GET'){
        if(url.pathname==='/'){
          const nonce=randomBytes(16).toString('base64');
          return route.fulfill({contentType:'text/html; charset=utf-8',headers:{
            'Content-Security-Policy':"default-src 'none'; script-src 'nonce-"+nonce+"'; style-src 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'self'",
            'Cache-Control':'private, no-store'
          },body:render(snapshot,nonce,true,role)});
        }
        if(url.pathname==='/api/status')return route.fulfill({json:{
          mode:'live',syncedAt:snapshot.syncedAt,running:false,restaurantVersion:snapshot.restaurants?.asOf
        }});
        if(url.pathname.startsWith('/assets/')){
          const file=new URL('../cloud/public'+url.pathname,import.meta.url);
          return route.fulfill({body:readFileSync(file),contentType:url.pathname.endsWith('.png')?'image/png':'font/woff2'});
        }
        if(url.pathname==='/favicon.ico')return route.fulfill({status:204});
      }
      errors.push(req.method()+' '+url.pathname);
      return route.abort();
    });
    const open=async data=>{
      snapshot=data;
      assert.equal(page.url(),origin+'/#restaurants');
      await page.reload();
      await page.waitForSelector('[data-page="restaurants"][aria-current="page"]');
      await fits(page);
    };
    await page.goto(origin);
    assert.deepEqual(await page.locator('nav [data-page]').allTextContents(),
      ['Rezumat','Comenzi LIVE','Plăți','Clienți','Restaurante','Activitate','Previziuni']);
    const marks=selector=>page.locator(selector).evaluateAll(nodes=>nodes.map(el=>el.classList[1]));
    assert.deepEqual(await marks('nav svg.gg-icon'),['gg-live','gg-restaurant','gg-grid','gg-chart']);
    await page.click('[data-page="activity"] svg');
    assert.deepEqual(await marks('.activity-head .gg-mark'),['gg-card','gg-wallet']);
    assert.deepEqual(await marks('.activity-peak .gg-mark'),['gg-time']);
    assert.deepEqual(await marks('.orders h2 .gg-mark'),role==='admin'?['gg-bike']:[]);
    await fits(page);
    await screenshot(page,'activity-'+width);
    await page.click('[data-time="gross"] svg');
    assert.equal(await page.getAttribute('[data-time="gross"]','aria-pressed'),'true');
    await fits(page);
    await page.click('[data-page="restaurants"]');
    assert.equal(await page.innerText('#page-title'),'Restaurante');
    assert.deepEqual(await marks('.restaurants .k-title .gg-mark'),['gg-wallet','gg-bag','gg-tot','gg-coins']);
    assert.equal(await page.locator('#refresh').count(),role==='admin'?1:0);
    await fits(page);
    await screenshot(page,String(width));
    if(width>860){
      for(const size of [1390,1321,1280,1181,1180,1080,1024,861,850,768,621,540,390,371,320,width]){
        await page.setViewportSize({width:size,height:900});
        await fits(page);
        assert.ok(await page.locator('[data-page="restaurants"]').isVisible());
        const hidden=await page.locator('nav [data-page]').evaluateAll(buttons=>buttons.filter(button=>{
          const icon=button.querySelector('svg');
          return !icon?.getBoundingClientRect().width || !icon.getBBox().width ||
            button.scrollWidth>button.clientWidth+1 || button.scrollHeight>button.clientHeight+1;
        }).map(el=>el.dataset.page));
        assert.deepEqual(hidden,[],'Navigation clipping at '+size);
      }
    }
    const metric=async id=>(await page.innerText('#r-'+id)).replace(/\s+/g,' ');
    assert.equal(await metric('net'),'160,00 lei');
    assert.equal(await metric('orders'),'26');
    assert.equal(await metric('gross'),'2.130,00 lei');
    assert.equal(await metric('perOrder'),'6,15 lei');
    const share=page.locator('#restaurant-share [data-r-share="demo-1"]');
    assert.match(await share.innerText(),/37,5%/);
    const chart=page.locator('#restaurant-trend');
    const select=page.locator('#restaurant-select');
    assert.equal(await chart.getAttribute('data-start'),'2026-03-08');
    assert.equal(await chart.getAttribute('data-end'),'2026-03-14');
    const compare=page.locator('#restaurant-compare');
    assert.equal(await compare.getAttribute('aria-pressed'),'true');
    assert.equal(await page.locator('.r-line.r-before').count(),1);
    assert.match(await page.locator('#r-net + .k-bottom').innerText(),/120,00/);
    await compare.click();
    assert.equal(await compare.getAttribute('aria-pressed'),'false');
    assert.equal(await page.locator('.r-line.r-before,#restaurant-ranking td small').count(),0);
    await compare.click();
    await select.selectOption('demo-1');
    assert.equal(await select.inputValue(),'demo-1');
    await chart.press('Home');
    const first=await page.innerText('#r-day');
    assert.match(first,/8 mar\. 2026 · 1 comandă/);
    await chart.press('End');
    assert.match(await page.innerText('#r-day'),/14 mar\. 2026 · 3 comenzi/);
    await share.click();
    assert.equal(await select.inputValue(),'');
    if(width>860){
      const ranked=page.locator('#restaurant-ranking tbody tr');
      assert.equal(await ranked.count(),5);
      const top=k=>ranked.first().locator('[data-r-value="'+k+'"] > b').innerText();
      assert.equal(await top('name'),merchants[0]);
      assert.match(await top('net'),/50,00/);
      assert.match(await top('rate'),/10,0%/);
      assert.match(await top('commission'),/61,80/);
      assert.match(await top('perOrder'),/5,00/);
      for(const field of ['gross','refunds','rate','commission','fees','net','perOrder','name','orders']){
        const heading=page.locator('th').filter({has:page.locator('[data-r-sort="'+field+'"]')});
        await heading.locator('button').click();
        const sort=await heading.getAttribute('aria-sort');
        assert.ok(['ascending','descending'].includes(sort));
        if(field==='net')assert.equal(await top('name'),merchants[1]);
        if(field==='rate')assert.equal(await top('name'),merchants[2]);
        if(field==='orders')assert.equal(await top('name'),merchants[0]);
        await heading.locator('button').click();
        assert.equal(await heading.getAttribute('aria-sort'),sort==='descending'?'ascending':'descending');
      }
    }else{
      const top=page.locator('.r-mobile details').first();
      assert.ok((await top.innerText()).includes(merchants[0]));
      await page.selectOption('#restaurant-sort','net');
      await page.selectOption('#restaurant-direction','-1');
      assert.ok((await top.innerText()).includes(merchants[1]));
      if(!await top.evaluate(el=>el.open))await top.locator('summary').click();
      assert.match(await top.innerText(),/60,00/);
      await fits(page);
      await screenshot(page,'mobile-details');
    }
    const csv=await downloadCSV(page);
    for(const name of merchants)assert.ok(csv.includes(name));
    assert.ok(csv.includes('Anterior de la'));
    assert.match(csv,/"Grădina cu Măsline";2026-03-08;2026-03-14;10;670,00;52,00;10,00;61,80;11,80;5,00;50,00;31,25/);
    assert.match(csv,/"Total";2026-03-08;2026-03-14;26;2130,00;64,00;7,69;208,60;48,60;6,15;160,00;100,00/);
    await select.selectOption('demo-2');
    snapshot={...fixture,syncedAt:'2026-03-15T12:16:02.000Z'};
    await Promise.all([page.waitForNavigation(),page.evaluate(()=>window.checkStatus())]);
    await page.waitForSelector('#restaurant-select');
    assert.equal(await select.inputValue(),'demo-2');
    assert.equal(await metric('net'),'160,00 lei');
    // The SQL book may become current after the last payment sync has finished.
    // A book-only change must publish reconciled figures without a manual refresh.
    snapshot=structuredClone(snapshot);
    snapshot.restaurants.asOf='2026-03-15T10:00:00.000Z';
    Object.assign(snapshot.restaurants.rows.at(-2),{app:3100,net:2350});
    await page.waitForFunction(()=>window.greenSyncStatus?.mode==='live');
    await Promise.all([page.waitForNavigation(),page.evaluate(()=>window.checkStatus())]);
    await page.waitForSelector('#restaurant-select');
    assert.equal(await select.inputValue(),'demo-2');
    assert.equal(await metric('net'),'161,00 lei');
    await page.click('#range');
    await page.click('[data-days="today"]');
    assert.equal(await metric('orders'),'1');
    assert.equal(await metric('net'),'10,00 lei');
    assert.ok(!await compare.isVisible()||await compare.isDisabled());
    await fits(page);
    const injected=structuredClone(fixture);
    const name='=1+2;"Rău"</script><img src=x onerror=alert(1)>';
    for(const row of injected.restaurants.rows)if(row.key==='demo-0')row.name=name;
    await open(injected);
    assert.equal(await page.locator('.restaurants img,.restaurants script').count(),0);
    assert.ok((await page.textContent('.restaurants')).includes(name));
    const safe=await downloadCSV(page);
    assert.doesNotMatch(safe,/(?:^|;)"?=1\+2/m);
    assert.match(safe,/"'=1\+2;""Rău""/);
    const incomplete=structuredClone(fixture);
    Object.assign(incomplete.restaurants.rows.at(-2),{appBack:null,net:null,missing:1,orders:2,unverified:1});
    await open(incomplete);
    assert.equal(await metric('net'),'—');
    assert.equal(await metric('orders'),'25');
    assert.equal(await metric('perOrder'),'—');
    assert.match(await page.innerText('.restaurants'),/fără cod de comandă/);
    const loss=structuredClone(fixture);
    Object.assign(loss.restaurants.rows.at(-3),{app:125,net:-75});
    await open(loss);
    assert.equal(await metric('net'),'149,25 lei');
    assert.match(await page.locator('#restaurant-share [data-r-share="demo-4"]').innerText(),/[-−]0,75/);
    await page.click('#range');
    await page.fill('#from','2026-03-06');
    await page.fill('#to','2026-03-07');
    await page.click('#apply');
    assert.match(await page.innerText('#view'),/Nu există plăți/);
    const closed=structuredClone(fixture);
    Object.assign(closed.restaurants.rows[0],{key:'demo-closed',name:'Bistro din Centru'});
    await open(closed);
    assert.equal(await metric('orders'),'26');
    assert.equal(await page.locator('#restaurant-select option[value="demo-closed"]').count(),1);
    await compare.click();
    assert.equal(await page.locator('#restaurant-select option[value="demo-closed"]').count(),0);
    await open(base);
    assert.equal(await page.locator('#r-net').count(),0);
    assert.ok((await page.innerText('#view')).trim().length>0);
    assert.deepEqual(errors,[]);
    await page.close();
    console.log('OK · Restaurante',width,role);
  }
}finally{await browser.close()}
