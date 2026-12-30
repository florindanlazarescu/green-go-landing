const $ = s=>document.querySelector(s);
// Reuse the courier from the same embedded logo at browser-tab size.
const brandImage=$('.brand img');
brandImage.decode().then(()=>{
  const tab=document.createElement('canvas');
  tab.width=tab.height=64;
  const pen=tab.getContext('2d');
  pen.imageSmoothingQuality='high';
  pen.drawImage(brandImage,300,32,916,687,0,8,64,48);
  $('link[rel="icon"]').href=tab.toDataURL('image/png');
}).catch(()=>{ $('link[rel="icon"]').href=brandImage.src });
const $$ = s=>Array.from(document.querySelectorAll(s));
const glyphs = {
  'gg-clipboard':'<rect x="4" y="4" width="16" height="18" rx="2"/><rect x="8" y="2" width="8" height="5" rx="2" fill="white"/><path d="M8 12h.1m3.9 0h4m-8 5h.1m3.9 0h4"/>',
  'gg-chef':'<path d="M6 15a5 5 0 1 1 1.5-9.7 5 5 0 0 1 9 0A5 5 0 1 1 18 15v6H6zm0 2h12"/>',
  'gg-late':'<path d="M21 13a9 9 0 1 0-9 8m0-14v5l3 2m4 1v3m0 3h.1"/>',
  'gg-user':'<circle cx="9" cy="7" r="4"/><path d="M2 21v-2a6 6 0 0 1 6-5h2a6 6 0 0 1 6 5v2M19 6v6m-3-3h6"/>',
  'gg-loop':'<path d="m16 2 4 4-4 4M20 6H8a5 5 0 0 0-5 5m5 11-4-4 4-4M4 18h12a5 5 0 0 0 5-5"/>',
  'gg-star':'<path fill="currentColor" fill-opacity=".29" d="m12 2.4 3.1 6.1 6.9 1-5 4.9 1.2 6.9-6.2-3.2-6.2 3.2L7 14.4 2 9.5l6.9-1Z"/>',
  'gg-gem':'<path fill="currentColor" fill-opacity=".15" d="M2 9 6.5 3.5h11L22 9 12 21Z"/><path d="M2 9h20M12 21 8.5 9 12 3.5 15.5 9 12 21"/>',
  'gg-hour':'<path d="M5 3h14M5 21h14M6 3v3c0 3 3 4 6 6-3 2-6 3-6 6v3m12 0v-3c0-3-3-4-6-6 3-2 6-3 6-6V3M9 7h6m-5 11h4"/>',
  'gg-pause':'<circle cx="12" cy="12" r="9.5"/><path stroke-width="2.9" d="M9.3 8.5v7m5.4-7v7"/>',
  'gg-live':'<path d="M2 18h20m-18 0c0-5 3.2-9 8-9s8 4 8 9M12 9V6m-2 0h4M5 21h14"/><path d="M17 6a4 4 0 0 1 2.5 3M17.5 2a8 8 0 0 1 5 5"/>',
  'gg-restaurant':'<path d="M3 3v5c0 5 8 5 8 0V3M7 3v18m13 0V3c-3.4.9-5 5.2-5 10h5"/>',
  'gg-chart':'<path d="M3 3v18h18M6 16l5-6 3 3"/><path stroke-dasharray="2 3" d="m14 13 7-9"/><path d="m16 4 5-.5.5 5"/>',
  'gg-grid':'<g fill="currentColor" stroke="none"><rect x="2" y="2" width="5.6" height="5.6" rx="1.5" opacity=".3"/><rect x="9.2" y="2" width="5.6" height="5.6" rx="1.5" opacity=".5"/><rect x="16.4" y="2" width="5.6" height="5.6" rx="1.5" opacity=".25"/><rect x="2" y="9.2" width="5.6" height="5.6" rx="1.5" opacity=".65"/><rect x="9.2" y="9.2" width="5.6" height="5.6" rx="1.5"/><rect x="16.4" y="9.2" width="5.6" height="5.6" rx="1.5" opacity=".65"/><rect x="2" y="16.4" width="5.6" height="5.6" rx="1.5" opacity=".4"/><rect x="9.2" y="16.4" width="5.6" height="5.6" rx="1.5" opacity=".3"/><rect x="16.4" y="16.4" width="5.6" height="5.6" rx="1.5"/></g>',
  'gg-check':'<circle cx="12" cy="12" r="9.5"/><path d="m7.6 12 3.1 3.2 5.9-6.5"/>',
  'gg-refund':'<path d="m7.5 3-5 5 5 5M3 8h12a6 6 0 0 1 0 12H8"/>',
  'gg-part':'<circle cx="12" cy="12" r="9.5"/><path fill="currentColor" fill-opacity=".45" d="M12 2.5v19a9.5 9.5 0 0 1 0-19Z"/>',
  'gg-flag':'<path d="M12 2 2 20h20Z M12 9v4m0 3h.01"/>',
  'gg-wallet':'<path d="M20 10V7H5a2 2 0 1 1 0-4h13v4M3 5v13c0 2 1 3 3 3h14v-4"/><rect x="13" y="10" width="9" height="7" rx="2"/><path d="M16 13.5h.1"/>',
  'gg-bag':'<path d="M4.5 7h15L21 21H3ZM8 10V6c0-5 8-5 8 0v4"/>',
  'gg-tot':'<path d="M5 2 8 4l4-2 4 2 3-2v20l-3-2-4 2-4-2-3 2ZM9 8h6m-6 4h6m-6 4h4"/>',
  'gg-coins':'<circle cx="8.5" cy="8" r="5.5"/><path d="M10 15a6 6 0 1 0 6-6m0 4v4m-2-2h4"/>',
  'gg-time':'<circle cx="12" cy="12" r="9.5"/><path d="M12 6v6l4 2"/>',
  'gg-bike':'<circle cx="5" cy="17" r="3.7"/><circle cx="19" cy="17" r="3.7"/><path d="m5 17 4-8h7l-4 8H5m7 0L8 6H6m13 11L15 4h-3"/>',
  'gg-card':'<rect x="2" y="5" width="20" height="14" rx="3"/><path d="M2 10h20M6 15h4"/>',
  'gg-target':'<circle cx="12" cy="12" r="9.5"/><circle cx="12" cy="12" r="5.2"/><circle cx="12" cy="12" r="1.2" fill="currentColor"/>',
  'gg-calendar':'<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M3 10h18M7 3v4m10-4v4M7 15l3 3 6-5"/>',
  'gg-rise':'<path d="m3 17 7-7 4 4 7-9M14 5h7v7"/>',
  'gg-fall':'<path d="m3 7 7 7 4-4 7 9M14 19h7v-7"/>',
  store:'<path d="M3 9l2-6h14l2 6M4 13v8h16v-8M9 21v-6h6v6M3 9a3 3 0 0 0 6 0 3 3 0 0 0 6 0 3 3 0 0 0 6 0ZM9 9l1-6m5 6-1-6"/>',
  grid:'<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
  card:'<rect x="2" y="5" width="20" height="14" rx="3"/><path d="M2 10h20M6 15h4"/>',
  users:'<circle cx="9" cy="8" r="3.5"/><path d="M2 20v-1a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v1M16 5a3.5 3.5 0 0 1 0 6.5M18 14a5 5 0 0 1 4 5v1"/>',
  calendar:'<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7 3v4m10-4v4M3 10h18M7 14h1m3 0h1m3 0h1m-9 3h1m3 0h1"/>',
  clock:'<circle cx="12" cy="12" r="9"/><path d="M12 6.5V12l3.5 2"/>',
  refresh:'<path d="M3 11a9 9 0 0 1 15-5l3 3m0-6v6h-6m6 4a9 9 0 0 1-15 5l-3-3m0 6v-6h6"/>',
  download:'<path d="M12 3v12m-5-5 5 5 5-5M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4"/>',
  down:'<path d="m6 9 6 6 6-6"/>',right:'<path d="m9 6 6 6-6 6"/>',left:'<path d="m15 6-6 6 6 6"/>',
  up:'<path d="M6 18 18 6M6 6h12v12"/>',fall:'<path d="M6 6l12 12M6 18h12V6"/>',
  info:'<circle cx="12" cy="12" r="9.5"/><path d="M12 11v5m0-9v.4"/>',x:'<path d="M6 6l12 12M6 18 18 6"/>',
  wallet:'<path d="M20 9V7a1 1 0 0 0-1-1H5a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h14a1 1 0 0 0 1-1v-3M4 6l12-3v3"/><rect x="14" y="10" width="7" height="6" rx="2"/><path d="M17 13h.1"/>',
  receipt:'<path d="M5 21V3l3 2 4-2 4 2 3-2v18l-3-2-4 2-4-2-3 2ZM9 9h6m-6 4h4"/>',
  bank:'<path d="m2 9 10-6 10 6H2Zm4 3v5m6-5v5m6-5v5M3 21h18"/>',
  refund:'<path d="M4 11a8 8 0 1 1 2 7M4 5v6h6"/>',
  trend:'<path d="M3 3v17h18M7 14l4-5 4 3 6-7"/>',
  bar:'<path d="M3 3v17h18M8 16v-5m5 5V5m5 11V8"/>',
  alert:'<circle cx="12" cy="12" r="9"/><path d="M12 7v6m0 3v.2"/>',
  check:'<path d="m4 12 5 5 11-11"/>',sort:'<path d="M7 4v16m-4-4 4 4 4-4m6 4V4m-4 4 4-4 4 4"/>',
  arrow:'<path d="M3 12h18m-6-6 6 6-6 6"/>',repeat:'<path d="M4 11V9a3 3 0 0 1 3-3h13l-3-3m3 3-3 3M20 13v2a3 3 0 0 1-3 3H4l3-3m-3 3 3 3"/>'
};
function icon(name,size=18){
  const branded=name.startsWith('gg-');
  return `<svg${branded?' class="gg-icon '+name+'"':''} aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${branded?1.9:1.8}" stroke-linecap="round" stroke-linejoin="round">${glyphs[name]}</svg>`;
}
const ggMark=name=>`<span class="gg-mark gg-${name}" aria-hidden="true">${icon('gg-'+name,19)}</span>`;
$$('[data-icon]').forEach(x=>x.outerHTML=icon(x.dataset.icon));
const palette=['#079564','#87d9a1','#ffbc66','#9b96ee'];
const sections={overview:'Prezentare generală',payments:'Plăți',customers:'Clienți',restaurants:'Restaurante',activity:'Activitate'};
if(typeof forecastView!=='undefined')sections.forecast='Previziuni';
if(typeof ordersView!=='undefined')sections.orders='Comenzi LIVE';
const presets={today:'Azi',7:'Ultimele 7 zile',14:'Ultimele 14 zile',30:'Ultimele 30 de zile',90:'Ultimele 90 de zile',all:'Tot istoricul'};
let active='overview', preset='7', [now,prev]=periods(move(lastDay,-6),lastDay);
let metric='gross', kind='trend', compare=true, timeKey='n', dow=null;
let page=0, sortKey='d', direction=-1, filter='all';
const localTimestamp=new Intl.DateTimeFormat('ro-RO',{dateStyle:'medium',timeStyle:'short',timeZone:'Europe/Bucharest'});
const timestamp=localTimestamp.format(new Date(SNAPSHOT.refreshed));
const sourceTime=new Intl.DateTimeFormat('ro-RO',{timeZone:'Europe/Bucharest',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date(SNAPSHOT.refreshed));
const syncedTimestamp=localTimestamp.format(new Date(SNAPSHOT.syncedAt || SNAPSHOT.refreshed));
const metrics = {
  gross:['Încasări brute','wallet','Evoluția încasărilor'],
  n:['Plăți reușite','card','Evoluția plăților'],
  median:['Valoare mediană','receipt','Valoarea mediană a plății'],
  net:['Încasări nete','bank','Evoluția încasărilor nete'],
  refunds:['Rambursări','refund','Evoluția rambursărilor'],
  fees:['Comisioane','receipt','Evoluția comisioanelor']
};
const display = (x,k)=>k==='n'||k==='failed'?fmt(x):k==='median'?medianCash(x):cash(x);
const noData=(label='Nu există plăți reușite în această perioadă.')=>`<div class="empty">${icon('calendar',24)}<span>${label}</span></div>`;
const linkTo=(id,label)=>`<button class="link" data-go="${id}">${label} ${icon('arrow',16)}</button>`;
const tool=(text)=>`<button class="help" type="button" aria-label="${text}" data-help="${text}">${icon('info',16)}</button>`;
function change(value,prior) {
  if(now.b===partialDay)return '';
  const x = difference(value,prior);
  if(x==null) return `<span class="no-change">${!prev?'Fără perioadă anterioară':'Fără bază de comparație'}</span>`;
  return `<span class="delta ${x>0?'plus':x<0?'minus':''}" aria-label="Variație ${percent(x)}">${x===0?'':icon(x>0?'up':'fall',14)}${percent(Math.abs(x))}</span>`;
}
// Piecewise cubic Hermite interpolation with zero slopes at turning points.
function curve(pts) {
  if(!pts.length) return '';
  const slope=pts.map(([x,y],i)=>i?(y-pts[i-1][1])/(x-pts[i-1][0]):0);
  const deriv=pts.map((p,i)=>{
    const a=slope[i],b=slope[i+1];
    if(!i) return b||0;
    if(i===pts.length-1) return a;
    return a*b<=0?0:2*a*b/(a+b);
  });
  let path='M'+pts[0].join(' ');
  for(let i=1;i<pts.length;i++){
    const [x0,y0]=pts[i-1], [x1,y1]=pts[i], t=(x1-x0)/3;
    path+=`C${x0+t} ${y0+deriv[i-1]*t},${x1-t} ${y1-deriv[i]*t},${x1} ${y1}`;
  }
  return path;
}
function spark(values,id) {
  if(values.length<2||values.some(x=>x==null)) return '';
  const min=Math.min(...values),max=Math.max(...values);
  const path=curve(values.map((v,i)=>[i*88/(values.length-1),min===max?20:32-28*(v-min)/(max-min)]));
  return `<svg class="spark" viewBox="0 0 90 40" aria-hidden="true"><defs><linearGradient x1="0" x2="0" y1="0" y2="1" id="fade${id}"><stop stop-color="currentColor" stop-opacity=".24"/><stop offset="1" stop-color="currentColor" stop-opacity="0"/></linearGradient></defs><path d="${path}L88 40H0Z" fill="url(#fade${id})"/><path d="${path}" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round"/></svg>`;
}
const contour = `<svg class="contour" viewBox="0 0 220 145" preserveAspectRatio="none" aria-hidden="true">${Array.from({length:20},(_,i)=>`<path d="M${70+i*9} -10 Q${130+i*4} ${35+i*2} ${65+i*8} ${83+i*3} T${-30+12*i} 165"/>`).join('')}</svg>`;
function kpi(title,label,ico,index,delta,values=null,id='') {
  return `<article class="card kpi k${index}">${!index?contour:''}
    <div class="k-title">${ico.startsWith('gg-')?ggMark(ico.slice(3)):'<span class="k-icon">'+icon(ico,18)+'</span>'}${title}</div>
    <div class="big" ${id?'id="'+id+'"':''}>${label.replace(' lei','<span> lei</span>')}</div>
    <div class="k-bottom">${delta}${values?spark(values,index):''}</div></article>`;
}
// Use the same groups for the compact and expanded charts. A shorter last
// group gets its own denominator; a partial day never dilutes complete days.
function trendGroups(range) {
  const step=Math.ceil(range.rows.length/40);
  const partial=range.b===partialDay;
  const full=partial?range.rows.slice(0,-1):range.rows;
  const series=buckets({rows:full},step);
  for(const b of series){
    b.days=span(b.a,b.b);
    // The median already represents all payments in this group.
    for(const k of ['gross','n','net','fees','refunds'])if(b[k]!=null)b[k]/=b.days;
  }
  if(partial)series.push({...range.rows.at(-1),a:range.b,b:range.b,partial:true,days:1});
  return {step,series};
}
function overviewKpis() {
  const {series}=trendGroups(now);
  const completed=series.filter(b=>!b.partial);
  return `<div class="stats">${['gross','n','median','net'].map((k,i)=>{
    const value=!now.total.n&&k!=='n'?null:now.total[k];
    const waiting=k==='median'&&now.total.n>0&&value==null;
    return kpi(metrics[k][0],display(value,k),metrics[k][1],i,
      waiting?'<span class="no-change">Disponibilă după sincronizare</span>':change(value,prev?.total[k]),
      !now.total.n?null:completed.map(b=>b[k]),k==='n'?'count':k);
  }).join('')}</div>`;
}
const intradayTitles={gross:'Încasări brute pe ore',n:'Plăți reușite pe ore',median:'Valoarea mediană pe ore'};
function trendData(range) {
  if(range.rows.length!==1||!Object.hasOwn(intradayTitles,metric))return trendGroups(range);
  const coverage=hourCoverage(range);
  const series=totalsByHour(range).filter(b=>coverage.hours.includes(b.h)).map(b=>({
    ...b,median:metric==='median'?paymentMedian(range.rows,b.h,b.h+1):null,
    a:range.a,b:range.b,partial:coverage.open===b.h
  }));
  return {step:1,series,hourly:true};
}
function trendLabel({step,series,hourly}){
  if(hourly)return now.b===partialDay?`Pe ore, până la ${sourceTime}`:'Pe ore · ora României';
  if(now.rows.length===1)return 'Total pe zi';
  const labels=[];
  if(step>1){
    const last=series.filter(b=>!b.partial).at(-1)?.days;
    labels.push(`${metric==='median'?'Mediana plăților':'Medii zilnice'} · grupuri de ${step} zile`);
    if(last&&last<step)labels.push(last===1?'ultimul grup are o zi':`ultimul grup are ${last} zile`);
  }
  if(now.b===partialDay)labels.push('ultima zi este parțială');
  return labels.join(' · ');
}
function chartCard(){
  const data=trendData(now);
  const heading=data.hourly?intradayTitles[metric]:metrics[metric][now.rows.length===1?0:2];
  return `<article class="card panel chart-card">
    <div class="panel-top">
      <label class="chart-menu"><h2>${heading}</h2>${icon('down',17)}
        <select id="metric" aria-label="Indicatorul din grafic">${Object.keys(metrics).map(k=>`<option value="${k}" ${k===metric?'selected':''}>${metrics[k][0]}</option>`).join('')}</select>
      </label>
      ${data.series.length>1?`<div class="switch" aria-label="Tip grafic">${['trend','bar'].map(k=>`<button data-kind="${k}" aria-label="${k==='trend'?'Grafic liniar':'Grafic cu bare'}" aria-pressed="${kind===k}">${icon(k,17)}</button>`).join('')}</div>`:''}
    </div>
    <div class="legend"><span><i></i>${interval(now.a,now.b)}</span>${prev?`<button id="compare" aria-pressed="${compare}" title="Arată sau ascunde comparația"><i></i>${interval(prev.a,prev.b)}</button>`:''}<small id="granularity">${trendLabel(data)}</small></div>
    <div id="chart" tabindex="0" role="group" aria-describedby="granularity" aria-label="${heading}. Apasă săgețile pentru a parcurge valorile."></div>
  </article>`;
}
function drawChart() {
  const box=$('#chart');
  if(!box||!box.clientWidth) return;
  const w=box.clientWidth,h=box.clientHeight;
  const {step,series,hourly}=trendData(now);
  const old=prev&&compare?trendData(prev).series:null;
  const all=series.concat(old||[]).map(b=>b[metric]).filter(x=>x!=null);
  const isMoney=metric!=='n', div=isMoney?100:1;
  const fractions=isMoney||step>1;
  if(!series.length || !all.length || (!now.total.n && !old?.some(d=>d.n))) {
    box.onpointermove=box.onpointerdown=box.onpointerleave=box.onblur=box.onkeydown=null;
    box.innerHTML=noData(metric==='median'&&now.total.n?'Mediana va fi disponibilă după sincronizarea cu Stripe.':
      !all.length&&now.total.missing&&['net','fees'].includes(metric)?'Nu sunt disponibile toate comisioanele.':undefined);return
  }
  const min=Math.min(0,...all)/div, max=Math.max(0,...all)/div;
  const rough=Math.max((max-min)/4,fractions?0.01:1), base=10**Math.floor(Math.log10(rough));
  const by=([1,1.5,2,2.5,3,4,5,6,8,10].find(s=>s*base>=rough&&(fractions||Number.isInteger(s*base)))||10)*base;
  const low=Math.floor(min/by), high=Math.max(low+1,Math.ceil(max/by));
  const digits=by%1?(by*10%1?2:1):0, tick = t=>fmt(t*by,digits)+(isMoney?' lei':'');
  const L=Math.max(34,Math.max(tick(high).length,tick(low).length)*7+12),R=w-14,T=16,B=h-34;
  const n=series.length, bar=kind==='bar'||n===1;
  const dx=(R-L)/(bar?n:n-1), X=i=>L+dx*(i+(bar?.5:0));
  const Y=v=>T+(B-T)*(high-v/div/by)/(high-low);
  let html=`<svg width="${w}" height="${h}" aria-hidden="true"><defs><linearGradient id="wash" x1="0" x2="0" y1="0" y2="1"><stop stop-color="#20bb7c" stop-opacity=".23"/><stop offset="1" stop-color="#20bb7c" stop-opacity=".015"/></linearGradient></defs>`;
  for(let i=low;i<=high;i++) {
    const y=Y(i*by*div);
    html+=`<path class="gridline" d="M${L} ${y}H${R}" ${i?'stroke-dasharray="4 4"':''}/><text x="${L-12}" y="${y+4}" text-anchor="end">${tick(i)}</text>`;
  }
  box.dataset.points=n;
  box.dataset.unit=hourly?'hour':step>1?'group':'day';
  const visible=n===7&&w<380?4:Math.min(n,Math.max(2,Math.floor((R-L)/(step>1?68:51))+1));
  for(let j=0;j<visible;j++) {
    const i=visible===1?0:Math.round((n-1)*j/(visible-1)), b=series[i];
    const label=hourly?hh(b.h):n===7?shortNames[weekday(b.a)]+' '+(+b.a.slice(-2)):dateLabel(b.a);
    html+=`<text x="${Math.min(w-22,X(i))}" y="${h-6}" text-anchor="middle">${label}</text>`;
  }
  function plot(rows,history) {
    const color=history?'#8195a3':'#029464', stroke=history?2:3;
    let points=[];
    const finish=()=>{
      if(!points.length) return;
      const path=curve(points);
      if(!history&&points.length>1)html+=`<path d="${path}L${points.at(-1)[0]} ${Y(0)}H${points[0][0]}Z" fill="url(#wash)"/>`;
      html+=`<path d="${path}" fill="none" stroke="${color}" stroke-width="${stroke}" ${history?'stroke-dasharray="5 6"':''} stroke-linecap="round"/>`;
      if((!history&&n<=15)||points.length===1)html+=points.map(p=>`<circle cx="${p[0]}" cy="${p[1]}" r="3.7" fill="white" stroke="${color}" stroke-width="2.5"/>`).join('');
      points=[];
    };
    rows.forEach((b,i)=>{
      const v=b[metric];
      if(v==null){finish();return}
      if(b.partial&&!bar&&n>1){
        finish();
        html+=`<circle cx="${X(i)}" cy="${Y(v)}" r="4.3" fill="white" stroke="#ad6500" stroke-width="2.5"/>`;
        return;
      }
      if(bar) {
        const bw=Math.min(46,dx*(old?.32:.56));
        const x=X(i)+(old?(history?-.57:.57):0)*bw-bw/2;
        html+=`<rect x="${x}" y="${Math.min(Y(v),Y(0))}" width="${bw}" height="${Math.abs(Y(v)-Y(0))}" rx="${Math.min(5,bw/4)}" fill="${history?'#bbcad1':b.partial&&n>1?'#ba790e':color}"/>`;
      } else points.push([X(i),Y(v)]);
    });
    finish();
  }
  if(old)plot(old,true);
  plot(series,false);
  box.innerHTML=html+'<g id="cursor"></g></svg><div class="tooltip" hidden role="status"></div>';
  const tip=box.querySelector('.tooltip'), cursor=$('#cursor');
  let chosen=n-1;
  function show(i) {
    chosen=Math.max(0,Math.min(n-1,i));
    const x=X(chosen),value=series[chosen][metric];
    cursor.innerHTML=`<path d="M${x} ${T}V${B}" stroke="#689682" stroke-dasharray="3 4"/>`+(!bar&&value!=null?`<circle cx="${x}" cy="${Y(value)}" fill="#008659" r="6" stroke="white" stroke-width="2"/>`:'');
    const line=r=>{
      const t=hourly?(r.partial?hh(r.h)+'–'+sourceTime:timeLabel(r.h)):interval(r.a,r.b);
      const label=hourly&&old?dateLabel(r.a)+' · '+t:t;
      const amount=metric==='n'&&step>1?fmt(r.n,2):display(r[metric],metric);
      return `<div><span>${label}${r.partial?' · parțial':''}</span><b>${amount}</b></div>`;
    };
    tip.innerHTML=line(series[chosen])+(old?line(old[chosen]):'');
    tip.hidden=false;
    tip.style.left=Math.max(0,Math.min(w-tip.offsetWidth,x+tip.offsetWidth+15>w?x-15-tip.offsetWidth:x+15))+'px';
  }
  box.onpointermove=box.onpointerdown=e=>show(Math.round((e.clientX-box.getBoundingClientRect().left-L)/dx-(bar?.5:0)));
  const hide=()=>{tip.hidden=true;cursor.innerHTML=''};
  box.onpointerleave=e=>{if(e.pointerType!=='touch')hide()};
  box.onblur=hide;
  box.onkeydown=e=>{
    if(e.key==='Escape')hide();
    if(e.key==='Home'||e.key==='End'){e.preventDefault();show(e.key==='Home'?0:n-1)}
    if(e.key==='ArrowRight'||e.key==='ArrowLeft'){e.preventDefault();show(chosen+(e.key==='ArrowRight'?1:-1))}
  };
}
function distribution(title,items,total,unit,help) {
  let offset=0;
  const nonempty=items.filter(it=>it[1]>0).length;
  const arcs=items.map(([,n],i)=>{
    if(!n)return '';
    const len=n/total*100, gap=nonempty===1?0:Math.min(.6,len/6);
    const arc=`<circle cx="90" cy="90" r="73" pathLength="100" fill="none" stroke="${palette[i]}" stroke-width="24" stroke-dasharray="${len-gap} ${100-len+gap}" stroke-dashoffset="${-offset-gap/2}" transform="rotate(-90 90 90)" data-arc="${i}"/>`;
    offset+=len;return arc;
  }).join('');
  return `<article class="card panel distribution"><div class="panel-top"><h2>${title}</h2>${tool(help)}</div>
  ${total?`<div class="ring"><svg viewBox="0 0 180 180" aria-hidden="true">${arcs}</svg><div><strong>${total}</strong><span>${unit}</span></div></div>
  <div class="ranges">${items.map(([t,n],i)=>`<button data-segment="${i}" data-total="${total}" data-value="${n}" data-unit="${unit}" aria-pressed="false"><i style="background:${palette[i]}"></i>${t}<b>${fmt(n)}</b><span>${percent(n/total)}</span></button>`).join('')}</div>`:noData('Nu există date pentru această perioadă.')}
  </article>`;
}
function netCard(link) {
  const t=now.total;
  return `<article class="panel card breakdown"><div class="panel-top"><h2>De la brut la net</h2>${link?linkTo('payments','Detalii'):tool('Netul scade din brut rambursările și comisioanele aferente plăților selectate.')}</div>
    ${t.n?`<div class="money-rows">
     <div><i style="background:var(--green)"></i>Încasări brute<b>${cash(t.gross)}</b></div>
     <div><i style="background:#ffbc66"></i>Rambursări<b>${t.refunds?'−':''}${cash(t.refunds)}</b></div>
     <div><i style="background:#9b96ee"></i>Comisioane de procesare<b>${t.fees?'−':''}${cash(t.fees)}</b></div>
     <div>Încasări nete<b>${cash(t.net)}</b></div></div>`:noData()}
    ${t.missing?'<p class="note">Nu sunt disponibile toate comisioanele.</p>':''}</article>`;
}
function weekdaysCard() {
  const title=now.rows.length===1?'Încasări pe intervale orare':'Încasări pe zilele săptămânii';
  const header=`<div class="panel-top"><h2>${title}</h2>${linkTo('activity','Activitate')}</div>`;
  if(!now.total.n)return `<article class="panel card">${header}${noData()}</article>`;
  if(now.rows.length===1){
    const {label}=hourCoverage(now);
    const hours=totalsByHour(now).filter(b=>b.n);
    return `<article class="panel card">${header}
      <div class="hour-summary">${hours.map(b=>`<div><span>${label(weekday(now.a),b.h)}</span><span>${b.n} ${b.n===1?'plată':'plăți'}</span><b>${cash(b.gross)}</b></div>`).join('')}</div>
      <p class="note">Doar intervalele cu plăți reușite · ora României</p></article>`;
  }
  const sums=weekdays.map((_,i)=>{
    const rows=now.rows.filter(r=>weekday(r.d)===i);
    return {...summarize(rows),i,days:rows.length,partial:rows.some(r=>r.d===partialDay)};
  }).filter(r=>r.days);
  const peak=Math.max(...sums.map(t=>t.gross));
  return `<article class="panel card">${header}
    <div class="weekbars">${sums.map(r=>`<div class="weekbar"><span>${r.n?fmt(r.gross/100,2):'—'}</span><div style="height:${r.gross/peak*67}%;background:${r.gross===peak?'#069667':'#b0e8ca'}"></div><small>${shortNames[r.i]}${r.partial?'*':''}</small></div>`).join('')}</div>
    <p class="note">Totaluri brute în lei, după ora României${now.b===partialDay?' · * '+dateLabel(partialDay)+' până la '+sourceTime:''}</p></article>`;
}
function overview(){
  const t=now.total;
  return overviewKpis()+timeComparison()+`<div class="split">${chartCard()}${distribution('Plăți după valoare',[['Sub 50 lei',t.s1],['50–99,99 lei',t.s2],['100–149,99 lei',t.s3],['De la 150 lei',t.s4]],t.n,'plăți','Distribuția plăților reușite după valoarea brută, înainte de rambursări și comisioane.')}</div>
    <div class="split secondary">${weekdaysCard()}${netCard(true)}</div>`;
}
function tableControls(){
  return `<div class="panel-top"><h2>Detalii pe zile</h2><select class="select" aria-label="Filtrează zilele" id="filter">${Object.entries({all:'Toate zilele',active:'Cu activitate',refunds:'Cu rambursări',failed:'Cu eșecuri'}).map(([v,label])=>`<option value="${v}" ${filter===v?'selected':''}>${label}</option>`).join('')}</select></div>
    <div class="day-sort">
      <label>Sortează după<select id="sort-by" class="select">${Object.entries(columns).map(([key,label])=>`<option value="${key}" ${key===sortKey?'selected':''}>${label}</option>`).join('')}</select></label>
      <label>Ordine<select id="sort-order" class="select"><option value="-1" ${direction===-1?'selected':''}>Descrescător</option><option value="1" ${direction===1?'selected':''}>Crescător</option></select></label>
    </div><span class="sort-status" role="status" aria-atomic="true"></span>`;
}
const columns={d:'Data',n:'Reușite',failed:'Eșuate',gross:'Brut',median:'Mediana',refunds:'Rambursări',fees:'Comisioane',net:'Net'};
function tableRows(){
  const rows=now.rows.filter(r=>filter==='all'||(filter==='active'?r.n+r.failed+r.other_n>0:r[filter]>0));
  rows.sort((a,b)=>a[sortKey]===b[sortKey]?b.d.localeCompare(a.d):a[sortKey]==null?1:b[sortKey]==null?-1:direction*(a[sortKey]>b[sortKey]?1:-1));
  return rows;
}
function dayValue(r,k){
  if(k==='d')return shortNames[weekday(r.d)]+', '+dateLabel(r.d,true)+(r.d===partialDay?' · parțial':'');
  if(!r.n&&k!=='n'&&k!=='failed')return '—';
  return display(r[k],k);
}
function dayCard(r){
  return `<details class="day-card">
    <summary><span class="day-top"><b>${dayValue(r,'d')}</b><span>${fmt(r.n)} ${r.n===1?'plată':'plăți'}</span>${icon('down',16)}</span>
      <span class="day-totals"><span>Brut<b>${dayValue(r,'gross')}</b></span><span>Net<b>${dayValue(r,'net')}</b></span></span>
    </summary>
    <dl>${['median','refunds','fees','failed'].map(k=>`<div><dt>${columns[k]}</dt><dd>${dayValue(r,k)}</dd></div>`).join('')}</dl>
  </details>`;
}
function table(){
  const rows=tableRows();
  if(!rows.length)return noData('Nu s-au găsit zile pentru filtrul ales.');
  const size=10,pages=Math.ceil(rows.length/size);
  page=Math.min(Math.max(0,page),pages-1);
  const shown=rows.slice(page*size,(page+1)*size);
  return `<div class="scroll"><table aria-label="Detalii pe zile"><thead><tr>${Object.entries(columns).map(([k,label])=>`<th scope="col" ${sortKey===k?'aria-sort="'+(direction<0?'descending':'ascending')+'"':''}><button data-sort="${k}">${label}${icon(sortKey===k?'down':'sort',14)}</button></th>`).join('')}</tr></thead><tbody>
  ${shown.map(r=>`<tr>${Object.keys(columns).map(k=>`<td>${dayValue(r,k)}</td>`).join('')}</tr>`).join('')}
  </tbody></table></div><div class="day-cards">${shown.map(dayCard).join('')}</div>
  <div class="pagination"><span>${page*size+1}–${page*size+shown.length} din ${rows.length} ${rows.length===1?'zi':'zile'}</span><button aria-label="Pagina precedentă" data-step="-1" ${!page?'disabled':''}>${icon('left')}</button>${page+1} / ${pages}<button aria-label="Pagina următoare" data-step="1" ${page+1>=pages?'disabled':''}>${icon('right')}</button></div>`;
}
function updateTable(trigger){
  const scroll=$('#table .scroll')?.scrollLeft||0;
  $('#table').innerHTML=table();
  const after=$('#table .scroll');
  if(after)after.scrollLeft=scroll;
  $('#sort-by').value=sortKey;
  $('#sort-order').value=String(direction);
  const status=$('#table .pagination span')?.innerText;
  $('.sort-status').textContent=status?`${status}. ${columns[sortKey]}, ${direction===1?'crescător':'descrescător'}.`:'Filtrul nu are rezultate.';
  if(trigger?.sort)$('#table [data-sort="'+sortKey+'"]')?.focus({preventScroll:true});
  if(trigger?.step){
    const button=$('#table [data-step="'+trigger.step+'"]:enabled')||$('#table [data-step]:enabled');
    button?.focus({preventScroll:true});
    button?.scrollIntoView({block:'nearest'});
  }
}
function payments(){
  const t=now.total;
  return `<div class="split equal">${netCard(false)}<article class="panel card"><div class="panel-top"><h2>Starea plăților</h2>${tool('Rata de succes include doar plățile capturate și încercările eșuate.')}</div>
   <div class="money-rows"><div>Plăți reușite<b>${fmt(t.n)}</b></div><div>Încercări eșuate<b>${fmt(t.failed)}</b></div>
   <div>Plăți rambursate parțial sau integral<b>${fmt(t.ref_n)}</b></div>
   ${t.other_n?`<div>Alte stări<b>${t.other_n}</b></div>`:''}
   <div>Rată de succes<b>${percent(t.success)}</b></div></div></article></div>
   <article class="card panel">${tableControls()}<div id="table">${table()}</div></article>
   <p class="note">Date grupate după ziua inițierii plății. Rambursările sunt atribuite plății inițiale. Netul exclude alte operațiuni din sold, inclusiv viramentele bancare și disputele.</p>`;
}
function customers() {
  const c=now.cust, pc=prev?.cust.known?prev.cust:null;
  const unique=c.known?c.unique:null;
  const repeat=unique?c.repeatCustomers:null;
  const rate=repeat==null?null:c.recurrenceRate;
  const average=ratio(c.known,unique);
  const missing='<span class="no-change">Date indisponibile</span>';
  const compare=(v,prior)=>v==null?missing:change(v,prior);
  let rateDelta=compare(rate,null);
  if(rate!=null&&pc?.recurrenceRate!=null){
    const points=Math.round((rate-pc.recurrenceRate)*1000)/10;
    rateDelta=`<span class="delta ${points>0?'plus':points<0?'minus':''}" title="Diferență în puncte procentuale" aria-label="Variație de ${fmt(points,1)} puncte procentuale">${points===0?'':icon(points>0?'up':'fall',14)}${fmt(Math.abs(points),1)} p.p.</span>`;
  }
  const listed=now.rows.filter(r=>r.known);
  const peak=Math.max(0,...listed.map(t=>t.fresh+t.again));
  return `<div class="stats customer-stats">
      ${kpi('Clienți unici',fmt(unique),'users',0,compare(unique,pc?.unique))}
      ${kpi('Clienți cu 2+ plăți',fmt(repeat),'repeat',1,compare(repeat,pc?.repeatCustomers))}
      ${kpi(typeof customerInsights==='undefined'?'Rata de recurență':'Recurență la plăți',percent(rate),'trend',2,rateDelta)}
      ${kpi('Plăți / client',fmt(average,2),'card',3,compare(average,ratio(pc?.known,pc?.unique)))}
    </div>
    <p class="note recurrence-note">Recurența la plăți include clienții cu cel puțin două plăți în interval, chiar și în aceeași zi sau cu rambursări ulterioare.${unique&&repeat==null?' Datele pentru acest indicator lipsesc din raportul curent.':''}</p>
    ${typeof customerInsights==='undefined'?'':'<section id="customer-insights" aria-label="Comenzi și fidelizare"></section>'}
    <div class="client-export"><p>CSV zilnic · Poți aduna plățile și sumele. Pentru clienți unici, medii și recurență folosește sumarul întregii perioade.</p><button class="btn" id="customer-summary">${icon('download',16)} Sumar CSV</button></div>
    ${loyaltyPanels()}
    <div class="split"><article class="card panel contacts"><div class="panel-top"><h2>Clienți activi pe zile</h2></div>
    ${listed.length?`<div class="daily-list">
      <div class="daily-header"><span>Ziua</span><b>Noi</b><b>Reveniți</b></div>
      ${listed.map(r=>`<div><span>${dateLabel(r.d)}</span>
        <div class="track" aria-hidden="true"><i style="width:${100*r.fresh/peak}%"></i><i style="width:${100*r.again/peak}%"></i></div>
        <b aria-label="${r.fresh} noi">${fmt(r.fresh)}</b><b aria-label="${r.again} reveniți">${fmt(r.again)}</b></div>`).join('')}
      </div>
      <p class="note">Clienții noi au făcut prima plată în ziua indicată. Cei reveniți plătiseră într-o zi anterioară. Un client poate apărea în mai multe zile.</p>`:noData('Nu există clienți identificabili în perioada selectată.')}
    </article>${distribution('Clienți după prima plată',[['Noi în interval',c.fresh],['Activi și înainte de interval',c.back]],unique,'clienți','Fiecare client apare o singură dată, în funcție de data primei sale plăți din istoric.')}</div>
    <article class="panel card text-panel"><h2>Cum numărăm clienții</h2>
    <p>${now.total.n?`${fmt(c.known)} din ${fmt(now.total.n)} plăți reușite au o adresă de e-mail în Stripe.`:'În acest interval nu există plăți reușite.'} Pentru recurența la plăți numărăm fiecare adresă distinctă o singură dată. Plata nu confirmă livrarea unei comenzi.</p>
    <p>Un client nou care plătește de două ori în interval intră atât la clienți noi, cât și la cei cu 2+ plăți. Media pe client include doar plățile asociate unei adrese de e-mail.</p></article>`;
}
const hh=h=>String(h).padStart(2,'0')+':00';
const timeLabel=h=>hh(h)+'–'+hh(h+1);
// Lower bounds are inclusive. Monetary thresholds use bani, just like the Stripe totals.
const heatBands={
  n:[[0,'0 plăți'],[1,'1 plată'],[2,'2 plăți'],[3,'3 plăți'],[4,'4+ plăți']],
  gross:[[0,'0 lei'],[1,'0,01–99,99 lei'],[10000,'100–199,99 lei'],[20000,'200–299,99 lei'],[30000,'≥ 300 lei']]
};
function showSlot(btn){
  $('#slot').textContent=btn.title;
  $$('.heat-key .current,.heat-row .current').forEach(el=>el.classList.remove('current'));
  btn.classList.add('current');
  $(`[data-heat-key="${btn.dataset.heatLevel}"]`).classList.add('current');
}
// An uncovered hour is different from an observed hour with zero payments.
// Earlier weeks still contribute to the same weekday after today's cutoff.
function hourCoverage(range){
  const samples=weekdays.map(()=>Array(24).fill(0));
  let open=-1, partialWeekday=-1;
  for(const row of range.rows){
    const i=weekday(row.d), limit=coveredHours(row.d);
    for(let h=0;h<limit;h++)samples[i][h]++;
    if(row.d===partialDay){
      partialWeekday=i;
      if(row.hours?.split(',').some(entry=>Number(entry.split(':')[0])===limit)){
        open=limit;
        samples[i][open]++;
      }
    }
  }
  const days=weekdays.map((_,i)=>i).filter(i=>samples[i].some(Boolean));
  const hours=samples[0].map((_,h)=>h).filter(h=>days.some(i=>samples[i][h]));
  const partial=(i,h)=>open===h&&(i==null||i===partialWeekday);
  const label=(i,h)=>partial(i,h)?(samples[partialWeekday][h]===1&&i!=null?hh(h)+'–'+sourceTime:timeLabel(h)+'*'):timeLabel(h);
  return {samples,days,hours,open,partial,partialWeekday,label};
}
function activity(){
  const {samples,days,hours,open,partialWeekday,label,partial}=hourCoverage(now);
  if(!days.includes(dow))dow=null;
  const list=totalsByHour(now,dow).filter(b=>dow==null?hours.includes(b.h):samples[dow][b.h]);
  const max=Math.max(0,...list.map(b=>b[timeKey]));
  const peaks=list.filter(b=>b[timeKey]===max);
  const unit=timeKey==='n'?'Plăți':'Încasări';
  const bands=heatBands[timeKey];
  const legend=bands.map(([,text],i)=>`<span data-heat-key="${i}"><i aria-hidden="true" data-heat-level="${i}"></i>${text}</span>`).join('');
  const occupied=totalsByHour(now).filter(b=>b.n);
  const compactClass=h=>h<occupied[0]?.h||h>occupied.at(-1)?.h?'off-hours':'';
  const compactWidth=hours.filter(h=>!compactClass(h)).length;
  const lines=days.map(i=>`<div class="heat-row"><span>${shortNames[i]}</span>${hours.map(h=>{
    const b=now.byTime[i][h];
    if(!samples[i][h])return `<span class="not-covered ${compactClass(h)}" aria-label="Interval neacoperit">–</span>`;
    const count=samples[i][h];
    const tip=`${weekdays[i]}, ${label(i,h)} · ${fmt(b.n)} ${b.n===1?'plată':'plăți'} · ${cash(b.gross)}${now.rows.length>7?' · '+count+(count===1?' zi':' zile'):''}`;
    const level=bands.findLastIndex(([min])=>b[timeKey]>=min);
    const amount=fmt(b.gross/100,b.gross%100?2:0);
    const text=timeKey==='n'?fmt(b.n):amount.length<=6?`<small>${amount}</small>`:'';
    return `<button class="${compactClass(h)}" ${b.n?'':'disabled'} data-heat-level="${level}" data-slot="${i}-${h}" aria-label="${tip}" title="${tip}">${b.n?text:''}</button>`;
  }).join('')}</div>`).join('');
  const partialNote=partialWeekday===-1?'':`${open>=0?'* ':''}${dateLabel(partialDay)} până la ${sourceTime}.${days.length>1&&now.rows.length<=7?' Linia „–” indică orele neacoperite.':''}`;
  const maxLabel=timeKey==='n'?fmt(max)+(max===1?' plată':' plăți'):cash(max);
  const peakText=peaks.map(b=>label(dow,b.h)).join(', ');
  return `<article class="panel card"><div class="panel-top activity-head"><h2>Activitate pe zile și ore</h2><div class="switch">${['n','gross'].map(k=>`<button data-time="${k}" aria-pressed="${timeKey===k}">${ggMark(k==='n'?'card':'wallet')}${k==='n'?'Plăți':'Încasări'}</button>`).join('')}</div></div>
    ${!occupied.length?noData():`<div class="heat-key ${timeKey}" role="group" aria-label="Legenda culorilor pentru ${timeKey==='n'?'numărul de plăți':'încasările brute în lei'}">${legend}</div>
    <div class="scroll"><div class="heat" style="--hours:${compactWidth};--slots:${hours.length}"><div class="heat-row labels"><span></span>${hours.map(h=>`<span class="${compactClass(h)}">${String(h).padStart(2,'0')}</span>`).join('')}</div>${lines}</div></div>
    <div class="heat-foot"><span id="slot" role="status">Alege o celulă pentru detalii</span><span>Totaluri pe zile și ore · ora României</span></div>
    ${partialNote?`<p class="note">${partialNote}</p>`:''}`}</article>
    <article class="panel card hourly"><div class="panel-top"><h2>${unit} pe ore</h2>${days.length>1?`<select id="dow" class="select" aria-label="Ziua săptămânii"><option value="">Toate zilele</option>${days.map(i=>`<option value="${i}" ${dow===i?'selected':''}>${weekdays[i]}</option>`).join('')}</select>`:''}</div>
    ${max?`<p class="activity-peak">${ggMark('time')}<span>${peaks.length===1?'Intervalul de vârf':'Intervalele de vârf'} <b>${peakText}</b> · ${peaks.length>1?'câte ':''}${maxLabel}</span></p><div class="scroll"><div class="hourbars ${timeKey}">${list.map(v=>`<div class="weekbar ${compactClass(v.h)} ${v[timeKey]===max?'peak':''}" title="${label(dow,v.h)} · ${display(v[timeKey],timeKey)}"><span>${v.n?timeKey==='n'?v.n:fmt(v.gross/100,2):''}</span><div style="height:${v[timeKey]/max*65}%"></div><small>${v.h}${partial(dow,v.h)?'*':''}</small></div>`).join('')}</div></div>`:noData()}</article>`;
}
let obs;
function render() {
  obs?.disconnect();
  if(typeof customerInsights!=='undefined')customerInsights.leave();
  $('#export').title=active==='restaurants'?'Exportă clasamentul restaurantelor':active==='activity'?'Exportă activitatea pe ore':active==='payments'?'Exportă zilele filtrate':'Exportă datele zilnice pentru perioada selectată';
  $('#page-title').textContent=sections[active];
  const partial=now.b===partialDay;
  $('#subtitle').textContent=interval(now.a,now.b,true)+(partial?'  ·  Date parțiale până la '+sourceTime:prev?'  ·  față de '+interval(prev.a,prev.b,true):'  ·  fără interval anterior complet');
  $('#subtitle').classList.toggle('partial',partial);
  $('#range-text').textContent=rangeLabel();
  $$('[data-page]').forEach(x=>{if(x.dataset.page===active)x.setAttribute('aria-current','page');else x.removeAttribute('aria-current')});
  $('#range').style.display=active==='forecast'||active==='orders'?'none':'';
  $('#fc-horizon')?.remove();
  if(active==='orders')return ordersView.render();
  if(typeof ordersView!=='undefined'&&ordersView.mounted())ordersView.leave();
  if(active==='forecast')return forecastView.render();
  $('#view').innerHTML=({overview,payments,customers,restaurants,activity})[active]()+(active==='activity'?orderImportPanel():'');
  if(active==='customers'&&typeof customerInsights!=='undefined')customerInsights.mount(now.a,now.b);
  $('#export').disabled=active==='restaurants'&&(!SNAPSHOT.restaurants?.rows?.length||!now.total.n);
  $('#export').lastChild.textContent=active==='customers'?' CSV zilnic':' Exportă CSV';
  if(active==='overview') {
    obs=new ResizeObserver(drawChart);
    obs.observe($('#chart'));drawChart();
  }
  $$('.ranges button').forEach(button=>{
    button.onpointerenter=button.onfocus=()=>highlight(button);
    button.onpointerleave=button.onblur=()=>highlight($('.ranges [aria-pressed=true]'));
  });
  $$('[data-slot]').forEach(btn=>btn.onpointerenter=btn.onfocus=()=>showSlot(btn));
}
function highlight(btn) {
  const ring=$('.ring');
  if(!ring)return;
  const total=$('[data-segment]').dataset.total;
  ring.querySelector('strong').textContent=btn?btn.dataset.value:total;
  $$('[data-arc]').forEach(a=>a.style.opacity=!btn||a.dataset.arc===btn.dataset.segment?1:.22);
}
function go(name) {
  if(!Object.hasOwn(sections,name))return;
  if(active!==name)$('#notice').classList.remove('visible');
  active=name;
  if(location.hash!=='#'+name) location.hash=name;
  render();reportStatus();window.scrollTo(0,0);
}
window.addEventListener('hashchange',()=>{const name=location.hash.slice(1)||'overview'; if(active!==name)go(name)});
const dateDlg=$('#dates');
const form=$('#selection');
function rangeLabel(){
  return preset==='today'&&!hasToday()?dateLabel(now.b,true):presets[preset]||'Perioadă aleasă';
}
function select(a,b,key){
  [now,prev]=periods(a,b); preset=key;
  filter='all';page=0;dow=null;
  $('#notice').classList.remove('visible');
  dateDlg.close();render();
}
function updateRangeLimits(){
  const today=hasToday(), end=availableEnd(), fortnight=fortnightEnd();
  $('#presets').innerHTML=['today','7','14','30','90','all'].map(v=>{
    const disabled=v==='today'?!today:v!=='all'&&Number(v)>span(firstDay,v==='14'?fortnight:lastDay);
    return `<button data-days="${v}" aria-pressed="${v===preset&&!disabled}" ${disabled?'disabled':''}>${presets[v]}</button>`;
  }).join('');
  for(const field of [$('#from'),$('#to')]){field.min=firstDay;field.max=end}
  $('#bounds').textContent='Zile complete între '+dateLabel(firstDay,true)+' și '+dateLabel(lastDay,true)+'.';
  const cutoffNote='Filtrul „Ultimele 14 zile” include ziua de azi de la 21:00.';
  $('#today-info').textContent=today
    ? 'Azi · date parțiale până la '+sourceTime+' (ora României). '+cutoffNote
    : 'Datele pentru azi nu sunt încă disponibile. Prima sincronizare programată este la 12:00, ora României.'+
      (fortnight===partialDay?' În ultimele 14 zile, '+dateLabel(partialDay)+' are date până la '+sourceTime+'.':'');
}
function pickRange(){
  updateCalendarDay();
  updateRangeLimits();
  $('#from').value=now.a;$('#to').value=now.b;
  $('#date-error').textContent='';
  dateDlg.showModal();
}
// A page may stay open through closing time, suspension or midnight.
let observedEnd=fortnightEnd(), observedToday=hasToday();
function updateCalendarDay(){
  const at=new Date(),end=fortnightEnd(at),today=hasToday(at);
  const limitsChanged=observedEnd!==end||observedToday!==today;
  observedEnd=end;observedToday=today;
  if(preset==='14'&&now.b!==end){
    const untouched=dateDlg.open&&$('#from').value===now.a&&$('#to').value===now.b;
    [now,prev]=periods(...presetRange('14',at));
    render();
    if(untouched){$('#from').value=now.a;$('#to').value=now.b}
  }
  if(!today){
    if(preset==='today')$('#range-text').textContent=rangeLabel();
    $('.day-compare')?.remove();
  }
  if(dateDlg.open&&limitsChanged)updateRangeLimits();
}
// Schedule the boundary precisely in Bucharest. The interval also handles sleep.
function scheduleClosing(){
  const at=new Date(),[hour,minute]=roTime.format(at).split(':').map(Number);
  if(!hasToday(at)||hour>=21)return;
  const remaining=((21-hour)*60-minute)*60000-at.getUTCSeconds()*1000-at.getUTCMilliseconds();
  setTimeout(()=>{updateCalendarDay();scheduleClosing()},remaining);
}
scheduleClosing();
setInterval(updateCalendarDay,30000);
document.addEventListener('visibilitychange',updateCalendarDay);
window.addEventListener('pageshow',updateCalendarDay);
form.onsubmit=e=>{
  e.preventDefault();
  const a=$('#from').value,b=$('#to').value;
  if(!a||!b||a>b||a<firstDay||b>availableEnd()){$('#date-error').textContent='Verifică ordinea datelor și limitele intervalului.';return}
  select(a,b,a===partialDay&&a===b&&hasToday()?'today':'custom');
};
function info(){
  $('#details').innerHTML=`<h3>Green Go Delivery S.R.L. · Stripe Live</h3>
  ${active==='orders'?`<p><b>În lucru</b> afișează comenzile active din GreenGO după conectarea la serviciul de livrări. Durata se calculează de la plasare până la ultima verificare. O ridicare întârzie când termenul a trecut și curierul încă nu a preluat comanda. O liniuță indică date indisponibile.</p>
  <p><b>Plăți Stripe</b> afișează câte un rând pentru fiecare plată capturată, la ora creării în Stripe. O comandă poate avea mai multe plăți. Filtrele și exportul se aplică plăților.</p>
  <p><b>Sunet pornit</b> activează soneria și mesajul vocal în română. În „În lucru” auzi plățile noi de azi, iar în „Plăți Stripe” doar pe cele care corespund filtrelor. Poți lucra în altă filă cât timp lași „Comenzi LIVE” deschis. Browserul poate întârzia actualizările în fundal. La reîncărcarea paginii, pornește din nou sunetul.</p>
  <p>Disponibilitatea este opțiunea curierului de a primi comenzi. Prezența online necesită confirmarea separată a conexiunii. Orele sunt afișate în fusul orar al României.</p>`:`<p>Dashboardul include zilele complete din ${interval(firstDay,lastDay,true)}. Ultima actualizare locală a fost pe ${syncedTimestamp}. Datele din Stripe erau actualizate la ${timestamp}. Folosim ora României pentru toate intervalele.</p>`}
  <p>La 21:00, ora României, „Ultimele 14 zile” include ziua de azi și cele 13 zile anterioare, dacă Stripe a furnizat date pentru azi. Celelalte intervale rapide de mai multe zile se încheie în ultima zi completă.</p>
  <p>Stripe poate raporta plățile recente cu întârziere. Când ultima zi este parțială, afișăm ora datelor și omitem comparația cu zile complete. După miezul nopții păstrăm în intervalul de 14 zile datele serii precedente până la următoarea sincronizare.</p>
  <p>Actualizarea automată pornește zilnic la fiecare oră fixă, de la 12:00 până la 22:00 inclusiv, ora României. Copia locală folosește fila online autentificată din Chrome, conectată la fișierul Green-Go-PC.json, și serviciul local sau Codex.</p>
  <p>Pentru o actualizare manuală, apasă <b>Actualizează</b>. Dacă butonul nu este disponibil, deschide dashboardul în browser cu <b>Green Go.cmd</b>.</p>
  <h3>Cum sunt calculate sumele</h3>
  <p>Brutul este suma plăților capturate cu succes, după data inițierii. O plată nu înseamnă neapărat o comandă.</p>
  <p>Mediana este valoarea din mijloc după ce ordonăm plățile brute de la mic la mare. Pentru un număr par folosim jumătatea sumei celor două valori centrale. Dacă rezultă o jumătate de ban, afișăm trei zecimale. Cardul include toate plățile din perioada selectată, iar fiecare punct din grafic folosește doar plățile din intervalul respectiv.</p>
  <p>Netul scade din brut rambursările înregistrate până la actualizare și comisioanele de procesare asociate plăților. Diferențele de curs, alte taxe, viramentele și disputele nu intră în calcul. Netul nu reprezintă profitul sau soldul disponibil.</p>
  <p>Rambursările rămân asociate plăților inițiale, inclusiv când sunt procesate ulterior. Grupăm plățile pe zile calendaristice locale, așa că totalurile pot diferi de indicatorii standard Stripe.</p>
  <h3>Comparații și confidențialitate</h3>
  <p>Variația este calculată față de intervalul complet imediat anterior, de aceeași lungime. Când nu există o bază pozitivă, procentul este omis. Zilele fără plăți sunt reprezentate la nivelul zero în graficul volumului.</p>
  <p>Estimăm numărul de clienți grupând plățile după adresa de e-mail din Stripe. Fișierul conține numai date agregate. Păstrează-l privat, deoarece include istoricul financiar.</p>`;
  $('#details').insertAdjacentHTML('afterbegin','<section id="sync-history"></section>');
  reportStatus();
  $('#about').showModal();
}
let timeout;
function notify(msg) {
  $('#notice').textContent=msg;$('#notice').classList.add('visible');
  clearTimeout(timeout);timeout=setTimeout(()=>$('#notice').classList.remove('visible'),4500);
}
function csv(){
  if(active==='orders')return ordersView.csv();
  if(active==='forecast')return forecastView.csv();
  if(active==='restaurants')return restaurantCSV();
  const moneyFormat=new Intl.NumberFormat('ro-RO',{minimumFractionDigits:2,maximumFractionDigits:2,useGrouping:false});
  const price=v=>v==null?'':Number.isInteger(v)?moneyFormat.format(v/100):(v/100).toFixed(3).replace('.',',');
  const data=[['Data','Plăți reușite','Încercări eșuate','Alte stări','Brut (RON)','Mediană (RON)','Rambursări aferente (RON)','Comisioane (RON)','Net (RON)','Plăți rambursate parțial sau integral','Clienți cu prima plată în acea zi','Clienți activi în acea zi care au plătit și în zile anterioare','Plăți reușite asociate unei adrese de e-mail']];
  const exported=active==='payments'?tableRows():now.rows;
  if(active==='customers'){
    data[0]=data[0].map((title,i)=>i===0?title:title+([5,11].includes(i)?' [nu se însumează]':' [se însumează]'));
  }
  if(!exported.length){notify('Nu există zile de exportat pentru filtrul ales.');return}
  for(const r of exported) data.push([r.d,r.n,r.failed,r.other_n,...[r.gross,r.median,r.refunds,r.fees,r.net].map(x=>r.n?price(x):''),r.ref_n,r.fresh,r.again,r.known]);
  if(active==='activity'){
    data.length=0;
    data.push(['Ziua săptămânii','Ora locală','Plăți reușite','Încasări brute (RON)','Zile incluse','Interval parțial până la']);
    const {samples,partial}=hourCoverage(now);
    now.byTime.forEach((row,i)=>{
      if(dow!=null && dow!==i)return;
      row.forEach((cell,h)=>{
        if(samples[i][h])data.push([weekdays[i],timeLabel(h),cell.n,cell.n?price(cell.gross):'',samples[i][h],partial(i,h)?sourceTime:'']);
      });
    });
    if(data.length===1){notify('Nu există ore acoperite în intervalul ales.');return}
  }
  saveCSV(data,active,active==='activity'?'Export CSV · activitate pe ore':'Export CSV · '+exported.length+(exported.length===1?' zi':' zile'));
}
// Quote external text and keep spreadsheets from evaluating it as a formula.
function csvText(value){
  if(value==null)return '';
  const clean=String(value).replace(/[\x00-\x1F\x7F-\x9F]/g,' ').trim();
  return '"'+(/^[=+@\-＝＋＠－]/.test(clean)?"'":'')+clean.replaceAll('"','""')+'"';
}
function saveCSV(data,name,message,period=now,asOf){
  const url=URL.createObjectURL(new Blob(['\uFEFF',data.map(row=>row.join(';')).join('\r\n')],{type:'text/csv;charset=utf-8'}));
  const day=asOf?roCalendar.format(asOf):partialDay;
  const time=asOf?roTime.format(asOf):sourceTime;
  const suffix=period.b===day?'_partial_'+time.replace(':',''):'';
  const a=document.createElement('a');a.href=url;a.download=`Green-Go_${name}_${period.a}_${period.b}${suffix}.csv`;
  document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),2000);
  notify(message);
}
$('#range').onclick=pickRange;$('#source').onclick=$('#methods').onclick=info;$('#export').onclick=csv;

$('#synced').textContent='Actualizat '+syncedTimestamp;
$('#asof').textContent=partialDay?dateLabel(partialDay)+' · parțial până la '+sourceTime:'Date până la '+dateLabel(lastDay,true);
$$('dialog').forEach(d=>d.addEventListener('click',e=>{if(e.target===d&&!(e.clientX>=d.getBoundingClientRect().left&&e.clientX<=d.getBoundingClientRect().right&&e.clientY>=d.getBoundingClientRect().top&&e.clientY<=d.getBoundingClientRect().bottom))d.close()}));
document.addEventListener('click',e=>{
  const btn=e.target.closest('button');
  if(!btn)return;
  const d=btn.dataset;
  if(btn.classList.contains('close'))btn.closest('dialog').close();
  if(d.page||d.go)go(d.page||d.go);
  if(d.days){
    const range=presetRange(d.days);
    if(range)select(...range,d.days);
    else updateRangeLimits();
  }
  if(d.help)notify(d.help);
  if(btn.id==='customer-summary')clientSummaryCSV();
  if(btn.id==='older-cohort')select(...presetRange('14'),'14');
  if(btn.id==='orders-template')saveCSV([orderFields,...now.rows.map(r=>[r.d,'','',''])],'model-livrari','Model CSV pentru livrări');
  if(btn.id==='orders-clear'){orders=null;render()}
  if(d.kind){kind=d.kind;render();$('[data-kind="'+kind+'"]').focus({preventScroll:true})}
  if(btn.id==='compare'){compare=!compare;btn.setAttribute('aria-pressed',String(compare));drawChart()}
  if(d.segment!=null){
    const was=btn.getAttribute('aria-pressed')==='true';
    $$('[data-segment]').forEach(b=>b.setAttribute('aria-pressed',String(!was&&b===btn)));highlight(was?null:btn);
  }
  if(d.sort){direction=sortKey===d.sort?-direction:-1;sortKey=d.sort;page=0;updateTable(d)}
  if(d.step){page+=Number(d.step);updateTable(d)}
  if(d.time){timeKey=d.time;render();$(`[data-time="${timeKey}"]`).focus({preventScroll:true})}
  if(d.slot)showSlot(btn);
});
document.addEventListener('change',e=>{
  if(e.target.id==='orders-file')loadOrders(e.target);
  if(e.target.id==='metric'){metric=e.target.value;render();$('#metric').focus({preventScroll:true})}
  if(e.target.id==='filter'){filter=e.target.value;page=0;updateTable()}
  if(e.target.id==='sort-by'){sortKey=e.target.value;page=0;updateTable()}
  if(e.target.id==='sort-order'){direction=Number(e.target.value);page=0;updateTable()}
  if(e.target.id==='dow'){dow=e.target.value===''?null:Number(e.target.value);render();$('#dow')?.focus({preventScroll:true})}
});
if(Object.hasOwn(sections,location.hash.slice(1)))active=location.hash.slice(1);
render();
reportStatus();
window.addEventListener('green-sync',reportStatus);
setInterval(reportStatus,60000);
