// Run node cloud/prepare.mjs before this test. All requests are intercepted.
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

// 3 orders/day through 11 December and 6 since. The reference weeks thus
// imply 3, 4.5 or 6 orders/day. Separate lunch and evening demand by shop.
const rows=[],days=[];
const names=['Bistro & Grădină','Pizzeria 27'];
for(let i=1;i<=18;i++){
  const d='2026-12-'+String(i).padStart(2,'0');
  const lunch=i<12?1:3,evening=i<12?1:2;
  const slots=[[12,lunch,lunch*6000],[18,1,6000],[19,evening,evening*12000]];
  const add=(id,hours)=>{
    const n=hours.reduce((s,[,n])=>s+n,0),gross=hours.reduce((s,[,,g])=>s+g,0);
    rows.push({d,key:'demo-'+id,name:names[id],hours,n,orders:n,unverified:0,gross,net:gross/10,
      app:gross/10+n*100,fees:n*100,refunds:0,ref_n:0,appBack:0,missing:0});
  };
  add(0,slots.slice(0,2));
  add(1,slots.slice(2));
  const n=lunch+1+evening;
  days.push({d,currency:'ron',n,gross:(lunch+1)*6000+evening*12000,hours:slots.map(a=>a.join(':')).join(','),
    fees:n*100,refunds:0,ref_n:0,s1:0,s2:lunch+1,s3:evening,s4:0,
    failed:0,other_n:0,disputed_n:0,identified_n:0,missing:0});
}
const report={end:'2026-12-17',partialDay:'2026-12-18',days,contacts:[],
  refreshed:'2026-12-18T20:00:00.000Z',syncedAt:'2026-12-18T20:00:05.000Z'};
validate(report);
// This fixed record deliberately differs from all three dynamic scenarios.
// The first 18 days account for 75 orders and 600,000 bani in sales.
const estimates=(month,first)=>Array.from({length:32-first},(_,i)=>({
  d:month+'-'+String(first+i).padStart(2,'0'),orders:5,gross:50000,net:5000
}));
const december={month:'2026-12',issuedAt:'2026-12-18T20:01:00.000Z',through:'2026-12-18',
  orders:140,gross:1250000,net:125000,remaining:estimates('2026-12',19)};
december.variants={
  normal:{...december,orders:155},
  low:{...december,orders:117},
  high:{...december,orders:163}
};
const annualTotals=orders=>({orders,gross:orders*8000,net:orders*800});
const annual={year:'2027',issuedAt:'2026-12-18T20:01:00.000Z',
  months:Array.from({length:12},(_,i)=>({month:'2027-'+String(i+1).padStart(2,'0'),
    ...annualTotals(120),low:annualTotals(90),high:annualTotals(150)}))};
const revised2027={year:'2027',issuedAt:'2026-12-18T20:02:00.000Z',
  months:annual.months.map(({month})=>({month,...annualTotals(160),low:annualTotals(125),high:annualTotals(225)}))};
const fixture={...report,restaurants:{asOf:'2026-12-18T18:00:00.000Z',rows},
  forecast:{version:0,schedules:[],goals:[],capacity:2,history:[],monthly:[december],annual:[annual],revised2027}};
function withDailyForecasts(){
  const data=structuredClone(fixture);
  Object.assign(data,{end:'2026-12-21',partialDay:'2026-12-22',
    refreshed:'2026-12-22T10:00:00.000Z',syncedAt:'2026-12-22T10:00:05.000Z'});
  data.restaurants.asOf='2026-12-22T08:00:00.000Z';
  // One shop, 60 lei per order. The three order deviations are +3.5, −2.5, +3.5.
  for(const [date,n,orders,expectedGross,net] of [
    [19,5,1.5,30000,4000],[20,2,4.5,14250,null],[21,7,3.5,40500,4110]
  ]){
    const d='2026-12-'+date,gross=n*6000,fees=n*100;
    data.days.push({...days[0],d,n,gross,fees,s2:n,s3:0,hours:'12:'+n+':'+gross});
    data.restaurants.rows.push({...rows[0],d,n,orders:n,gross,fees,net:gross/10,
      app:gross/10+fees,hours:[[12,n,gross]]});
    data.forecast.history.push({d,orders,gross:expectedGross,net,issuedAt:'2026-12-'+(date-1)+'T20:00:00Z'});
  }
  const {restaurants,forecast,...snapshot}=data;
  validate(snapshot);
  return data;
}
function withRepeatCustomers(){
  const sample=structuredClone(report);
  for(const day of sample.days.slice(-7)){
    day.identified_n=day.n;
    sample.contacts.push({d:day.d,currency:'ron',contacts:3,payments:6,known_gross:day.gross,
      prev_d:null,second_d:day.d,third_d:null,fourth_d:null,fifth_d:null,next_d:null});
  }
  validate(sample);
  return {...structuredClone(fixture),...sample};
}
function atWeeklyThreshold(){
  // Exactly 259 orders in every seven-day block, split across both shops.
  const data=structuredClone(fixture);
  for(const day of data.days)Object.assign(day,{n:37,gross:294000,fees:3700,s2:25,s3:12,
    hours:'12:13:78000,18:12:72000,19:12:144000'});
  for(const row of data.restaurants.rows){
    const lunch=row.key==='demo-0',n=lunch?25:12,gross=lunch?150000:144000;
    Object.assign(row,{n,orders:n,gross,net:gross/10,fees:n*100,app:gross/10+n*100,
      hours:lunch?[[12,13,78000],[18,12,72000]]:[[19,12,144000]]});
  }
  const {restaurants,forecast,...snapshot}=data;
  validate(snapshot);
  return data;
}
function january(){
  const data=structuredClone(fixture);
  for(let i=19;i<=31;i++){
    const d='2026-12-'+i;
    data.days.push({...days[0],d});
    for(const r of rows.slice(0,2))data.restaurants.rows.push({...r,d});
  }
  data.end='2026-12-31';
  data.partialDay='2027-01-01';
  data.refreshed='2027-01-01T20:00:00.000Z';
  data.syncedAt='2027-01-01T20:00:05.000Z';
  const {restaurants,forecast,...closed}=data;
  validate(closed);
  restaurants.asOf='2027-01-01T09:00:00.000Z';
  forecast.monthly.push({month:'2027-01',issuedAt:data.refreshed,through:'2027-01-01',
    orders:150,gross:1500000,net:150000,remaining:estimates('2027-01',2)});
  return data;
}
const origin='https://green-go.invalid';
const out=new URL('../tmp/',import.meta.url);
async function screenshot(page,tag){
  if(!process.argv.includes('--screenshots'))return;
  mkdirSync(out,{recursive:true});
  await page.screenshot({path:fileURLToPath(new URL('forecast-'+tag+'.png',out)),
    fullPage:!tag.includes('calendar'),animations:'disabled'});
}
async function fits(page){
  await page.evaluate(()=>document.fonts.ready);
  const {width,body,dialog}=await page.evaluate(()=>{
    const el=document.querySelector('dialog[open]');
    return {width:innerWidth,body:document.documentElement.scrollWidth,
      dialog:el?el.scrollWidth-el.clientWidth:0};
  });
  assert.ok(body<=width+1&&dialog<=1,'Horizontal overflow '+JSON.stringify({width,body,dialog}));
  assert.doesNotMatch(await page.innerText('#view'),/NaN|undefined|Infinity/);
}
const browser=await chromium.launch({channel:'chrome',headless:true});
try{
  for(const [role,width] of [['admin',1440],['partner',390]]){
    const page=await browser.newPage({viewport:{width,height:900},timezoneId:'UTC',serviceWorkers:'block'});
    const errors=[],posts=[];
    let data=structuredClone(fixture);
    page.setDefaultTimeout(5000);
    page.on('pageerror',err=>errors.push(err.message));
    page.on('console',msg=>{if(msg.type()==='error')errors.push(msg.text())});
    await page.clock.setFixedTime(new Date('2026-12-18T20:05:00Z'));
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
        if(url.pathname==='/'){
          const nonce=randomBytes(16).toString('base64');
          return route.fulfill({contentType:'text/html; charset=utf-8',headers:{
            'Content-Security-Policy':"default-src 'none'; script-src 'nonce-"+nonce+"'; style-src 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'self'",
            'Cache-Control':'private, no-store'
          },body:render(data,nonce,true,role)});
        }
        if(url.pathname==='/api/status')return route.fulfill({json:{
          mode:'live',syncedAt:data.syncedAt,running:false,restaurantVersion:data.restaurants?.asOf,
          forecastVersion:data.forecast?.version
        }});
        if(url.pathname.startsWith('/assets/')){
          const file=new URL('../cloud/public'+url.pathname,import.meta.url);
          return route.fulfill({body:readFileSync(file),contentType:url.pathname.endsWith('.png')?'image/png':'font/woff2'});
        }
        if(url.pathname==='/favicon.ico')return route.fulfill({status:204});
      }
      if(url.origin===origin&&req.method()==='POST'&&url.pathname==='/api/forecast'&&role==='admin'){
        const body=req.postDataJSON();
        if(req.headers()['x-green-go']!=='1'||req.headers().origin!==origin||
          !req.headers()['content-type']?.startsWith('application/json'))errors.push('Missing origin or CSRF header');
        if(body.version!==data.forecast.version||['history','monthly','annual','revised2027'].some(k=>Object.hasOwn(body,k)))
          errors.push('Invalid revision payload');
        posts.push(body);
        const {history,monthly,annual,revised2027}=data.forecast;
        data.forecast={...body,version:body.version+1,history,monthly,annual,revised2027};
        return route.fulfill({json:data.forecast});
      }
      errors.push(req.method()+' '+url.pathname);
      return route.abort();
    });
    const card=k=>page.locator('[data-fc-metric="'+k+'"]');
    const scenario=k=>page.locator('[data-fc-scenario="'+k+'"]');
    const horizon=page.locator('#fc-horizon'),chart=page.locator('#fc-chart svg');
    const baseline=k=>page.locator('.fc-baseline [data-fc-baseline="'+k+'"] span').allTextContents();
    const futureOrders=()=>page.locator('.fc-baseline-future .fc-baseline-grid > div:nth-child(2) span').allTextContents();
    const checkPinned=async()=>{
      assert.deepEqual(await baseline('orders'),['140','—','—','—']);
      assert.deepEqual(await baseline('gross'),['12.500 lei','—','—','—']);
      assert.deepEqual(await baseline('net'),['1.250 lei','—','—','—']);
      assert.deepEqual(await futureOrders(),[]);
    };
    const day=d=>page.locator('.fc-daily [data-fc-day="2026-12-'+d+'"]');
    const shop=page.locator('#fc-shop');
    const save=async()=>{
      const before=posts.length;
      await page.click('#fc-save');
      await page.waitForSelector('dialog[open]',{state:'hidden'});
      assert.equal(posts.length,before+1);
      await fits(page);
    };
    const csv=async(first='2026-12-19',last='2026-12-31')=>{
      const [file]=await Promise.all([page.waitForEvent('download'),page.click('#export')]);
      assert.equal(file.suggestedFilename(),'Green-Go_previziuni_'+first+'_'+last+'.csv');
      const text=readFileSync(await file.path(),'utf8');
      await file.delete();
      assert.match(text.split('\n')[0].trim(),/;Regim curier 2;Curieri alocați GreenGO;Cerere peste capacitate GreenGO$/);
      const dates=text.trim().split('\n').slice(1).map(row=>row.split(';')[0]);
      const count=1+(Date.parse(last)-Date.parse(first))/86400000;
      assert.deepEqual(dates,Array.from({length:count},(_,i)=>
        new Date(Date.parse(first)+i*86400000).toISOString().slice(0,10)));
      assert.doesNotMatch(text,/demo-|NaN|undefined|Infinity/);
      return text;
    };
    await page.goto(origin);
    await page.click('[data-page="forecast"]');
    await page.waitForSelector('[data-page="forecast"][aria-current="page"]');
    assert.equal(page.url(),origin+'/#forecast');
    assert.equal(await page.innerText('#page-title'),'Previziuni');
    assert.ok(!await page.locator('#range').isVisible());
    await horizon.selectOption('month');
    await fits(page);
    await page.selectOption('#fc-reference','high');
    assert.equal((await baseline('orders'))[0],'163');
    await page.selectOption('#fc-reference','base');
    await screenshot(page,String(width));
    await checkPinned();
    assert.match(await card('orders').innerText(),/134/);
    assert.match(await card('gross').innerText(),/10\.680/);
    assert.match(await card('net').innerText(),/1\.068/);
    assert.match(await page.innerText('.fc-accuracy'),/Prima comparație/);
    assert.ok(await page.locator('.fc-accuracy h2 .gg-target[aria-hidden="true"] svg.gg-icon').isVisible());
    assert.ok(await page.locator('#fc-calendar .gg-calendar[aria-hidden="true"] svg.gg-icon').isVisible());
    assert.ok(await page.getByRole('heading',{name:'Precizia previziunilor',exact:true}).isVisible());
    assert.equal(await chart.getAttribute('aria-valuemax'),'31');
    await chart.press('Home');
    assert.match(await chart.getAttribute('aria-valuetext'),/1 dec\..*realizat/);
    await chart.press('End');
    assert.match(await chart.getAttribute('aria-valuetext'),/31 dec\..*estimare.*133,5/);
    for(const k of ['gross','net','orders']){
      await card(k).click();
      assert.equal(await card(k).getAttribute('aria-pressed'),'true');
      assert.match(await page.innerText('#fc-chart h2'),{gross:/Încasări/,net:/Câștig/,orders:/Comenzi/}[k]);
    }
    for(const [key,n] of [['week',7],['thirty',30],['year',31],['month',31]]){
      await horizon.selectOption(key);
      assert.equal(await chart.getAttribute('aria-valuemax'),String(n));
      await fits(page);
    }
    for(const [key,n] of [['high',153],['low',114],['base',134]]){
      await scenario(key).click();
      assert.equal(await scenario(key).getAttribute('aria-pressed'),'true');
      assert.match(await card('orders').innerText(),new RegExp(String(n)));
      await checkPinned();
    }
    assert.match(await csv(),/2026-12-24;Realist;4,50;360,00;36,00;1;Nu;Nu/);
    assert.equal(await page.locator('.fc-daily [data-fc-day]').count(),7);
    await page.click('[data-fc-step="1"]');
    assert.ok(await day(31).isVisible());
    await page.click('[data-fc-step="-1"]');
    await shop.selectOption('demo-1');
    await day(24).click();
    assert.equal(await day(24).getAttribute('aria-pressed'),'true');
    assert.match(await day(24).innerText(),/1,5/);
    assert.match(await page.innerText('.fc-fleet'),/Pizzeria 27/);
    assert.match(await page.innerText('.fc-hours'),/19:00/);
    assert.doesNotMatch(await page.innerText('.fc-hours'),/12:00/);
    await page.click('[data-fc-shop="demo-0"]');
    assert.equal(await shop.inputValue(),'demo-0');
    assert.match(await page.innerText('.fc-hours'),/12:00/);
    await shop.selectOption('');
    if(role==='admin'){
      for(const size of [1280,1080,860,768,540,390,320,width]){
        await page.setViewportSize({width:size,height:900});
        await fits(page);
      }
      await page.click('#fc-calendar');
      assert.ok(await page.getByRole('dialog',{name:'Program de sărbători',exact:true}).isVisible());
      assert.ok(await page.locator('#fc-modal-title .gg-calendar[aria-hidden="true"] svg.gg-icon').isVisible());
      await page.fill('#fc-date','2026-12-24');
      const modes=page.locator('[data-fc-mode]');
      assert.equal(await modes.count(),2);
      await modes.nth(1).selectOption('closed');
      await modes.first().selectOption('custom');
      await page.locator('[data-fc-from]').first().selectOption('20');
      await page.locator('[data-fc-to]').first().selectOption('17');
      await page.click('#fc-save');
      assert.match(await page.innerText('#fc-error'),/după ora deschiderii/);
      assert.equal(posts.length,0);
      await page.locator('[data-fc-from]').first().selectOption('11');
      await page.click('[data-fc-date="2026-12-25"]');
      assert.equal(await modes.first().inputValue(),'normal');
      assert.equal(await modes.nth(1).inputValue(),'normal');
      await page.click('[data-fc-date="2026-12-24"]');
      assert.match(await page.innerText('#fc-impact'),/2 comenzi/);
      await screenshot(page,'calendar');
      await page.setViewportSize({width:320,height:900});
      await fits(page);
      await screenshot(page,'calendar-mobile');
      await save();
      assert.deepEqual(posts[0].schedules.slice().sort((a,b)=>a.key.localeCompare(b.key)),[
        {d:'2026-12-24',key:'demo-0',from:11,to:17},{d:'2026-12-24',key:'demo-1',from:0,to:0}
      ]);
      assert.match(await card('orders').innerText(),/131/);
      assert.match(await page.innerText('.fc-explain'),/−2,5 comenzi/);
      assert.match(await csv(),/2026-12-24;Realist;2,00;120,00;12,00;1;Da;Nu/);
      assert.match(await page.innerText('#fc-chart .legend'),/Program special/);
      await shop.selectOption('demo-1');
      assert.match(await day(24).innerText(),/Închis/);
      // Zero for this restaurant, but the other restaurant still needs a courier.
      assert.match(await csv(),/2026-12-24;Realist;0,00;0,00;0,00;0;Da;Nu;"Pizzeria 27";Nealocat;1;0,00/);
      await day(24).click();
      assert.match(await page.innerText('.fc-hours'),/Fără comenzi/);
      await shop.selectOption('demo-0');
      assert.match(await day(24).innerText(),/11:00–17:00/);
      assert.doesNotMatch(await page.innerText('.fc-hours'),/18:00/);
      await page.click('#fc-goal');
      await page.fill('#fc-target-orders','200');
      await page.fill('#fc-target-gross','12000');
      await page.fill('#fc-target-net','1000');
      await save();
      assert.deepEqual(posts[1].goals,[{month:'2026-12',orders:200,gross:1200000,net:100000}]);
      assert.deepEqual(data.forecast.monthly,[december]);
      await checkPinned();
      assert.equal(await page.locator('.fc-goal').count(),3);
      assert.match(await page.innerText('.fc-goals'),/37,5%/);
      await page.click('#fc-capacity');
      await page.fill('#fc-speed','1');
      await save();
      assert.equal(posts[2].capacity,1);
      assert.deepEqual(posts[2].schedules,posts[0].schedules);
      assert.deepEqual(posts[2].goals,posts[1].goals);
      assert.equal(await page.innerText('.fc-hours strong'),'2');
      await page.setViewportSize({width,height:900});
      await screenshot(page,'saved');
      await page.reload();
      await page.selectOption('#fc-reference','base');
      await page.waitForSelector('#fc-horizon');
      assert.match(await card('orders').innerText(),/131/);
      assert.equal(await page.locator('.fc-goal').count(),3);
      await checkPinned();
      await page.click('#fc-calendar');
      await page.fill('#fc-date','2026-12-24');
      assert.equal(await modes.first().inputValue(),'custom');
      assert.equal(await modes.nth(1).inputValue(),'closed');
      await page.keyboard.press('Escape');
    }else{
      assert.equal(await page.locator('#fc-capacity,#fc-goal,#refresh').count(),0);
      await page.click('#fc-calendar');
      await fits(page);
      assert.equal(await page.locator('#fc-save,[data-fc-mode]:enabled,[data-fc-from]:enabled,[data-fc-to]:enabled').count(),0);
      await page.keyboard.press('Escape');
      assert.equal(posts.length,0);
    }
    // The following calendar year must exclude the 75 current-year actual
    // orders, the remaining 13 projected days and the December 2026 closure.
    assert.equal(await horizon.locator('option[value="next"]').innerText(),'Anul 2027');
    await horizon.selectOption('next');
    const annualRows=page.locator('#fc-year-breakdown button[data-fc-month]');
    const compareAnnual=page.locator('#fc-compare-annual');
    const revised=page.locator('.fc-revised-archive');
    const annualPlan=page.locator('#fc-plan-2027');
    const annualBudget=page.locator('#fc-budget-2027');
    const payroll=annualBudget.locator('#fc-payroll');
    const staff=annualBudget.locator('#fc-plan-staff');
    const noSwitch=/Pragul pentru normă întreagă nu este atins/;
    const july=payroll.locator('#fc-pay-july'),full=payroll.locator('#fc-pay-full');
    const relief=payroll.locator('#fc-pay-relief');
    // Staff costs are in bani. The budget pairs the demand that can be served
    // with the example unit revenue less processing and monthly overhead.
    async function checkPayroll(first,second,orders){
      const ro=(n,digits)=>n.toLocaleString('ro-RO',{useGrouping:'always',minimumFractionDigits:digits,maximumFractionDigits:digits});
      const result=orders*(14-1.25)-12*5000-(first+second)/100;
      assert.deepEqual(await payroll.locator('.fc-pay-sums b').allTextContents(),
        [first,second,first+second].map(v=>ro(v/100,2)+' lei'));
      assert.doesNotMatch(await annualBudget.textContent(),/\b7 lei pe livrare|2,5 norme|100 ore de curier|jumătate de normă/);
      assert.equal(await annualBudget.locator('.fc-plan-costs b').last().textContent(),ro(result,0)+' lei');
      await fits(page);
    }
    assert.equal(await compareAnnual.inputValue(),'revised');
    assert.ok(await annualPlan.isVisible());
    assert.match(await annualPlan.innerText(),/păstrăm ritmul observat/);
    assert.match(await annualPlan.innerText(),/Țintele și bugetul sunt fictive/);
    assert.match(await annualBudget.textContent(),/Buget demonstrativ pentru 2027/);
    assert.ok(!await july.isChecked());
    assert.ok(!await full.isChecked());
    assert.ok(!await relief.isChecked());
    assert.match(await annualBudget.innerText(),/30–40 livrări\/zi/);
    assert.match(await staff.innerText(),noSwitch);
    await checkPayroll(5306772,0,1642.5);
    // At 80 lei per basket, GreenGO's observed fee is 9 lei before the 1 lei
    // processing charge. Adding 5 lei gives 14 - (85 * 1.25%).
    const delivery=annualBudget.locator('.fc-delivery b');
    assert.deepEqual(await delivery.allTextContents(),['9,00 lei','5,00 lei','14,00 lei','12,94 lei']);
    assert.equal(await scenario('low').innerText(),'Ritm actual');
    assert.equal(await scenario('base').innerText(),'Proiecție');
    assert.equal(await scenario('high').innerText(),'Plan integral');
    assert.deepEqual(await annualRows.evaluateAll(buttons=>buttons.map(b=>b.dataset.fcMonth)),
      annual.months.map(r=>r.month));
    assert.equal(await chart.getAttribute('aria-valuemax'),'365');
    assert.doesNotMatch(await page.innerText('#fc-chart .legend'),/Realizat/);
    await chart.press('Home');
    assert.match(await chart.getAttribute('aria-valuetext'),/1 ian\..*estimare/);
    await chart.press('End');
    assert.match(await chart.getAttribute('aria-valuetext'),/31 dec\..*estimare.*1\.642,5/);
    assert.match(await card('orders').locator('strong').innerText(),/1\.643/);
    assert.match(await card('gross').locator('strong').innerText(),/131\.400 lei/);
    assert.match(await card('net').locator('strong').innerText(),/13\.140 lei/);
    await fits(page);
    if(process.argv.includes('--screenshots'))await page.waitForSelector('#notice.visible',{state:'hidden',timeout:7000});
    await screenshot(page,'year-'+width);
    const annualCsv=await csv('2027-01-01','2027-12-31');
    assert.match(annualCsv,/2027-12-25;Proiecție;4,50;360,00;36,00/);
    const archive=page.locator('#fc-year-breakdown .fc-year-archive');
    for(const [key,totals,newTotals] of [
      ['low',['1.080','86.400','8.640'],['1.500','120.000','12.000']],
      ['high',['1.800','144.000','14.400'],['2.700','216.000','21.600']],
      ['base',['1.440','115.200','11.520'],['1.920','153.600','15.360']]
    ]){
      await scenario(key).click();
      const saved=await archive.innerText();
      for(const value of totals)assert.ok(saved.includes(value),value+' not found in '+saved);
      const current=await revised.innerText();
      for(const value of newTotals)assert.ok(current.includes(value),value+' not found in '+current);
      const amount=await card('orders').locator('strong').innerText();
      assert.match(amount,key==='high'?/22\.932/:/1\.643/);
      if(key==='high'){
        // The modeled platform revenue is not the measured Stripe net.
        assert.match(await card('net').locator('strong').innerText(),/183\.456 lei/);
        assert.match(await annualBudget.textContent(),/114\.660 lei/); // Delivery only
        assert.match(await annualBudget.textContent(),/296\.683 lei/); // Example unit revenue less observed processing
        assert.match(await annualBudget.textContent(),/321\.048 lei/);
        // January needs one courier. February through December need two.
        // Only the financial simulation changes when pay controls are used.
        assert.match(await staff.innerText(),/334 (?:de )?zile/);
        assert.match(await staff.innerText(),/1 feb/);
        // Jan 30–Feb 5 averages 273/7, then Feb 6–12 averages 45.
        // The extra courier becomes permanent the following day.
        assert.match(await staff.innerText(),/Normă întreagă/);
        assert.match(await staff.innerText(),/13 feb/);
        const stored=structuredClone(data.forecast),writes=posts.length;
        const originalCards=await page.locator('.fc-metrics strong').allTextContents();
        const checkPlan=async(first,second)=>{
          await checkPayroll(first,second,22932);
          assert.deepEqual(await page.locator('.fc-metrics strong').allTextContents(),originalCards);
          assert.equal(posts.length,writes);
          assert.deepEqual(data.forecast,stored);
        };
        await checkPlan(5306772,4864541);
        await relief.check();
        await checkPlan(5302722,4860941);
        await relief.uncheck();
        await july.check();
        await checkPlan(5475486,5033255);
        await relief.check();
        await checkPlan(5471436,5029655);
        await full.check();
        await checkPlan(5471436,5029655);
        if(process.argv.includes('--screenshots')){
          await page.waitForSelector('#notice.visible',{state:'hidden',timeout:7000});
          await payroll.screenshot({path:fileURLToPath(new URL('forecast-payroll-'+width+'.png',out)),animations:'disabled'});
        }
        await july.uncheck();
        await checkPlan(5302722,4860941);
        await relief.uncheck();
        await full.uncheck();
        await checkPlan(5306772,4864541);
        const planCsv=await csv('2027-01-01','2027-12-31');
        const ramp=[24,45,48,54,60,72,72,72,72,78,78,78];
        for(const row of planCsv.trim().split('\n').slice(1)){
          const [date,label,count]=row.split(';');
          assert.equal(label,'Plan integral');
          assert.equal(Number(count.replace(',','.')),ramp[Number(date.slice(5,7))-1]);
          const regime=date<'2027-02-01'?'Nealocat':date<'2027-02-13'?'Flexibil':'Normă întreagă';
          assert.deepEqual(row.trim().split(';').slice(-3),[regime,date.startsWith('2027-01')?'1':'2','0,00']);
        }
        // The shop filter changes order volume, never the global allocation.
        await shop.selectOption('demo-1');
        const byShop=await csv('2027-01-01','2027-12-31');
        assert.match(byShop,/2027-02-01;Plan integral;15,00;.*;Flexibil;2;0,00/);
        assert.match(byShop,/2027-02-13;Plan integral;15,00;.*;Normă întreagă;2;0,00/);
        await shop.selectOption('');
      }else if(key==='low'){
        assert.match(await staff.innerText(),noSwitch);
        assert.match(await csv('2027-01-01','2027-12-31'),/2027-12-25;Ritm actual;4,50;360,00;36,00;.*;Nealocat;1;0,00/);
      }
      await fits(page);
    }
    const comparedOrders=()=>annualRows.first().locator('span').nth(4).innerText();
    assert.equal(await comparedOrders(),'160');
    await compareAnnual.selectOption('original');
    assert.equal(await comparedOrders(),'120');
    await compareAnnual.selectOption('revised');
    assert.equal(await comparedOrders(),'160');
    for(const i of [1,11,0]){
      await annualRows.nth(i).click();
      const first=annual.months[i].month+'-01';
      assert.ok(await page.locator('.fc-daily [data-fc-day="'+first+'"]').isVisible());
    }
    if(role==='admin'){
      await page.setViewportSize({width:320,height:900});
      await fits(page);
      await page.setViewportSize({width,height:900});
      await page.click('#fc-calendar');
      await page.click('[data-fc-date="2027-12-25"]');
      assert.equal(await page.inputValue('#fc-date'),'2027-12-25');
      await page.locator('[data-fc-mode]').first().selectOption('closed');
      await save();
      assert.ok(posts.at(-1).schedules.some(r=>r.key==='demo-0'&&r.d==='2027-12-25'&&r.to===0));
      assert.deepEqual(data.forecast.annual,[annual]);
      assert.deepEqual(data.forecast.revised2027,revised2027);
      assert.match(await archive.innerText(),/1\.440/);
      assert.match(await revised.innerText(),/1\.920/);
      assert.match(await card('orders').locator('strong').innerText(),/1\.640/);
      assert.match(await card('gross').locator('strong').innerText(),/131\.220 lei/);
      assert.match(await csv('2027-01-01','2027-12-31'),/2027-12-25;Proiecție;1,50;180,00;18,00;2;Da;Nu/);
    }
    await horizon.selectOption('year');
    assert.equal(await chart.getAttribute('aria-valuemax'),'31');
    assert.match(await card('orders').locator('strong').innerText(),role==='admin'?/131/:/134/);
    await csv();
    // A settings-only revision should be detected by the usual status poll
    // and preserve the reader's horizon, selected metric, scenario and shop.
    await horizon.selectOption('week');
    await card('gross').click();
    await scenario('high').click();
    await shop.selectOption('demo-1');
    data.forecast.version++;
    data.forecast.history=[{d:'2026-12-18',orders:4,gross:40000,net:4000,issuedAt:'2026-12-17T20:00:00Z'}];
    await Promise.all([page.waitForNavigation(),page.evaluate(()=>window.checkStatus())]);
    assert.equal(await horizon.inputValue(),'week');
    assert.equal(await card('gross').getAttribute('aria-pressed'),'true');
    assert.equal(await scenario('high').getAttribute('aria-pressed'),'true');
    assert.equal(await shop.inputValue(),'demo-1');
    assert.match(await page.innerText('.fc-score'),/80,00 lei/);
    await fits(page);
    await page.click('[data-page="restaurants"]');
    assert.ok(await page.locator('#range').isVisible());
    await page.click('[data-page="forecast"]');
    assert.equal(await horizon.inputValue(),'week');
    // Signs describe actual minus expected. Opposite errors never cancel in the mean.
    data=withDailyForecasts();
    await page.clock.setFixedTime(new Date('2026-12-22T10:05:00Z'));
    await page.reload();
    const deviations=()=>page.locator('.fc-accuracy .fc-list > div:not(.fc-list-head) > span:last-child')
      .evaluateAll(cells=>cells.map(c=>[c.textContent.trim(),c.dataset.direction]));
    assert.deepEqual(await deviations(),[['+3,5','above'],['−2,5','below'],['+3,5','above']]);
    assert.match(await page.innerText('.fc-accuracy .fc-score'),/3,2/);
    const directions=()=>page.locator('.fc-accuracy .fc-directions span').allTextContents();
    assert.deepEqual(await directions(),['2 zile peste estimare','1 zi sub estimare']);
    for(const [direction,mark] of [['above','rise'],['below','fall']]){
      const arrow=page.locator(`.fc-directions [data-direction="${direction}"] svg.gg-icon.gg-${mark}`);
      assert.ok(await arrow.isVisible());
      assert.equal(await arrow.getAttribute('aria-hidden'),'true');
    }
    await fits(page);
    if(process.argv.includes('--screenshots'))await page.locator('.fc-accuracy').screenshot({
      path:fileURLToPath(new URL('forecast-accuracy-'+width+'.png',out)),animations:'disabled'});
    await card('gross').click();
    assert.deepEqual(await deviations(),[['+15,00 lei','above'],['−22,50 lei','below'],['0,00 lei','equal']]);
    assert.match(await page.innerText('.fc-accuracy .fc-score'),/12,50 lei/);
    assert.deepEqual(await directions(),['1 zi peste estimare','1 zi sub estimare','1 zi la nivelul estimat']);
    assert.equal(await page.locator('.fc-directions [data-direction="equal"] svg').count(),0);
    await card('net').click();
    assert.deepEqual(await deviations(),[['+0,90 lei','above'],['−10,00 lei','below']]);
    assert.match(await page.innerText('.fc-accuracy .fc-score'),/5,45 lei/);
    assert.deepEqual(await directions(),['1 zi peste estimare','1 zi sub estimare']);
    await fits(page);
    // A sub-tenth difference must not produce a signed zero or a colored miss.
    data.forecast.history.at(-1).orders=7.004;
    await page.reload();
    await card('orders').click();
    assert.deepEqual((await deviations())[0],['0','equal']);
    // At 22:00 on New Year's Eve the last day is still incomplete. Only
    // the 12 full days (19-30 December) can be compared with the projection.
    data=january();
    data.forecast.monthly.pop();
    Object.assign(data,{end:'2026-12-30',partialDay:'2026-12-31',
      refreshed:'2026-12-31T20:00:00.000Z',syncedAt:'2026-12-31T20:00:05.000Z'});
    data.restaurants.asOf='2026-12-31T18:00:00.000Z';
    await page.clock.setFixedTime(new Date('2026-12-31T20:05:00Z'));
    await page.reload();
    assert.equal((await baseline('orders'))[0],'155');
    await page.selectOption('#fc-reference','base');
    assert.deepEqual(await baseline('orders'),['140','—','—','—']);
    assert.deepEqual(await futureOrders(),['60','36','-24','66,7%']);
    // Completing December adds 39 real orders, 312,000 bani gross and 31,200
    // bani net. Compare these with the future-only component of the baseline.
    data=january();
    await page.clock.setFixedTime(new Date('2027-01-01T20:05:00Z'));
    await page.reload();
    const month=page.locator('#fc-month');
    await month.selectOption('2027-01');
    assert.deepEqual(await baseline('orders'),['150','—','—','—']);
    await month.selectOption('2026-12');
    await page.selectOption('#fc-reference','base');
    const orders=await baseline('orders');
    assert.deepEqual(orders,['140','114','-26','22,8%']);
    assert.deepEqual(await baseline('gross'),['12.500 lei','9.120,00 lei','-3.380,00 lei','37,1%']);
    assert.deepEqual(await baseline('net'),['1.250 lei','912,00 lei','-338,00 lei','37,1%']);
    assert.deepEqual(await futureOrders(),['65','39','-26','66,7%']);
    await fits(page);
    await screenshot(page,'archive-'+width);
    await scenario('low').click();
    assert.equal(await month.inputValue(),'2026-12');
    assert.deepEqual(await baseline('orders'),orders);
    await month.selectOption('2027-01');
    assert.deepEqual(await futureOrders(),[]);
    // Re-evaluate the option after the calendar changes, including 29 February.
    assert.equal(await horizon.locator('option[value="next"]').innerText(),'Anul 2028');
    await horizon.selectOption('next');
    assert.equal(await chart.getAttribute('aria-valuemax'),'366');
    assert.ok(!await annualPlan.isVisible());
    assert.ok(!await annualBudget.isVisible());
    assert.match(await csv('2028-01-01','2028-12-31'),/2028-02-29;/);
    await fits(page);
    // The pinned 2027 reference follows that year into the current-year
    // horizon. The completed January had 90 orders, compared to 120 pinned.
    for(let i=2;i<=31;i++){
      const d='2027-01-'+String(i).padStart(2,'0');
      data.days.push({...days[0],d});
      for(const row of rows.slice(0,2))data.restaurants.rows.push({...row,d});
    }
    Object.assign(data,{end:'2027-01-31',partialDay:'2027-02-01',
      refreshed:'2027-02-01T10:00:00.000Z',syncedAt:'2027-02-01T10:00:05.000Z'});
    data.restaurants.asOf='2027-02-01T09:00:00.000Z';
    await page.clock.setFixedTime(new Date('2027-02-01T10:05:00Z'));
    await page.reload();
    await horizon.selectOption('year');
    assert.equal(await annualRows.count(),12);
    assert.ok(await annualRows.first().isDisabled());
    assert.match(await annualRows.first().innerText(),/Realizat/);
    await compareAnnual.selectOption('revised');
    assert.deepEqual((await annualRows.first().locator('span').allTextContents()).slice(1),
      ['90','7.200 lei','720 lei','160','77,8%']);
    await compareAnnual.selectOption('original');
    assert.deepEqual((await annualRows.first().locator('span').allTextContents()).slice(1),
      ['90','7.200 lei','720 lei','120','33,3%']);
    assert.ok(await annualRows.nth(1).isEnabled());
    assert.match(await annualRows.nth(1).innerText(),/Parțial/);
    assert.equal(await annualRows.nth(1).locator('span').last().innerText(),'—');
    await fits(page);
    // Introducing 21 first-time repeat customers changes the projection, not
    // the historical pace, original archive, or unconstrained plan scenario.
    data=withRepeatCustomers();
    await page.clock.setFixedTime(new Date('2026-12-18T20:05:00Z'));
    await page.reload();
    await horizon.selectOption('next');
    const orderCount=async()=>Number((await card('orders').locator('strong').innerText()).replace(/\D/g,''));
    const projected=await orderCount();
    // 21 repeat payers in 14 days => 45 per 30 days, or +4.5 orders/day
    // per month. January starts at +2.25 and July first crosses 30.
    assert.equal(projected,11540);
    assert.match(await annualPlan.innerText(),/45,0 gospodării/);
    assert.match(await staff.innerText(),/184 (?:de )?zile/);
    assert.match(await staff.innerText(),/1 iul/);
    // July averages 33.75, August 38.25. Jul 31–Aug 6 first clears
    // 37 per day. Aug 7–13 confirms it, so the switch is on Aug 14.
    assert.match(await staff.innerText(),/14 aug/);
    await checkPayroll(5306772,2653386,11540.25);
    const growthCsv=await csv('2027-01-01','2027-12-31');
    assert.match(growthCsv,/2027-01-01;Proiecție;6,75;/);
    assert.match(growthCsv,/2027-06-30;Proiecție;29,25;.*;Nealocat;1;0,00/);
    assert.match(growthCsv,/2027-07-01;Proiecție;33,75;.*;Flexibil;2;0,00/);
    assert.match(growthCsv,/2027-08-13;Proiecție;38,25;.*;Flexibil;2;0,00/);
    assert.match(growthCsv,/2027-08-14;Proiecție;38,25;.*;Normă întreagă;2;0,00/);
    await staff.locator('[data-fc-staff="2027-07-01"]').click();
    assert.match(await page.innerText('.fc-day-staff'),/2 curieri/);
    assert.match(await page.innerText('.fc-day-staff'),/Flexibil/);
    assert.equal(await page.locator('[data-fc-day="2027-07-01"]').getAttribute('aria-pressed'),'true');
    await staff.locator('[data-fc-staff="2027-09-01"]').click();
    assert.match(await page.innerText('.fc-day-staff'),/2 curieri/);
    assert.match(await page.innerText('.fc-day-staff'),/Normă întreagă/);
    await staff.locator('[data-fc-staff="2027-06-01"]').click();
    assert.match(await page.innerText('.fc-day-staff'),/1 curier/);
    await annualBudget.locator('summary').filter({hasText:'Curieri, salarii'}).click();
    assert.match(await annualBudget.locator('.fc-month-cost>div').nth(7).innerText(),/31 \/ 31/);
    await fits(page);
    if(process.argv.includes('--screenshots'))await page.waitForSelector('#notice.visible',{state:'hidden',timeout:7000});
    await screenshot(page,'growth-'+width);
    await scenario('low').click();
    assert.equal(await orderCount(),1643);
    assert.match(await staff.innerText(),noSwitch);
    await checkPayroll(5306772,0,1642.5);
    await scenario('high').click();
    assert.equal(await orderCount(),22932);
    assert.match(await staff.innerText(),/13 feb/);
    await checkPayroll(5306772,4864541,22932);
    await scenario('base').click();
    assert.equal(await orderCount(),projected);
    assert.match(await staff.innerText(),/14 aug/);
    await checkPayroll(5306772,2653386,11540.25);
    if(role==='admin'){
      // Hourly peak assumptions must not cap daily demand or payroll.
      data.forecast.capacity=1;
      await page.reload();
      await horizon.selectOption('next');
      assert.equal(await orderCount(),projected);
      await checkPayroll(5306772,2653386,11540.25);
      assert.match(await csv('2027-01-01','2027-12-31'),/2027-07-01;Proiecție;33,75;.*;Flexibil;2;0,00/);
      // The card processing rate needs reconciled fees. A missing application
      // fee also prevents estimating the delivery fee.
      const pending=data.restaurants.rows.at(-1);
      Object.assign(pending,{fees:null,net:null,missing:1});
      await page.reload();
      await horizon.selectOption('next');
      assert.deepEqual(await delivery.allTextContents(),['9,00 lei','5,00 lei','14,00 lei','—']);
      assert.equal(await card('net').locator('strong').innerText(),'—');
      pending.app=null;
      await page.reload();
      await horizon.selectOption('next');
      assert.equal(await delivery.count(),0);
      assert.match(await annualBudget.innerText(),/reconcilierea comisioanelor/);
      await fits(page);
      // Exactly 37/day qualifies for flexible cover but never a permanent hire.
      data=atWeeklyThreshold();
      await page.reload();
      await horizon.selectOption('next');
      assert.equal(await orderCount(),13505);
      assert.match(await staff.innerText(),noSwitch);
      assert.match(await csv('2027-01-01','2027-12-31'),/2027-12-31;Proiecție;37,00;.*;Flexibil;2;0,00/);
      await checkPayroll(5306772,5306772,13505);
      // The same calendar month has days with 30, 15, 0 and 45 orders.
      // Use 26/28 of February's second salary and CAM unless full is set.
      data=structuredClone(fixture);
      data.forecast.schedules=[
        {d:'2027-02-01',key:'demo-1',from:0,to:0},
        {d:'2027-02-02',key:'demo-0',from:0,to:0},
        ...names.map((_,id)=>({d:'2027-02-03',key:'demo-'+id,from:0,to:0})),
        {d:'2027-02-17',key:'demo-0',from:0,to:0}
      ];
      await page.reload();
      await horizon.selectOption('next');
      await scenario('high').click();
      assert.equal(await orderCount(),22812);
      assert.match(await staff.innerText(),/332 (?:de )?zile/);
      assert.match(await staff.innerText(),/1 feb/);
      assert.match(await staff.innerText(),/17 feb/);
      const feb=await csv('2027-01-01','2027-12-31');
      assert.match(feb,/2027-02-01;Plan integral;30,00;.*;Flexibil;2;0,00/);
      assert.match(feb,/2027-02-02;Plan integral;15,00;.*;Nealocat;1;0,00/);
      assert.match(feb,/2027-02-03;Plan integral;0,00;.*;Nealocat;0;0,00/);
      assert.match(feb,/2027-02-16;Plan integral;45,00;.*;Flexibil;2;0,00/);
      assert.match(feb,/2027-02-17;Plan integral;15,00;.*;Normă întreagă;2;0,00/);
      await checkPayroll(5306772,4832953,22812);
      const before=posts.length;
      await full.check();
      await checkPayroll(5306772,4864541,22812);
      assert.match(await staff.innerText(),/17 feb/);
      await full.uncheck();
      await checkPayroll(5306772,4832953,22812);
      assert.equal(posts.length,before);
      // With no historical activity on Mondays, the example's 22,932 orders
      // imply more than 80 on some other days. Only 21,692 fit the fleet.
      data=structuredClone(fixture);
      const active=({d})=>d!=='2026-12-07'&&d!=='2026-12-14';
      data.days=data.days.filter(active);
      data.restaurants.rows=data.restaurants.rows.filter(active);
      await page.reload();
      await horizon.selectOption('next');
      await scenario('high').click();
      assert.equal(await orderCount(),22932);
      // The second position remains funded on every Monday from Feb 13.
      assert.match(await staff.innerText(),/13 feb/);
      assert.match(await staff.innerText(),/332 (?:de )?zile/);
      await checkPayroll(5306772,4832953,21692);
      const peaks=await csv('2027-01-01','2027-12-31');
      assert.match(peaks,/2027-06-01;Plan integral;83,08;.*;Normă întreagă;2;3,08/);
      assert.match(peaks,/2027-06-07;Plan integral;0,00;.*;Normă întreagă;0;0,00/);
      assert.match(peaks,/2027-12-27;Plan integral;0,00;.*;Normă întreagă;0;0,00/);
      await annualBudget.locator('summary').filter({hasText:'Curieri, salarii'}).click();
      assert.match(await annualBudget.locator('.fc-month-cost>div').nth(12).innerText(),/31 \/ 31/);
      // Thursday/Friday service only. Once demand is capped at 80 on each
      // active day, every observed week has just 160/7 deliveries per day.
      data=structuredClone(fixture);
      const twoDays=({d})=>[4,5].includes(new Date(d).getUTCDay());
      data.days=data.days.filter(twoDays);
      data.restaurants.rows=data.restaurants.rows.filter(twoDays);
      await page.reload();
      await horizon.selectOption('next');
      await scenario('high').click();
      assert.equal(await orderCount(),22932);
      assert.match(await staff.innerText(),noSwitch);
      assert.match(await staff.innerText(),/105 (?:de )?zile/);
      await checkPayroll(5306772,1526749,8400);
      const limited=await csv('2027-01-01','2027-12-31');
      assert.match(limited,/2027-02-26;Plan integral;157,50;.*;Flexibil;2;77,50/);
      assert.match(limited,/2027-12-31;Plan integral;.*;Flexibil;2;/);
      // If every restaurant is closed, neither salary nor overhead vanishes.
      data=structuredClone(fixture);
      data.forecast.schedules=Array.from({length:365},(_,i)=>
        new Date(Date.UTC(2027,0,i+1)).toISOString().slice(0,10)
      ).flatMap(d=>names.map((_,id)=>({d,key:'demo-'+id,from:0,to:0})));
      await page.reload();
      await horizon.selectOption('next');
      assert.equal(await orderCount(),0);
      assert.match(await staff.innerText(),noSwitch);
      await checkPayroll(5306772,0,0);
      await july.check();
      assert.equal(await orderCount(),0);
      await checkPayroll(5475486,0,0);
    }
    assert.deepEqual(errors,[]);
    await page.close();
    console.log('OK · Previziuni',role,width);
  }
}finally{await browser.close()}
