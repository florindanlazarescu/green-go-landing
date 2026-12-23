// Run node build.mjs --demo then node tests/business.cjs. All checks run offline.
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const {pathToFileURL}=require('node:url');
const {chromium}=require(require.resolve('playwright',{paths:[
  __dirname,path.join(require('node:os').homedir(),'.cache/codex-runtimes/codex-primary-runtime/dependencies/node')
]}));
const snapshot=require('./sample.cjs');
const url=pathToFileURL(path.resolve(__dirname,'../demo.html')).href;
const {end,partialDay}=snapshot;
const gap=(later,earlier)=>(Date.parse(later)-Date.parse(earlier))/864e5;
const shift=(day,n)=>new Date(Date.parse(day)+n*864e5).toISOString().slice(0,10);
const sum=(rows,key)=>rows.reduce((total,row)=>total+Number(row[key]),0);
const amount=text=>Number(text.replace(/\./g,'').replace(',','.').replace(/[^\d.-]/g,''));
const round=(x,places=2)=>Number(new Intl.NumberFormat('en-US',{useGrouping:false,maximumFractionDigits:places}).format(x));

// Count unique people from their LAST active day in the range. Compute exact
// frequency groups by subtracting adjacent "at least N" populations.
function expectedClients(a,b){
  const rows=snapshot.contacts.filter(e=>e.d>=a&&e.d<=b);
  const last=rows.filter(e=>!e.next_d||e.next_d>b);
  const unique=sum(last,'contacts');
  const repeats=sum(last.filter(e=>e.prev_d>=a||e.second_d===e.d),'contacts');
  const first=rows.filter(e=>!e.prev_d||e.prev_d<a);
  const counts=[unique,repeats,...['third_d','fourth_d','fifth_d'].map(k=>
    sum(first.filter(e=>e[k]&&e[k]<=b),'contacts')),0];
  const frequency=counts.slice(0,5).map((count,i)=>count-counts[i+1]);
  const fresh=rows.filter(e=>!e.prev_d);
  const retention=days=>{
    const mature=fresh.filter(e=>gap(end,e.d)>=days);
    const returned=mature.filter(e=>gap(e.next_d,e.d)>=1&&gap(e.next_d,e.d)<=days);
    return [sum(mature,'contacts'),sum(returned,'contacts')];
  };
  return {unique,repeats,frequency,newClients:sum(fresh,'contacts'),payments:sum(rows,'payments'),
    value:sum(rows,'known_gross')/(100*unique),retention};
}
async function download(page,selector,slug){
  const [file]=await Promise.all([page.waitForEvent('download'),page.click(selector)]);
  assert.ok(file.suggestedFilename().includes(slug));
  const content=await fs.readFile(await file.path(),'utf8');
  return content.trim().split(/\r?\n/).map(line=>line.split(';'));
}
async function clients(page,a,b){
  const c=expectedClients(a,b);
  assert.ok(c.unique);
  const values=(await page.locator('.customer-stats .big').allInnerTexts()).map(amount);
  const rate=round(100*c.repeats/c.unique,1);
  assert.deepEqual(values,[c.unique,c.repeats,rate,round(c.payments/c.unique)]);
  const rows=await download(page,'#customer-summary','clienti-sumar');
  assert.equal(rows.length,2);
  assert.equal(rows[0].length,rows[1].length);
  const csv=Object.fromEntries(rows[0].map((k,i)=>[k,rows[1][i]]));
  const numeric=key=>{
    assert.ok(csv[key],key+' missing');
    return amount(csv[key]);
  };
  assert.deepEqual([csv['De la'],csv['Până la']],[a,b]);
  assert.deepEqual(['Clienți unici','Clienți cu 2+ plăți','Recurență (%)','Plăți / client'].map(numeric),values);
  assert.equal(numeric('Noi în interval'),c.newClients);
  assert.equal(numeric('Activi înainte de interval'),c.unique-c.newClients);
  assert.equal(numeric('Plăți identificate'),c.payments);
  assert.deepEqual((await page.locator('.freq-line b').allInnerTexts()).map(amount),c.frequency);
  assert.deepEqual(['O plată','2 plăți','3 plăți','4 plăți','5+ plăți'].map(numeric),c.frequency);
  assert.equal(amount(await page.innerText('.client-value strong')),round(c.value));
  assert.equal(numeric('Brut / client (lei)'),round(c.value));
  for(const days of [7,30]){
    const [eligible,returned]=c.retention(days);
    assert.equal(numeric('Eligibili '+days+' zile'),eligible);
    assert.equal(numeric('Reveniți în '+days+' zile'),returned);
    const column='Retenție '+days+' zile (%)';
    const panel=page.locator('.retention-line').nth(days===7?0:1);
    const visible=await panel.locator('strong').innerText();
    if(eligible){
      assert.deepEqual((await panel.locator('span').innerText()).match(/\d+/g).map(Number),[returned,eligible]);
      assert.equal(amount(visible),round(100*returned/eligible,1));
      assert.equal(numeric(column),amount(visible));
    }else{
      assert.equal(visible,'—');
      assert.equal(csv[column],'');
    }
  }
}

async function compareToday(page){
  const cutoff=Number(new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Bucharest',hour:'2-digit',hourCycle:'h23'}).format(new Date(snapshot.refreshed)));
  const byTime=d=>{
    const day=snapshot.days.find(row=>row.d===d);
    const entries=day?.hours?.split(',')||[];
    const rows=entries.map(e=>e.split(':').map(Number)).filter(([hour])=>hour<cutoff);
    const values=(day?.amounts?.split(',')||[]).flatMap(entry=>{
      const [hour,price,count]=entry.split(':').map(Number);
      return hour<cutoff?Array(count).fill(price):[];
    }).sort((a,b)=>a-b);
    assert.equal(values.length,sum(rows,1));
    const mid=Math.floor(values.length/2);
    const median=values.length?(values[mid]+values[values.length-1-mid])/200:null;
    return {n:sum(rows,1),gross:sum(rows,2)/100,median};
  };
  const cur=byTime(partialDay),prior=byTime(shift(partialDay,-7));
  if(!cutoff){
    assert.equal(await page.locator('.day-compare').count(),0);
    return;
  }
  assert.ok((await page.innerText('.day-compare')).includes(String(cutoff).padStart(2,'0')+':00'));
  const table=await page.locator('.compare-table>div').evaluateAll(nodes=>nodes.slice(1).map(row=>
    [...row.children].slice(1).map(el=>el.innerText)));
  assert.deepEqual(table[0].map(amount),[cur.n,prior.n]);
  assert.deepEqual(table[1].map(amount),[cur.gross,prior.gross]);
  assert.deepEqual(table[2].map(text=>text==='—'?null:amount(text)),[cur.median,prior.median]);
  assert.equal(amount(await page.locator('.compare-change').evaluate(el=>el.firstChild.textContent)),round(cur.gross-prior.gross));
}

async function deliveries(page){
  const template=await download(page,'#orders-template','model-livrari');
  const header='data;livrate;anulate;minute_livrare_total';
  assert.equal(template[0].join(';'),header);
  assert.deepEqual(template.slice(1),Array.from({length:7},(_,i)=>[shift(end,i-6),'','','']));
  const upload=data=>page.setInputFiles('#orders-file',{name:'livrari.csv',mimeType:'text/csv',buffer:Buffer.from(data)});
  const sample=[[15,2,218],[11,1,160],[20,1,297],[0,2,0],[16,1,246],[21,1,315],[17,2,264]];
  const dates=sample.map((stats,i)=>[shift(end,i-6),...stats].join(';'));
  const valid=['\uFEFF'+header,...dates].join('\r\n');
  await upload(valid);
  await page.waitForSelector('#orders-clear');
  const results=async()=> (await page.locator('.orders dd').allInnerTexts()).map(amount);
  const delivered=sum(sample,0),cancelled=sum(sample,1);
  const expected=[delivered,cancelled,round(100*cancelled/(delivered+cancelled),1),round(sum(sample,2)/delivered,1)];
  assert.deepEqual(await results(),expected);
  for(const malformed of [valid+'\n'+dates[0],header+'\n2025-02-30;1;0;16',header+'\n'+end+';0;1;15',
    header+'\n'+end+';12;-1;113',header+';email\n'+dates[0]+';unexpected',header+'\n'+shift(end,2)+';4;1;66']){
    await upload(malformed);
    await page.waitForFunction(()=>document.querySelector('#orders-file').files.length===0);
    assert.ok(await page.locator('#notice.visible').isVisible());
    assert.deepEqual(await results(),expected,'Rejected upload must preserve prior valid data');
  }
  await page.click('#orders-clear');
  assert.equal(await page.locator('.orders dd').count(),0);
  assert.equal(await page.locator('#orders-clear').count(),0);
}

async function check(browser,width){
  const issues=[];
  const context=await browser.newContext({viewport:{width,height:900},locale:'ro-RO',timezoneId:'Europe/Bucharest',
    isMobile:width<600,hasTouch:width<600,reducedMotion:'reduce',offline:true,serviceWorkers:'block'});
  try{
    await context.route(/^https?:\/\//i,route=>{
      issues.push('Unexpected request: '+new URL(route.request().url()).origin);
      return route.abort();
    });
    const page=await context.newPage();
    page.setDefaultTimeout(5000);
    page.on('pageerror',err=>issues.push(err.message));
    page.on('console',m=>{if(m.type()==='error')issues.push(m.text())});
    await page.clock.setFixedTime(new Date(snapshot.refreshed));
    await page.goto(url);
    const select=async days=>{await page.click('#range');await page.click('[data-days="'+days+'"]')};
    const layout=async()=>assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'Overflow '+width);
    if(partialDay){
      await select('today');
      await compareToday(page);
      await layout();
    }
    await select(7);
    await page.click('[data-page="customers"]');
    for (const days of [7,14,'all']){
      if(days!==7)await select(days);
      await clients(page,days==='all'?snapshot.days[0].d:shift(end,1-days),end);
      await layout();
    }
    await select(7);
    await page.click('[data-page="activity"]');
    await deliveries(page);
    await layout();
    assert.deepEqual(issues,[]);
    console.log('OK · GreenGO business · '+width+'px');
  }finally{await context.close()}
}

(async()=>{
  const browser=await chromium.launch({channel:'chrome',headless:true});
  try {for(const width of [1440,390])await check(browser,width)}
  finally{await browser.close()}
})().catch(err=>{console.error(err);process.exitCode=1});
