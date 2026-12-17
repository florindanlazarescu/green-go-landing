// Integration test. Explicit --live performs one real, read-only Stripe sync.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {pathToFileURL}=require('node:url');
const {chromium}=require(require.resolve('playwright',{paths:[__dirname,path.join(require('node:os').homedir(),'.cache/codex-runtimes/codex-primary-runtime/dependencies/node')]}));
const root=path.resolve(__dirname,'..');
const read=()=>JSON.parse(fs.readFileSync(path.join(root,'data','stripe.json'),'utf8'));
(async()=>{
  const browser=await chromium.launch({channel:'chrome',headless:true});
  try{
    const before=read();
    const page=await browser.newPage({locale:'ro-RO',timezoneId:'America/New_York',viewport:{width:1366,height:850}});
    page.on('pageerror',e=>console.log(e.message));
    page.on('requestfailed',r=>console.log('Request failed',r.failure()?.errorText));
    const live=process.argv.includes('--live');
    if(!live)await page.route('http://127.0.0.1:47831/**',r=>r.fulfill({json:{running:false,failure:'STALE'},headers:{'Access-Control-Allow-Origin':'null'}}));
    await page.goto(pathToFileURL(path.join(root,'index.html')).href);
    await page.click('#range');await page.click('[data-days="14"]');
    await page.click('#refresh');
    if(live){
      await page.waitForFunction(()=>document.querySelector('#notice').textContent.length>0,undefined,{timeout:1000000});
      console.log(await page.innerText('#notice'));
      const updated=read();
      assert.ok(updated.syncedAt&&updated.syncedAt!==before.syncedAt);
      assert.equal(await page.innerText('#range-text'),'Ultimele 14 zile');
      assert.equal(await page.innerText('#synced'),'Actualizat '+new Intl.DateTimeFormat('ro-RO',{dateStyle:'medium',timeStyle:'short',timeZone:'Europe/Bucharest'}).format(new Date(updated.syncedAt)));
      console.log(updated.syncedAt,updated.refreshed,updated.end);
    }else{
      await page.waitForFunction(()=>document.querySelector('#notice').textContent.includes('încă nu are date complete'));
      assert.deepEqual(read(),before);
      assert.ok(await page.isEnabled('#refresh'));
    }
  }finally{await browser.close()}
})().catch(e=>{console.error(e.message);process.exitCode=1});
