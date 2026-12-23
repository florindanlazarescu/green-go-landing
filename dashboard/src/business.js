// The comparison uses the same local hours on both dates, even across a DST change.
function timeComparison(){
  if(now.a!==now.b||now.b!==partialDay||!hasToday())return '';
  const c=sameHourComparison(now.b);
  if(!c)return '<p class="note">Comparația pe ore va fi disponibilă după prima oră completă, dacă există date pentru săptămâna trecută.</p>';
  const {prior,today,through}=c;
  const delta=today.gross-prior.gross;
  const cutoff=String(through).padStart(2,'0')+':00';
  const displayRow=(label,k,format)=>`<div><span>${label}</span><b>${format(today[k])}</b><span>${format(prior[k])}</span></div>`;
  const decrease=prior.gross>0&&delta/prior.gross<=-.3&&prior.n>=5;
  return `<article class="card panel day-compare">
    <div><h2>Azi și ${dateLabel(prior.d)} · aceleași ore</h2>
      <p class="note">Comparăm aceleași ore, de la 00:00 până la ${cutoff}. Sunt incluse doar orele încheiate.</p>
      <div class="compare-change ${delta<0?'negative':''}">${delta>0?'+':''}${cash(delta)} <small>${prior.gross?percent(delta/prior.gross):'Fără bază procentuală'}</small></div>
      <small>Diferență de încasări brute</small>
    </div>
    <div class="compare-table">
      <div><span>Indicator</span><strong>Azi · ${dateLabel(today.d)}</strong><strong>${dateLabel(prior.d,true)}</strong></div>
      ${displayRow('Plăți','n',v=>fmt(v))}
      ${displayRow('Brut','gross',cash)}
      ${displayRow('Mediana','median',medianCash)}
    </div>
    ${decrease?'<p class="business-warning">Încasările au scăzut cu cel puțin 30% față de aceeași zi din săptămâna trecută. Comparația se activează de la 5 plăți în ziua de referință. Verifică și volumul din celelalte săptămâni.</p>':''}
  </article>`;
}

function loyaltyPanels(){
  const c=now.cust;
  if(!c.unique)return '';
  if(!c.frequency)return '<div class="panel card"><h2>Frecvență și fidelizare</h2><p class="note">Indicatorii vor apărea după prima sincronizare cu istoricul extins.</p></div>';
  const names=['O plată','2 plăți','3 plăți','4 plăți','5+ plăți'];
  const freq=c.frequency.map((n,i)=>`<div class="freq-line">
    <span>${names[i]}</span><div class="track" aria-hidden="true"><i style="width:${100*n/c.unique}%"></i></div>
    <b>${fmt(n)}</b><span>${percent(n/c.unique)}</span>
  </div>`).join('');
  const visits=days=>{
    const v=c['retention'+days];
    const mature=v?.eligible>0;
    return `<div class="retention-line"><div><b>În ${days===7?'7 zile':'30 de zile'}</b><strong>${mature?percent(v.rate):'—'}</strong></div>
      <div class="track" aria-hidden="true"><i style="width:${mature?100*v.rate:0}%"></i></div>
      <span>${mature?fmt(v.returned)+' din '+fmt(v.eligible)+' clienți eligibili':c.fresh?'Niciun client nou cu intervalul de observare încheiat.':'Nu sunt clienți noi în interval.'}</span></div>`;
  };
  return `<div class="split equal loyalty">
    <article class="card panel"><div class="panel-top"><h2>Frecvența plăților</h2>${tool('Fiecare client este numărat o singură dată în funcție de numărul de plăți din perioada selectată.')}</div>
    <div class="freq">${freq}</div>
    <div class="client-value"><span>Încasări brute / client</span><strong>${cash(c.valuePerCustomer)}</strong></div></article>
    <article class="card panel"><h2>Clienți noi care revin</h2>
      ${visits(7)}${visits(30)}
      <p class="note">Urmărim clienții cu prima plată în intervalul ales. O revenire înseamnă o plată într-o altă zi din următoarele 7 sau 30 de zile. Includem doar perioadele încheiate până la ${dateLabel(lastDay,true)}, chiar dacă se termină după intervalul selectat.</p>
      ${!c.retention7?.eligible&&span(firstDay,fortnightEnd())>=14&&now.a>move(fortnightEnd(),-13)?'<button class="link" id="older-cohort">Vezi ultimele 14 zile</button>':''}
    </article>
    </div>
    ${clientEvolution()}`;
}

function clientEvolution(){
  if(now.rows.length<=8)return '';
  const size=Math.max(1,Math.ceil(now.rows.length/8));
  let end=now.b,parts=[];
  while(end>=now.a){
    const from=move(end,1-size);
    const start=from<now.a?now.a:from;
    const c=report(start,end).cust;
    parts.unshift({a:start,b:end,fresh:c.fresh,back:c.back});
    end=move(start,-1);
  }
  const max=Math.max(1,...parts.map(p=>p.fresh+p.back));
  return `<article class="card panel client-evolution"><h2>Evoluția clienților pe intervale</h2>
    <p class="note">O singură apariție per client în fiecare grup. „Existenți” înseamnă că au plătit înainte de începutul acelui grup. Valorile nu se însumează între grupuri.</p>
    <div class="trend-line header-line"><span>Perioada</span><span></span><b>Noi</b><b>Existenți</b></div>
    ${parts.map(p=>`<div class="trend-line"><span>${interval(p.a,p.b)}${span(p.a,p.b)<size||p.b===partialDay?' *':''}</span><div class="track" aria-hidden="true"><i style="width:${100*p.fresh/max}%"></i><i style="width:${100*p.back/max}%"></i></div><b>${fmt(p.fresh)}</b><b>${fmt(p.back)}</b></div>`).join('')}
    ${now.rows.length%size||now.b===partialDay?'<p class="note">* Grup mai scurt sau cu date parțiale.</p>':''}
    </article>`;
}

function clientSummaryCSV(){
  const c=now.cust;
  const decimal=(x,digits=2)=>x==null?'':new Intl.NumberFormat('ro-RO',{minimumFractionDigits:digits,maximumFractionDigits:digits,useGrouping:false}).format(x);
  const rate=x=>x==null?'':decimal(100*x,1);
  const fields=['De la','Până la','Date Stripe (ora României)','Zile complete până la','Clienți unici','Noi în interval','Activi înainte de interval','Plăți identificate','Clienți cu 2+ plăți','Recurență (%)','Plăți / client','Brut / client (lei)','O plată','2 plăți','3 plăți','4 plăți','5+ plăți'];
  const values=[now.a,now.b,timestamp,lastDay,c.unique,c.fresh,c.back,c.known,c.repeatCustomers,rate(c.recurrenceRate),decimal(ratio(c.known,c.unique)),c.valuePerCustomer==null?'':decimal(c.valuePerCustomer/100),...(c.frequency||Array(5).fill(null))];
  for(const days of [7,30]){
    const v=c['retention'+days];
    fields.push('Eligibili '+days+' zile','Reveniți în '+days+' zile','Retenție '+days+' zile (%)');
    values.push(v?.eligible,v?.returned,rate(v?.rate));
  }
  if(typeof customerInsights!=='undefined')customerInsights.extendSummary(fields,values,rate);
  saveCSV([fields,values],'clienti-sumar','Sumar clienți exportat');
}

const hostedDashboard=typeof SYNC_ENABLED!=='undefined';
const ownerView=()=>!hostedDashboard||!!$('#refresh');
function syncSchedule(at){
  const [h,m]=roTime.format(at).split(':').map(Number);
  const localDay=roCalendar.format(at);
  const latest=h-(m<15?1:0);
  const due=latest<12?move(localDay,-1)+' 22:00':localDay+' '+hh(Math.min(22,latest));
  const liveTime=typeof ordersView!=='undefined'&&ordersView.refreshed();
  const synced=new Date(liveTime||SNAPSHOT.syncedAt||SNAPSHOT.refreshed);
  const late=roCalendar.format(synced)+' '+roTime.format(synced)<due;
  const lag=!liveTime&&synced-new Date(SNAPSHOT.refreshed)>=3*3600000;
  const next=(h>=22?'mâine, ':'azi, ')+hh(h>=22?12:Math.max(12,h+1));
  return {next,late,lag};
}
function syncAdvice(code){
  return ({INCOMPLETE:'Date incomplete. Verifică diferențele față de istoricul valid.',STRIPE_ACCESS:'Verifică permisiunea de citire în Stripe.',STALE:'Așteaptă o versiune mai recentă a datelor Stripe.',TIMEOUT:'Timp depășit. Reîncearcă mai târziu.',ACCESS:'Reautentifică-te.',FETCH:'Verifică internetul.',WAIT:'Așteaptă un minut.'})[code]||'Verifică disponibilitatea serviciului și reîncearcă.';
}
function syncDescription(mode,extra){
  if(!SYNC_ENABLED)return 'Sincronizarea cu Stripe nu este configurată. Sunt afișate ultimele date disponibile.';
  const schedule='la fiecare oră fixă, de la 12:00 până la 22:00 inclusiv, ora României.';
  if(mode!=='live'&&mode!=='direct')return 'Actualizarea automată pornește zilnic '+schedule+extra;
  const events=mode==='live'?'Stripe trimite notificări despre plăți și rambursări la orice oră. La primirea lor, dashboardul preia datele direct din Stripe. Cât timp pagina este vizibilă, caută un raport nou la fiecare 15 secunde. ':'';
  return events+'Verificăm plățile direct prin API-ul Stripe '+schedule+' La 12:00 verificăm și istoricul zilelor încheiate prin interogări SQL.'+extra;
}
function reportStatus(){
  const state=window.greenSyncStatus||{};
  const admin=ownerView()&&hostedDashboard;
  const mode=hostedDashboard&&SYNC_ENABLED?state.mode:null;
  const check=admin&&(mode==='live'||mode==='direct')?state.reconciliation:null;
  const {next,late,lag}=syncSchedule(new Date());
  const health=$('#report-health');
  const issue=late?'Sincronizare întârziată. Vezi ultimul raport valid.':lag?'La preluare, datele Stripe aveau o întârziere de cel puțin 3 ore.':'';
  const menuIssue=typeof active!=='undefined'&&active==='restaurants'
    ? state.restaurantPending?'Verificăm datele restaurantelor în Stripe Connect…'
      :state.restaurantError?'Ultima verificare Stripe Connect nu a reușit. Unele valori pot fi incomplete.':''
    :'';
  const notice=issue||(check?.ok===false?'Verificarea zilnică a istoricului nu a reușit.':'')||menuIssue;
  health.hidden=!notice;
  if(health.textContent!==notice)health.textContent=notice;
  const box=$('#sync-history');
  if(!box)return;
  const upcoming=mode==='live'||mode==='direct'?'Următoarea verificare · ':'Următoarea sincronizare · ';
  const label=hostedDashboard&&!SYNC_ENABLED?'Sincronizare oprită':state.running?'Sincronizare în curs…':upcoming+next;
  const info=$('#sync-info');
  if(hostedDashboard&&info)info.textContent=syncDescription(mode,info.dataset.note);
  const history=admin?(state.history||[]).slice(0,20):[];
  const stamp=iso=>Number.isFinite(Date.parse(iso))?localTimestamp.format(new Date(iso)):'—';
  const affected=j=>/^\d{4}-\d{2}-\d{2}$/.test(j?.affectedDay)?' Zi afectată · '+dateLabel(j.affectedDay,true)+'.':'';
  const trigger=j=>j.trigger==='webhook'?'Notificare Stripe':j.trigger==='hourly'?'Automat':'Manual';
  const entries=history.map(j=>`<li><div><b>${stamp(j.ended)}</b> · ${trigger(j)}${j.retried?' · reluare':''}</div><span>${j.failure?syncAdvice(j.failure)+affected(j):'Reușită · Date Stripe la '+stamp(j.refreshed)}</span></li>`).join('');
  const expanded=box.querySelector('details')?.open;
  const feedTime=typeof ordersView!=='undefined'&&ordersView.refreshed();
  const contents=`<h3>${label}</h3>
    <p>${feedTime?'Plăți LIVE până la '+stamp(feedTime):'Date Stripe la '+timestamp+'<br>Raport preluat la '+syncedTimestamp}</p>
    ${check?`<p>Verificare SQL · ${stamp(check.at)} · ${check.ok?'Istoric confirmat':'Istoric neconfirmat'}</p>`:''}
    ${notice?'<p class="business-warning">'+notice+'</p>':''}
    ${admin&&state.failure?'<p>'+syncAdvice(state.failure)+affected(history[0])+'</p>':''}
    ${admin?`<a href="/api/snapshot" download>Descarcă raportul pentru PC (JSON)</a>
    ${window.greenPC?'<p id="pc-state"></p><button type="button" class="btn" id="pc-file">Conectează fișierul de pe PC</button> <button type="button" id="pc-stop" class="link" hidden>Oprește copierea</button>':''}
    ${entries?`<details ${expanded?'open':''}><summary>Istoric sincronizări (${history.length})</summary><ol>${entries}</ol></details>`:''}`:''}`;
  if(box.dataset.rendered!==contents){box.innerHTML=contents;box.dataset.rendered=contents}
  window.greenPC?.display();
}

// Keep optional operational aggregates exclusively in the current page's memory.
const orderFields=['data','livrate','anulate','minute_livrare_total'];
let orders=null;
function readOrders(content){
  const [header,...lines]=content.replace(/^\uFEFF/,'').trim().split(/\r?\n/);
  const sep=header.includes(';')?';':',';
  if(header!==orderFields.join(sep)||!lines.length)throw Error('Folosește cele patru coloane din model și cel puțin o zi.');
  const result=new Map();
  for(const [index,line] of lines.entries()){
    const [day,...fields]=line.split(sep);
    const invalid=()=>{throw Error('Verifică data, valorile sau o zi duplicată la rândul '+(index+2)+'.')};
    if(!/^\d{4}-\d{2}-\d{2}$/.test(day)||!Number.isFinite(stamp(day))||move(day,0)!==day||day>roCalendar.format(new Date())||result.has(day))invalid();
    if(fields.length!==3||!fields.every(v=>/^\d{1,9}$/.test(v)))invalid();
    const [delivered,cancelled,minutes]=fields.map(Number);
    if((!delivered&&minutes)||(delivered&&!minutes))invalid();
    result.set(day,{delivered,cancelled,minutes});
  }
  return result;
}
async function loadOrders(input){
  const file=input.files[0];
  if(!file||!ownerView())return;
  try{
    if(file.size>500000)throw Error('Fișierul depășește 500 KB. Folosește doar totalurile pe zile.');
    orders=readOrders(await file.text());
    render();notify('Fișier citit în browser');
  }catch(e){notify(e instanceof DOMException?'Fișierul nu poate fi citit.':e.message);input.value=''}
}
function orderImportPanel(){
  if(!ownerView())return '';
  const rows=now.rows.map(r=>orders?.get(r.d)).filter(Boolean);
  const sum=k=>rows.reduce((s,v)=>s+v[k],0);
  const delivered=sum('delivered'),cancelled=sum('cancelled');
  const stats=[['Livrate',fmt(delivered)],['Anulate',fmt(cancelled)],['Rata anulărilor',percent(ratio(cancelled,delivered+cancelled))],['Durata medie',delivered?fmt(sum('minutes')/delivered,1)+' min':'—']];
  return `<article class="card panel orders"><h2>${ggMark('bike')}Livrări · date operaționale</h2>
  ${orders?`<p class="note">Fișierul acoperă ${rows.length} din ${now.rows.length} zile selectate. ${rows.length!==now.rows.length?'Pentru totaluri complete, adaugă și zilele lipsă.':''}</p>
  ${rows.length?`<dl>${stats.map(([k,v])=>`<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl><p class="note">Doar zilele din fișier. Rata anulărilor se raportează la totalul livrărilor și anulărilor. Durata medie include doar livrările finalizate.</p>`:''}`:''}
  <p class="note">Plățile Stripe nu confirmă livrarea. Folosește un CSV cu totaluri zilnice, fără date personale. Completează minutele însumate pentru toate livrările, inclusiv 0 pentru zilele fără livrări. Fișierul rămâne doar în această pagină până la reîncărcare.</p>
  <div class="order-tools"><button class="btn" type="button" id="orders-template">Model CSV</button><input type="file" id="orders-file" accept=".csv,text/csv" aria-label="Încarcă totalurile de livrare CSV">
  ${orders?'<button class="link" id="orders-clear">Șterge datele importate</button>':''}</div>
  </article>`;
}
