// Run node cloud/prepare.mjs before this test. All requests are intercepted in Playwright.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire,registerHooks} from 'node:module';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {randomBytes} from 'node:crypto';
const require=createRequire(import.meta.url);
const {chromium}=require(require.resolve('playwright',{paths:[process.cwd(),join(homedir(),'.cache/codex-runtimes/codex-primary-runtime/dependencies/node')]}));
const hooks=registerHooks({load(url,ctx,next){
  if(url.endsWith('/generated/page.txt'))return {format:'module',source:'export default '+JSON.stringify(readFileSync(new URL(url),'utf8')),shortCircuit:true};
  return next(url,ctx);
}});
const {render}=await import('../cloud/render.mjs');
hooks.deregister();
const day={d:'2026-03-19',gross:500,n:1,fees:31,s1:1,hours:'12:1:500'};
const old={end:day.d,days:[{...day,d:'2026-03-01'},day],contacts:[],refreshed:'2026-03-20T03:00:00Z',syncedAt:'2026-03-20T04:00:00Z'};
const fresh={...old,syncedAt:'2026-03-20T07:30:00Z'};
const sample=(d,n,gross)=>({d,n,gross,fees:31*n,s1:n,hours:`12:${n}:${gross}`});
// 29 March lasts 23 hours in Bucharest. March 30 starts at 21:00 UTC.
const partial={
  end:'2026-03-28',partialDay:'2026-03-29',contacts:[],
  refreshed:'2026-03-29T19:00:00Z',syncedAt:'2026-03-29T20:50:00Z',
  days:[sample('2026-03-01',1,500),sample('2026-03-15',3,1500),
    sample('2026-03-22',2,1000),sample('2026-03-28',1,500),sample('2026-03-29',4,2685)]
};
const legacy={...partial,days:partial.days.slice(0,-1)};
delete legacy.partialDay;
const origin='https://green-go.invalid';
assert.throws(()=>render(old,'">',true));
assert.ok(!render({...old,days:[{...day,d:'</script><img src=x>'}]},'nonce',true).includes('</script><img'));
for(const role of ['partner',undefined,'ADMIN','unrecognized']){
  const html=render({...old,email:'hidden@example.invalid'},'nonce',true,role);
  assert.doesNotMatch(html,/id="refresh"|Apasă „Actualizează”|butonul Actualizează|hidden@example/);
}
const browser=await chromium.launch({channel:'chrome',headless:true});
try {
  for (const width of [1440,390]){
    const page=await browser.newPage({viewport:{width,height:900},timezoneId:width===390?'UTC':'Europe/Bucharest'});
    page.setDefaultTimeout(7500);
    const errors=[];
    page.on('pageerror',err=>errors.push(err.message));
    page.on('console',msg=>{if(msg.type()==='error')errors.push(msg.text())});
    let enabled=true, snapshot=old, posts=0, polling=false, role='admin',statuses=0;
    // Install the clock before the poll interceptor so the latter survives navigation.
    await page.clock.setFixedTime(new Date('2026-03-29T20:59:59Z'));
    await page.addInitScript(()=>{
      const interval=window.setInterval.bind(window);
      window.setInterval=(cb,ms,...rest)=>{
        if(ms===90000){window.checkStatus=cb;return 0}
        return interval(cb,ms,...rest);
      };
    });
    await page.route('**/*',async route=>{
      const req=route.request(), url=new URL(req.url());
      if(url.origin!==origin)throw new Error('Unexpected request '+url.origin);
      if(url.pathname==='/'){
        const nonce=randomBytes(16).toString('base64');
        return route.fulfill({contentType:'text/html; charset=utf-8',headers:{
          'Content-Security-Policy':`default-src 'none'; script-src 'nonce-${nonce}'; connect-src 'self'; style-src 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:`,
          'Cache-Control':'private, no-store'
        },body:render(snapshot,nonce,enabled,role)});
      }
      if(url.pathname.startsWith('/assets/')){
        const file=new URL('../cloud/public'+url.pathname,import.meta.url);
        return route.fulfill({body:readFileSync(file),contentType:url.pathname.endsWith('.png')?'image/png':'font/woff2'});
      }
      if(url.pathname==='/api/refresh'){
        assert.equal(req.method(),'POST');
        assert.equal(req.headers()['x-green-go'],'1');
        posts++;
        polling=true;
        return route.fulfill({status:202,json:{running:true}});
      }
      if(url.pathname==='/api/status'){
        assert.equal(req.method(),'GET');
        statuses++;
        if(polling){snapshot=fresh;polling=false}
        const history=role==='admin'?[{trigger:'hourly',ended:old.syncedAt,failure:'INCOMPLETE',affectedDay:day.d,retried:true}]:undefined;
        return route.fulfill({json:{running:false,syncedAt:snapshot?.syncedAt,history}});
      }
      return route.fulfill({status:204});
    });
    const check=async()=>{
      await page.goto(origin);
      await page.evaluate(()=>document.fonts.ready);
      assert.equal(await page.locator('.logout').getAttribute('href'),'/cdn-cgi/access/logout');
      assert.ok(await page.locator('.logout').isVisible());
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    };
    await check();
    assert.equal(await page.innerText('#count'),'1');
    assert.equal(await page.innerText('#gross'),'5,00 lei');
    await page.click('#range');
    await page.click('[data-days="14"]');
    await page.click('#source');
    assert.ok(!(await page.innerText('#details')).includes('Codex'));
    assert.match(await page.innerText('#details'),/12:00 până la 22:00 inclusiv/);
    await page.click('#sync-history summary');
    assert.match(await page.innerText('#sync-history'),/Zi afectată · 19 mar\. 2026/);
    assert.equal(await page.getAttribute('#sync-history a','href'),'/api/snapshot');
    assert.match(await page.innerText('#report-status'),/mâine, 12:00/);
    await page.click('#about .close');
    await page.click('#refresh');
    await page.waitForFunction(()=>document.querySelector('#synced').textContent.includes('09:30'));
    assert.equal(await page.innerText('#range-text'),'Ultimele 14 zile');
    assert.equal(posts,1);
    enabled=false;
    await check();
    assert.ok(await page.isDisabled('#refresh'));
    assert.ok(await page.isVisible('#sync-message'));
    snapshot=null;
    await check();
    assert.equal(await page.locator('.kpi').count(),0);
    enabled=true;
    await check();
    assert.ok(await page.isEnabled('#refresh'));
    assert.ok(await page.isVisible('#sync-message'));
    role='partner';
    await check();
    assert.equal(await page.locator('#refresh').count(),0);
    assert.doesNotMatch(await page.innerText('#sync-message'),/apasă|actualizează/i);
    snapshot=old;
    await check();
    assert.equal(await page.locator('#refresh').count(),0);
    await page.click('#source');
    assert.doesNotMatch(await page.innerText('#details'),/butonul|actualizează/i);
    assert.equal(await page.locator('#sync-history summary,#sync-history a').count(),0);
    await page.click('#about .close');
    await page.click('[data-page="activity"]');
    assert.equal(await page.locator('#orders-file').count(),0);
    await page.click('[data-page="overview"]');
    await page.click('#range');
    await page.click('[data-days="14"]');
    const [download]=await Promise.all([page.waitForEvent('download'),page.click('#export')]);
    assert.match(download.suggestedFilename(),/\.csv$/);
    const previousStatuses=statuses;
    snapshot=fresh;
    await page.evaluate(()=>window.checkStatus());
    await page.waitForFunction(()=>document.querySelector('#synced').textContent.includes('09:30'));
    assert.ok(statuses>previousStatuses);
    assert.equal(posts,1);
    assert.equal(await page.innerText('#range-text'),'Ultimele 14 zile');
    assert.equal(await page.locator('#refresh').count(),0);
    enabled=false;
    await check();
    assert.equal(await page.locator('#refresh').count(),0);
    assert.ok(await page.isVisible('#sync-message'));

    enabled=true;
    const today=page.locator('[data-days="today"]');
    const totals=async (count,gross)=>{
      assert.equal(await page.innerText('#count'),String(count));
      assert.equal(await page.innerText('#gross'),gross+' lei');
    };
    for (role of ['admin','partner']){
      await page.clock.setFixedTime(new Date('2026-03-29T20:59:59Z'));
      snapshot=legacy;
      await check();
      await page.click('#range');
      assert.ok(await today.isDisabled(),'Azi must be disabled without partial data');
      snapshot=partial;
      await check();
      assert.equal(await page.locator('#refresh').count(),role==='admin'?1:0);
      await totals(3,'15,00');
      await page.click('#range');
      assert.equal(await today.innerText(),'Azi');
      assert.ok(await today.isEnabled());
      assert.equal(await page.inputValue('#from'),'2026-03-22');
      assert.equal(await page.inputValue('#to'),partial.end);
      for (const id of ['#from','#to'])assert.equal(await page.getAttribute(id,'max'),partial.partialDay);
      await page.click('[data-days="14"]');
      await totals(6,'30,00');
      await page.click('#range');
      assert.equal(await page.inputValue('#from'),'2026-03-15');
      assert.equal(await page.inputValue('#to'),partial.end);
      await today.click();
      await totals(4,'26,85');
      assert.match(await page.innerText('#subtitle'),/parțial/i);
      assert.match(await page.innerText('#subtitle'),/22:00/);
      assert.equal(await page.locator('#compare').count(),0);
      snapshot={...partial,syncedAt:'2026-03-29T20:55:00Z'};
      await page.evaluate(()=>window.checkStatus());
      await page.waitForFunction(()=>document.querySelector('#synced').textContent.includes('23:55'));
      assert.equal(await page.innerText('#range-text'),'Azi');
      await totals(4,'26,85');
      const [csv]=await Promise.all([page.waitForEvent('download'),page.click('#export')]);
      const lines=readFileSync(await csv.path(),'utf8').trim().split(/\r?\n/);
      assert.equal(lines.length,2);
      const fields=lines[0].split(';'),row=lines[1].split(';');
      assert.equal(row[fields.indexOf('Data')],partial.partialDay);
      assert.equal(row[fields.indexOf('Plăți reușite')],'4');
      assert.equal(row[fields.indexOf('Brut (RON)')],'26,85');
      await page.click('#range');
      assert.equal(await page.inputValue('#from'),partial.partialDay);
      assert.equal(await page.inputValue('#to'),partial.partialDay);
      await page.fill('#from',partial.end);
      await page.click('#apply');
      await totals(5,'31,85');
      assert.match(await page.innerText('#subtitle'),/parțial/i);
      await page.clock.setFixedTime(new Date('2026-03-29T21:00:00Z'));
      await check();
      await page.click('#range');
      assert.ok(await today.isDisabled(),'Azi must be disabled at Bucharest midnight for yesterday’s partial snapshot');
    }
    assert.equal(posts,1,'Reading a partial day must not trigger a manual Stripe update');
    assert.deepEqual(errors,[]);
    await page.close();
    console.log('OK · GreenGO online',width);
  }
}finally{await browser.close()}
