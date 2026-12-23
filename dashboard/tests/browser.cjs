// Run node build.mjs --demo then node tests/browser.cjs. Set SCREEN_DIR to save screenshots.
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs/promises');
const { pathToFileURL } = require('node:url');
const { chromium } = require(require.resolve('playwright', {
  paths: [__dirname, path.join(require('node:os').homedir(),
    '.cache/codex-runtimes/codex-primary-runtime/dependencies/node')]
}));
const url = pathToFileURL(path.resolve(__dirname, '../demo.html')).href;
const screenshots = process.env.SCREEN_DIR;
const snapshot = require('./sample.cjs');
const last = new Date(snapshot.end);
const shift=(day,n)=>new Date(Date.parse(day)+n*864e5).toISOString().slice(0,10);
const complete=snapshot.days.filter(d=>d.d<=snapshot.end);
const recent=complete.filter(d=>d.d>=shift(snapshot.end,-6));
const sum=(rows,k)=>rows.reduce((v,r)=>v+r[k],0);
const format=(v,n)=>new Intl.NumberFormat('ro-RO',{minimumFractionDigits:n,maximumFractionDigits:n,useGrouping:'always'}).format(v);
const money=cents=>format(cents/100,2)+' lei';
function medianBani(rows){
  const amounts=rows.flatMap(row=>row.amounts.split(',').flatMap(entry=>{
    const [,value,count]=entry.split(':').map(Number);
    return Array(count).fill(value);
  })).sort((a,b)=>a-b);
  assert.equal(amounts.length,sum(rows,'n'));
  const i=Math.floor(amounts.length/2);
  return amounts.length?(amounts[i]+amounts[amounts.length-1-i])/2:null;
}
const medianText=v=>v==null?'—':format(v/100,Number.isInteger(v)?2:3)+' lei';
function expected(length,offset=0) {
  const rows = complete.filter(d => {
    const age=(last-new Date(d.d))/864e5;
    return age>=offset && age<offset+length;
  });
  return [sum(rows,'n') ? (sum(rows,'gross')/100).toFixed(2).replace('.',',') : '', String(sum(rows,'n')),medianBani(rows)];
}

async function check(browser, width, height) {
  const context = await browser.newContext({
    viewport: { width, height }, isMobile: width < 600, hasTouch: width < 600,
    locale: 'ro-RO', timezoneId: 'Europe/Bucharest', reducedMotion: 'reduce',
    offline:true, serviceWorkers:'block'
  });
  const issues = [];
  await context.route(/^https?:\/\//i, route => {
    issues.push('External request to ' + new URL(route.request().url()).origin);
    return route.abort();
  });
  const page = await context.newPage();
  page.setDefaultTimeout(6000);
  page.on('pageerror', e => issues.push(e.message));
  page.on('console', m => { if (m.type() === 'error') issues.push(m.text()); });
  const click = selector => page.locator(selector + ':visible').first().click();
  async function totals(gross, count, median=null) {
    await page.waitForFunction(([g, c]) => {
      const number = id => document.getElementById(id)?.innerText.replace(/[^\d,]/g, '');
      return number('gross') === g && number('count') === c;
    }, [gross, count]).catch(async err => {
      throw new Error(`Expected ${gross} lei / ${count} at ${width}px, got ` +
        await page.locator('#gross, #count').allInnerTexts(), { cause: err });
    });
    assert.equal(await page.innerText('#median'),medianText(median));
  }
  async function layout(name) {
    await page.evaluate(() => document.fonts.ready);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    assert.ok(overflow <= 1, `${name} at ${width}px overflows by ${overflow}px`);
    if (screenshots) await page.screenshot({
      path: path.join(screenshots, `${width}-${name}.png`), fullPage: true, animations: 'disabled'
    });
  }
  async function preset(days) {
    await click('#range');
    await click(`[data-days="${days}"]`);
  }
  async function checkHeatmap(metric,days=7) {
    assert.equal(await page.locator(`[data-time="${metric}"]`).getAttribute('aria-pressed'),'true');
    // Recompute the expected buckets independently of the dashboard renderer.
    const slots=new Map();
    for (const row of snapshot.days) {
      const date=new Date(row.d);
      if (date>last || last-date>=days*864e5 || !row.hours) continue;
      for (const part of row.hours.split(',')) {
        const [h,n,gross]=part.split(':').map(Number);
        const k=`${(date.getUTCDay()+6)%7}-${h}`;
        slots.set(k,(slots.get(k)||0)+(metric==='n'?n:gross));
      }
    }
    if (!slots.size) {
      assert.ok(await page.locator('#view .empty').first().isVisible());
      return;
    }
    const keys=await page.locator('[data-heat-key]:visible').evaluateAll(nodes=>nodes.map(node=>({
      level:node.dataset.heatKey, label:node.innerText, color:getComputedStyle(node.querySelector('i')).backgroundColor
    })));
    assert.deepEqual(keys.map(k=>k.level),['0','1','2','3','4']);
    assert.equal(new Set(keys.map(k=>k.color)).size,5,'Each heatmap bucket needs its own color');
    const labels=keys.map(k=>k.label.replace(/\s+/g,'').replace(/[–—]/g,'-').replace(/\./g,','));
    if (metric==='n') {
      assert.deepEqual(labels.map(s=>s.replace(/plat[ăa]|plăți/gi,'')),['0','1','2','3','4+']);
    } else {
      assert.match(await page.locator('.heat-key').innerText(),/lei|RON/i);
      const ranges=[/^0(?:,00)?$/, /^(?:0,01-99,99|<100)$/, /^100-(?:199(?:,99)?|<200)$/,
        /^200-(?:299(?:,99)?|<300)$/, /^(?:≥300|300\+)$/];
      labels.forEach((s,i)=>assert.match(s.replace(/lei|RON/gi,''),ranges[i]));
    }
    const cells=await page.locator('.heat-row button[data-slot]').evaluateAll(nodes=>nodes.map(node=>({
      slot:node.dataset.slot,level:node.dataset.heatLevel,color:getComputedStyle(node).backgroundColor
    })));
    assert.equal(new Set(cells.map(c=>c.slot)).size,7*24);
    for (const cell of cells) {
      const value=slots.get(cell.slot)||0;
      const level=Math.min(4,metric==='n'?value:value===0?0:1+Math.floor(value/10000));
      assert.equal(cell.level,String(level),`${metric} level at ${cell.slot}`);
      assert.equal(cell.color,keys[level].color,`${metric} color at ${cell.slot}`);
    }
    const hourly=Array(24).fill(0);
    for (const [slot,value] of slots) hourly[Number(slot.split('-')[1])]+=value;
    const best=Math.max(...hourly);
    const peaks=hourly.flatMap((v,h)=>v===best?[String(h)]:[]);
    assert.deepEqual(await page.locator('.hourbars .peak small').allInnerTexts(),peaks);
    const peakText=await page.innerText('.hourly p');
    for(const h of peaks)assert.ok(peakText.includes(h.padStart(2,'0')+':00'));
    const colors=await page.locator('.hourbars .weekbar>div').evaluateAll(nodes=>nodes.map(node=>getComputedStyle(node).backgroundColor));
    if(hourly.some(x=>x>0&&x!==best))assert.equal(new Set(colors).size,2);
    const active=page.locator('.heat-row button[data-slot]:enabled:visible');
    for (const [cell,action] of [[active.first(),'hover'],[active.last(),'focus']]) {
      await cell[action]();
      const title=await cell.getAttribute('title');
      assert.ok(title);
      assert.equal(await page.locator('#slot').textContent(),title);
      assert.equal(await page.locator('[data-heat-key].current').getAttribute('data-heat-key'),await cell.getAttribute('data-heat-level'));
    }
  }

  await page.clock.setFixedTime(new Date(snapshot.refreshed));
  await page.goto(url);
  assert.equal(await page.locator('#refresh').count(),0);
  assert.match(await page.innerText('#synced'),/fictive/i);
  await totals(...expected(7));
  await layout('overview');
  const logo = page.locator('header .brand img[alt="GreenGO"]');
  await logo.waitFor({state:'visible'});
  assert.ok(await logo.evaluate(async img => {
    await img.decode();
    return img.src.startsWith('data:image/png;base64,') && img.naturalWidth > 0 && img.naturalHeight > 0;
  }), 'Expected an embedded GreenGO PNG');
  assert.ok(await page.locator('link[rel~="icon"]').first().evaluate(link =>
    /^data:image\/(?:png|svg\+xml)[;,]/.test(link.href)), 'Expected an embedded PNG or SVG favicon');
  assert.ok(await page.locator('header .top').evaluate(el => el.scrollWidth <= el.clientWidth + 1),
    `Header overflows at ${width}px`);
  await click('#source');
  await page.locator('#about').waitFor({state:'visible'});
  await click('#about .close');
  await click('[data-kind="bar"]');
  await page.selectOption('#metric', 'net');
  await click('#compare');
  assert.equal(await page.locator('#compare').getAttribute('aria-pressed'),'false');
  await click('#compare');
  await page.selectOption('#metric', 'median');
  assert.equal(await page.locator('.chart-menu h2').textContent(),'Valoarea mediană a plății');
  await page.locator('#chart').press('End');
  assert.equal(await page.locator('.tooltip b').first().innerText(),medianText(medianBani(recent.slice(-1))));
  await page.selectOption('#metric', 'gross');
  await click('[data-kind="trend"]');
  const net=sum(recent,'gross')-sum(recent,'fees')-sum(recent,'refunds');
  assert.equal(await page.innerText('#net'),money(net));
  await page.locator('#chart').press('ArrowLeft');
  assert.ok((await page.innerText('.tooltip')).includes(money(recent.at(-2).gross)));
  await click('[data-segment="0"]');
  assert.equal(await page.locator('.ring strong').innerText(),String(sum(recent,'s1')));
  for (const section of ['payments', 'activity', 'customers', 'restaurants', 'overview']) {
    const before = await page.locator('body').innerText();
    await click(`[data-page="${section}"]`);
    await page.waitForFunction(old => document.body.innerText !== old, before);
    if (section !== 'overview') await layout(section);
    if(section==='restaurants'){
      assert.match(await page.innerText('.restaurants'),/după sincronizarea datelor pe restaurante/);
      assert.ok(await page.locator('#export').isDisabled());
    }
    if(section==='payments') {
      await page.selectOption('#filter','failed');
      assert.equal(await page.locator('tbody tr').count(),recent.filter(d=>d.failed).length);
      await page.selectOption('#filter','all');
      if(width<780){
        assert.equal(await page.locator('.day-card:visible').count(),7);
        assert.equal(await page.locator('table:visible').count(),0);
        await page.selectOption('#sort-by','net');
        await page.selectOption('#sort-order','1');
        const summary=page.locator('.day-card summary').first();
        assert.match(await summary.innerText(),/Brut[\s\S]*Net/);
        await summary.press('Enter');
        assert.ok(await page.locator('.day-card[open] dl').isVisible());
        await layout('mobile-day-detail');
        await page.selectOption('#sort-order','-1');
      }else{
        await click('[data-sort="net"]');
        assert.ok(await page.locator('[data-sort="net"]').evaluate(b=>b===document.activeElement));
      }
      assert.equal(await page.locator('th[aria-sort="descending"] [data-sort="net"]').count(),1);
      await preset('14');
      await click('[data-step="1"]');
      assert.equal(await page.locator('tbody tr').count(),4);
      assert.ok(await page.locator('[data-step="-1"]').evaluate(b=>b===document.activeElement));
      await preset('7');
    }
    if(section==='activity') {
      await checkHeatmap('n');
      await click('[data-time="gross"]');
      await layout('activity-gross');
      await checkHeatmap('gross');
      await page.selectOption('#dow','1');
      assert.ok(await page.locator('#dow').evaluate(b=>b===document.activeElement));
      const [hourly] = await Promise.all([page.waitForEvent('download'),click('#export')]);
      assert.equal((await fs.readFile(await hourly.path(),'utf8')).trim().split(/\r?\n/).length,25);
      await preset('14');
      await checkHeatmap('gross',14);
      await click('[data-time="n"]');
      await layout('activity-14');
      await checkHeatmap('n',14);
      await preset('7');
    }
    if(section==='customers') {
      async function checkClients(days){
        const from=shift(snapshot.end,1-days);
        const rows=snapshot.contacts.filter(e=>e.d>=from&&e.d<=snapshot.end);
        const finalVisits=rows.filter(e=>!e.next_d||e.next_d>snapshot.end);
        const unique=sum(finalVisits,'contacts');
        const repeat=sum(finalVisits.filter(e=>e.prev_d>=from||e.second_d===e.d),'contacts');
        const fresh=sum(rows.filter(e=>!e.prev_d),'contacts');
        const values=await page.locator('.customer-stats .big').allInnerTexts();
        assert.deepEqual(values,[String(unique),String(repeat),format(repeat/unique*100,1)+'%',format(sum(rows,'payments')/unique,2)]);
        assert.deepEqual(await page.locator('.ranges b').allInnerTexts(),[String(fresh),String(unique-fresh)]);
        const again=await page.locator('.daily-list > div:not(.daily-header) b:last-child').allInnerTexts();
        assert.equal(again.reduce((s,n)=>s+Number(n),0),sum(rows.filter(e=>e.prev_d),'contacts'));
      }
      await checkClients(7);
      await preset('14');
      await checkClients(14);
      await layout('recurrence');
      await click('#range');
      await page.locator('#from').fill(snapshot.end);
      await page.locator('#to').fill(snapshot.end);
      await click('#apply');
      await checkClients(1);
      await preset('7');
    }
  }
  await preset('14');
  await totals(...expected(14));
  await click('#range');
  const emptyDay=shift(complete[0].d,12);
  await page.locator('#from').fill(shift(emptyDay,1));
  await page.locator('#to').fill(emptyDay);
  await click('#apply');
  assert.ok(await page.locator('#date-error').innerText());
  await page.locator('#from').fill(emptyDay);
  await click('#apply');
  await totals('', '0');
  assert.ok(await page.locator('#chart .empty').isVisible());
  await click('#range');
  await page.locator('#from').fill(shift(snapshot.end,-13));
  await page.locator('#to').fill(shift(snapshot.end,-7));
  await click('#apply');
  await totals(...expected(7,7));
  const [file] = await Promise.all([page.waitForEvent('download'), click('#export')]);
  assert.match(file.suggestedFilename(), /\.csv$/i);
  assert.ok((await fs.readFile(await file.path(), 'utf8')).trim().split(/\r?\n/).length > 1);
  await preset('all');
  await totals(...expected(Infinity));
  await layout('all');
  // 65 calendar days create 32 two-day averages and one final single day.
  assert.ok(await page.isVisible('#granularity'));
  assert.match(await page.innerText('#granularity'),/Medii zilnice.*2 zile.*o zi/);
  await page.locator('#chart').press('End');
  assert.ok((await page.innerText('.tooltip')).includes(money(complete.at(-1).gross)));
  await page.locator('#chart').press('ArrowLeft');
  assert.ok((await page.innerText('.tooltip')).includes(money((complete.at(-2).gross+complete.at(-3).gross)/2)));
  await page.locator('#chart').press('Escape');
  if(snapshot.partialDay){
    await click('#range');
    await layout('calendar');
    assert.equal(await page.locator('#presets button').first().getAttribute('data-days'),'today');
    await click('[data-days="today"]');
    const day=snapshot.days.find(d=>d.d===snapshot.partialDay);
    await totals(day?.n?(day.gross/100).toFixed(2).replace('.',','):'',String(day?.n||0),day?medianBani([day]):null);
    assert.equal(await page.locator('#compare').count(),0);
    assert.match(await page.locator('#subtitle').innerText(),/parțiale/);
    await layout('today');
    const limit=Number(new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Bucharest',hour:'2-digit',hourCycle:'h23'}).format(new Date(snapshot.refreshed)));
    const hours=limit+Number(!!day?.hours?.split(',').some(h=>Number(h.split(':')[0])===limit));
    if(day?.n){
      for(const metric of ['n','median','gross']){
        await page.selectOption('#metric',metric);
        assert.equal(await page.getAttribute('#chart','data-unit'),'hour');
        assert.equal(await page.getAttribute('#chart','data-points'),String(hours));
      }
      await page.selectOption('#metric','net');
      assert.equal(await page.locator('[data-kind]').count(),0);
      await page.selectOption('#metric','gross');
    }
    for (const section of ['payments','customers','activity','overview']) {
      await click(`[data-page="${section}"]`);
      assert.equal(await page.locator('#range-text').innerText(),'Azi');
      await layout('today-'+section);
      if(section==='activity'&&day?.n){
        assert.equal(await page.locator('.heat-row button[data-slot]').count(),hours);
        assert.equal(await page.locator('.hourbars .weekbar').count(),hours);
        const [hourly]=await Promise.all([page.waitForEvent('download'),click('#export')]);
        const rows=(await fs.readFile(await hourly.path(),'utf8')).trim().split(/\r?\n/).slice(1);
        assert.equal(rows.length,hours);
        assert.equal(rows.reduce((sum,r)=>sum+Number(r.split(';')[2]),0),day.n);
      }
    }
    const [download]=await Promise.all([page.waitForEvent('download'),click('#export')]);
    assert.match(download.suggestedFilename(),/_partial_\d{4}\.csv$/);
  }
  await preset('7');
  await totals(...expected(7));
  await context.close();
  assert.deepEqual(issues, [], `Browser errors at ${width}px: ${issues.join('\n')}`);
  console.log(`OK ${width} × ${height}`);
}

(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    await check(browser, 1440, 960);
    await check(browser, 390, 844);
  } finally {
    await browser.close();
  }
})().catch(err => { console.error(err); process.exitCode = 1; });
