// Private dashboard only. Recompute from the same immutable restaurant rows as the ranking.
const forecastView=(()=>{
  const {example}=greenfield2027;
  const metrics={orders:'Comenzi plătite',gross:'Încasări brute',net:'Câștig GreenGO'};
  const reportYear=Number((SNAPSHOT.partialDay||SNAPSHOT.end).slice(0,4));
  const horizons={week:'Următoarele 7 zile',thirty:'Următoarele 30 de zile',month:'Finalul lunii',year:'Finalul anului '+reportYear,next:'Anul '+(reportYear+1)};
  const scenarios={low:'Prudent',base:'Realist',high:'Optimist'};
  const paths={low:'Ritm actual',base:'Proiecție',high:'Plan integral'};
  const labels=()=>view.projection.plan?paths:scenarios;
  const state={horizon:'month',scenario:'base',metric:'orders',day:'',shop:'',page:0,archive:'',reference:'',pay:{}};
  const keys=Object.keys(metrics);
  const escape=v=>String(v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
  const option=(value,label,current)=>`<option value="${escape(value)}" ${current===value?'selected':''}>${escape(label)}</option>`;
  const opts=(map,current)=>Object.entries(map).map(([v,k])=>option(v,k,current)).join('');
  const val=(k,v,detail=false)=>v==null?'—':k==='orders'?fmt(v,detail&&!Number.isInteger(v)?1:0):fmt(v/100,detail?2:0)+' lei';
  const zero=()=>({orders:0,gross:0,net:0});
  function addTo(dest,src){
    for(const k of keys)dest[k]=dest[k]==null||src[k]==null?null:dest[k]+src[k];
    return dest;
  }
  const sum=rows=>rows.reduce(addTo,zero());
  const selected=r=>state.scenario==='base'?r:r[state.scenario];
  const formatHour=h=>String(h).padStart(2,'0')+':00';
  const scheduleLabel=s=>!s?'Normal':s.to===0?'Închis':formatHour(s.from)+'–'+formatHour(s.to);
  const monthLabel=m=>new Intl.DateTimeFormat('ro-RO',{month:'long',year:'numeric',timeZone:'UTC'}).format(stamp(m+'-01'));
  const closeMonth=m=>new Date(Date.UTC(+m.slice(0,4),+m.slice(5,7),0)).toISOString().slice(0,10);
  const config=()=>SNAPSHOT.forecast;
  const editable=()=>ownerView()&&!!config();
  const names=new Map((SNAPSHOT.restaurants?.rows||[]).map(r=>[r.key,r.name]).sort((a,b)=>a[1].localeCompare(b[1],'ro')));
  let view;
  function restore(v){
    if(!v)return;
    for(const [k,map] of Object.entries({horizon:horizons,metric:metrics,scenario:scenarios}))
      if(typeof v[k]==='string'&&Object.hasOwn(map,v[k]))state[k]=v[k];
    if(state.horizon==='next'&&v.targetYear===reportYear)state.horizon='year';
    if(names.has(v.shop))state.shop=v.shop;
    if(typeof v.archive==='string')state.archive=v.archive;
    for(const key of ['july','full','relief'])state.pay[key]=v.pay?.[key]===true;
    state.annual=v.annual==='original'?'original':'revised';
    if(['normal','low','base','high'].includes(v.reference))state.reference=v.reference;
    if(typeof v.day==='string')state.day=v.day;
    if(Number.isInteger(v.page)&&v.page>=0)state.page=v.page;
  }
  function calculate(){
    const cutoff=forecastEngine.cutoff(SNAPSHOT),next=state.horizon==='next';
    const year=String(reportYear+Number(next));
    const start=next?year+'-01-01':move(cutoff,1);
    // Anchor to the latest report. Don't shift missing dates to zero after midnight.
    const anchor=partialDay||lastDay, month=anchor.slice(0,7), monthEnd=closeMonth(month);
    const ytd=state.horizon==='year',calendar=ytd||state.horizon==='month';
    const end=next||ytd?year+'-12-31':calendar?monthEnd:move(start,state.horizon==='week'?6:29);
    const begin=calendar?(ytd?year+'-01-01':month+'-01'):start;
    const a=begin<firstDay?firstDay:begin;
    const settings=config()||{schedules:[],goals:[],capacity:2,history:[]};
    const revision=year==='2027'&&(next||ytd)&&greenfield2027.project(SNAPSHOT,settings);
    const projection=revision||forecastEngine.project(SNAPSHOT,settings,end>monthEnd?end:monthEnd,start);
    const days=projection.days.filter(d=>d.d<=end);
    const actualByDate=new Map();
    for(const row of SNAPSHOT.restaurants?.rows||[]){
      if(!actualByDate.has(row.d))actualByDate.set(row.d,zero());
      addTo(actualByDate.get(row.d),row);
    }
    const actual=d=>actualByDate.get(d)||zero();
    // Keep staffing independent of the displayed metric and restaurant.
    // Include prior complete dates even on a short view. A partial day's
    // projection already includes receipts and must enter the series once.
    const rosterStart=(next?year:start.slice(0,4))+'-01-01';
    const demand=days.map(day=>({d:day.d,orders:selected(day).orders,observed:actual(day.d).orders}));
    for(const [d,row] of actualByDate)if(d>=rosterStart&&d<=cutoff&&d<=end)
      demand.push({d,orders:row.orders,observed:row.orders});
    const roster=greenfield2027.roster(demand,rosterStart,end);
    const actualRows=[];
    const total=zero(),low=zero(),high=zero(),chart=[];
    function point(d,isActual,row,lo,hi,special){
      const k=state.metric;
      addTo(total,row);addTo(low,lo);addTo(high,hi);
      chart.push({d,actual:isActual,special,daily:row[k],value:total[k],low:low[k],high:high[k]});
    }
    for(let d=a;d<=cutoff;d=move(d,1)){
      const row=actual(d);
      actualRows.push(row);
      point(d,true,row,row,row,false);
    }
    for(const day of days)point(day.d,false,selected(day),day.low,day.high,day.special);
    const rankings=new Map();
    for(const day of days)for(const r of day.restaurants){
      if(!rankings.has(r.key))rankings.set(r.key,{key:r.key,name:r.name,...zero()});
      addTo(rankings.get(r.key),selected(r));
    }
    const rank=[...rankings.values()].sort((a,b)=>(b[state.metric]??-Infinity)-(a[state.metric]??-Infinity)||a.name.localeCompare(b.name,'ro'));
    if(!rankings.has(state.shop))state.shop='';
    if(!days.some(day=>day.d===state.day))state.day=days[0]?.d||'';
    const done=sum(actualRows),future=sum(days.map(selected));
    if(calendar&&projection.partial&&days.length){
      const received=actual(start);
      addTo(done,received);
      for(const k of keys)if(future[k]!=null)future[k]-=received[k];
    }
    const monthRows=(SNAPSHOT.restaurants?.rows||[]).filter(r=>r.d.startsWith(month));
    const progress=sum(monthRows);
    const monthForecast=sum([...monthRows.filter(d=>d.d<=cutoff),...projection.days.filter(d=>d.d<=monthEnd).map(selected)]);
    return {cutoff,start,month,monthEnd,a,end,calendar,anchor,settings,projection,days,roster,chart,actual,rank,done,future,total,low,high,progress,monthForecast,next,ytd,year};
  }
  function tools(){
    return `<div class="fc-tools"><div class="fc-cluster"><span>Scenariu</span><div class="switch" aria-label="Scenariu">${Object.entries(labels()).map(([s,name])=>`<button data-fc-scenario="${s}" aria-pressed="${s===state.scenario}">${name}</button>`).join('')}</div></div>
      <button class="btn" id="fc-calendar" aria-haspopup="dialog">${ggMark('calendar')}Program de sărbători${view.settings.schedules.filter(r=>r.d>=view.start).length?' · '+view.settings.schedules.filter(r=>r.d>=view.start).length:''}</button></div>`;
  }
  function cards(){
    const {total,done,future,calendar,low,high,days}=view;
    return `<div class="fc-metrics">${keys.map((k,i)=>`<button class="card fc-metric" aria-pressed="${state.metric===k}" data-fc-metric="${k}">
      <span class="k-title"><span class="k-icon">${icon(['receipt','wallet','bank'][i],17)}</span>${view.projection.plan&&k==='net'?'GreenGO · condiții Stripe':metrics[k]}</span>
      <strong>${total[k]==null?'':days.length?'≈ ':''}${val(k,total[k])}</strong>
      <span>${total[k]==null?'În curs de reconciliere':calendar?'Realizat '+val(k,done[k])+(days.length?' · Estimat '+val(k,future[k]):''):view.projection.plan?['Media zilnică '+fmt(total.orders/365,1),'Brut pe comandă '+cash(ratio(total.gross,total.orders)),'După procesare · transport gratuit'][i]:`Prudent ${val(k,low[k])} · Optimist ${val(k,high[k])}`}</span>
    </button>`).join('')}</div>`;
  }
  function scope(){
    const {next,ytd,year,a,month,start,end,projection,settings}=view;
    if(projection.plan){
      const p=projection.plan;
      const explanation={
        low:'Ritmul observat se menține, cu variațiile din fiecare zi a săptămânii.',
        base:p.repeat?`Presupunem un plus net de ${fmt(p.additions,1)} gospodării active la 30 de zile, cu 3 comenzi pe lună fiecare.`:'Fără clienți noi cu plăți repetate în intervalul de referință, păstrăm ritmul observat.',
        high:`În acest exemplu, ținta lunară ajunge la o medie de ${Math.max(...p.targets)} de comenzi pe zi.`
      };
      return `<div class="fc-scope" id="fc-plan-2027">${icon('info',17)}<span><b>Greenfield Băneasa · ${labels()[state.scenario]}</b> · Țintele și bugetul sunt fictive. ${explanation[state.scenario]} ${p.hasSchedule?'Programul special se aplică pe fiecare restaurant.':'Am presupus program obișnuit în 2027.'} Graficul arată cererea. Al doilea curier intră flexibil de la 30 de comenzi pe zi și trece la normă întreagă după două săptămâni cu medii peste 37.</span></div>`;
    }
    if(next){
      const count=settings.schedules.filter(r=>r.d>=start&&r.d<=end).length;
      return `<div class="fc-scope">${icon('info',17)}<span><b>Proiecție pentru ${year}</b> · Folosim ritmul din ${interval(projection.referenceStart,projection.cutoff,true)} pentru aceleași zile ale săptămânii. ${count?'Am inclus excepțiile de program salvate pentru acest an.':'Am presupus program obișnuit tot anul.'} Estimarea nu include creșterea afacerii sau variațiile sezoniere.</span></div>`;
    }
    if(ytd){
      const prior=sum(SNAPSHOT.restaurants.rows.filter(r=>r.d>=a&&r.d<month+'-01'));
      return `<div class="fc-scope">${icon('info',17)}<span><b>Total anual</b> · Istoric disponibil din ${dateLabel(a,true)}. ${a<month+'-01'?`Înainte de ${monthLabel(month)} s-au înregistrat ${val('orders',prior.orders)} comenzi și ${val('gross',prior.gross,true)} brut.`:''} ${month.endsWith('-12')?'Estimarea pentru zilele rămase este aceeași ca la finalul lunii.':''}</span></div>`;
    }
    return '';
  }
  const dayCount=n=>n===1?'1 zi':fmt(n)+(n%100>=20||n>0&&n%100===0?' de zile':' zile');
  // Don't show 30.0 and one rider for a forecast just below the trigger.
  const dailyOrders=n=>n>=29.95&&n<30-1e-9?'&lt;30':val('orders',n,true);
  const secondMode={none:'Nealocat',flex:'Flexibil',full:'Normă întreagă'};
  function qualifyingWeeks(money){
    const d=money.fullFrom||money.best?.d;
    if(!d)return '';
    const averages=money.weeks||money.best.weeks;
    const show=n=>n>greenfield2027.permanentThreshold+1e-9&&n<37.005?'&gt;37':fmt(n,2);
    return `<p>${money.fullFrom?'Mediile care declanșează trecerea':'Cele două săptămâni cele mai apropiate de prag'} · ${interval(move(d,-14),move(d,-8))} <b>${show(averages[0])}/zi</b> · ${interval(move(d,-7),move(d,-1))} <b>${show(averages[1])}/zi</b>.</p>`;
  }
  function staffing(money){
    const first=money.firstDouble,full=money.fullFrom;
    return `<section id="fc-plan-staff">
      <h3>Al doilea curier · ${dayCount(money.secondDays)} în bugetul pe 2027</h3>
      <div class="fc-staff-stages">
        <div><span>Flexibil · ${dayCount(money.flexDays)}</span><b>${first?'Din '+dateLabel(first,true):'Fără zile la prag'}</b>
        <small>Alocăm al doilea curier în zilele cu cel puțin 30 de comenzi.</small></div>
        <div><span>Normă întreagă · ${dayCount(money.fullDays)}</span><b>${full?'Din '+dateLabel(full,true):'Pragul pentru normă întreagă nu este atins'}</b>
        <small>Verificăm zilnic ultimele două perioade consecutive de 7 zile. Dacă fiecare depășește în medie 37 de livrări pe zi, bugetăm norma întreagă din ziua următoare până la final de an.</small></div>
      </div>
      ${qualifyingWeeks(money)}
      <p>Numărăm livrările realizate și cele estimate în limita capacității. Includem zilele fără comenzi. Alege o lună pentru detalii.</p>
      <div class="fc-staff-key"><span>Flexibil</span><span>Normă întreagă</span></div>
      <div class="fc-staff-bars">${money.months.map((m,i)=>{
        const available=view.days.filter(day=>day.d.startsWith(m.month));
        const target=available.find(day=>day.d===full)||available.find(day=>allocation(day).mode!=='none')||available[0];
        const detail=monthLabel(m.month)+' · Flexibil '+dayCount(m.flexDays)+' · Normă întreagă '+dayCount(m.fullDays);
        return `<button type="button" ${target?'data-fc-staff="'+target.d+'"':'disabled'} aria-label="${detail}" title="${detail}">
          <b>${m.secondDays}</b><i><i style="height:${m.flexDays/m.length*100}%"></i><i style="height:${m.fullDays/m.length*100}%"></i></i><span>${monthNames[i]}</span>
        </button>`;
      }).join('')}</div>
      ${money.stretchDays?`<p>În ${dayCount(money.stretchDays)} cererea trece de 60 de comenzi. Pentru 61–80 de livrări, ambii curieri trebuie să poată lucra spre limita superioară.</p>`:''}
      ${money.overDays?`<p class="fc-pay-warning"><b>${fmt(money.excess,1)} comenzi peste capacitate în ${dayCount(money.overDays)}.</b> Ar fi nevoie de ajutor suplimentar. Bugetul include doar ${fmt(money.orders,1)} comenzi din cererea de ${fmt(money.demand,1)}. Păstrăm toate comenzile realizate.</p>`:''}
    </section>`;
  }
  function salaryPanel(money){
    const jan=greenfield2027.payroll(1,state.pay);
    const jul=greenfield2027.payroll(7,state.pay);
    const split=jan.total!==jul.total;
    const option=(key,text)=>`<label><input id="fc-pay-${key}" type="checkbox" ${state.pay[key]?'checked':''}>${text}</label>`;
    return `<section id="fc-payroll">
      <h3>Salarii curieri · cost pentru GreenGO</h3>
      <p>Un curier cu normă întreagă costă <b>${cash(jan.total)} pe lună</b> (brut ${cash(jan.wage)} + CAM ${cash(jan.cam)}). ${split?`Din iulie simulăm ${cash(jul.total)} pe lună (brut ${cash(jul.wage)} + CAM ${cash(jul.cam)}).`:''}</p>
      <div class="fc-pay-sums" aria-live="polite">
        <div><span>Primul curier · anual</span><b>${cash(money.primary)}</b><small>12 luni, inclusiv cele fără comenzi</small></div>
        <div><span>Al doilea curier · anual</span><b>${cash(money.secondary)}</b><small>Flexibil · ${dayCount(money.flexDays)} · Normă întreagă · ${dayCount(money.fullDays)}</small></div>
        <div><span>Cost salarial anual</span><b>${cash(money.courier)}</b><small>Brut ${cash(money.gross)} · CAM ${cash(money.cam)}</small></div>
      </div>
      <p>${state.pay.full?'Pentru comparație, bugetăm integral fiecare lună în care intervine al doilea curier. Datele de alocare rămân aceleași.':'În regim flexibil, costul se calculează proporțional cu zilele la prag. Din ziua trecerii la normă întreagă includem toate zilele calendaristice, chiar dacă volumul scade. În luna trecerii, fiecare zi se plătește o singură dată.'} Este o ipoteză de buget. Înlocuirile pentru zilele libere și sporurile se bugetează separat.</p>
      <div class="fc-pay-options">
        ${option('full','Compară cu un salariu întreg pentru al doilea curier în fiecare lună în care este necesar')}
        ${option('july','Simulează propunerea de 4.600 lei brut din iulie 2027')}
        ${option('relief','Simulează reducerea bazei CAM pe normă cu 200 lei în primul semestru și 100 lei în al doilea')}
      </div>
      <p>Estimări pe baza HG 146/2026 și a contribuției asiguratorii pentru muncă (CAM) de 2,25%. Verifică eligibilitatea pentru facilități. Simulările se aplică doar în această filă.</p>
    </section>`;
  }
  function planBudget(){
    const {projection:p,roster}=view;
    if(!p.plan)return '';
    const {actual,daily,repeat,fresh,additions,delivery}=p.plan;
    const money=greenfield2027.costRoster(roster,state.pay);
    const incomeRows=money.months.map(m=>`<div><span>${monthLabel(m.month).split(' ')[0]}</span>
      <span>${fmt(m.demand/m.length,1)}</span><span>${m.secondDays} / ${m.length}<small>${m.flexDays} flex · ${m.fullDays} normă</small></span><span>${val('gross',m.courier)}</span>
      <span>${val('gross',m.revenue)}</span><span>${val('net',m.result)}</span></div>`).join('');
    const alternative=greenfield2027.sensitivity(money,delivery);
    const unit=ratio(actual.net,actual.orders),basket=ratio(actual.gross,actual.orders);
    const breakEven=([one,two],period)=>one==null?'Venitul după procesare nu acoperă costurile.':
      `<p>${period}<b>Un curier</b> · ${fmt(one)} comenzi/lună (${fmt(one/30,1)}/zi). <b>Doi curieri</b> · ${fmt(two)} comenzi/lună (${fmt(two/30,1)}/zi).
      ${one>=900?'La un ritm constant, al doilea curier intră înainte de atingerea primului prag.':two>900?'La 30 de comenzi în fiecare zi, al doilea salariu duce din nou rezultatul sub zero.':''}
      ${two>2400?'Pragul cu doi curieri depășește cele 80 de livrări pe zi.':''}</p>`;
    const split=alternative&&alternative.firstHalf.some((v,i)=>v!==alternative.secondHalf[i]);
    const rows=[
      ['Valoarea coșurilor',money.basket,cash(example.basket)+' pe comandă'],
      ['Venit GreenGO',money.revenue,cash(example.revenue)+' pe comandă'],
      ['Salarii brute',-money.gross,'Un curier permanent și al doilea conform prognozei'],
      ['CAM',-money.cam,'Contribuția angajatorului'],
      ['Procesare card',-money.processing,cash(example.processing)+' pe comandă'],
      ['Flotă și hub',-money.overhead,cash(example.overhead)+' pe lună'],
      ['Rezultat după costurile listate',money.result,'Înainte de costurile suplimentare']
    ];
    return `<article class="card panel fc-plan" id="fc-budget-2027">
      <div class="panel-top"><h2>Buget demonstrativ pentru 2027</h2><span>Greenfield · ${labels()[state.scenario]}</span></div>
      ${delivery?`<div class="fc-delivery">
        <div><small>Comision GreenGO / comandă</small><b>${cash(delivery.commission)}</b></div>
        <div><small>Transport estimat / comandă</small><b>${cash(delivery.fee)}</b></div>
        <div><small>Venit înainte de procesare</small><b>${cash(delivery.commission+delivery.fee)}</b></div>
        <div><small>După procesare · estimare</small><b>${cash(delivery.after)}</b></div>
      </div>
      <p>Folosim comisionul observat în ${interval(delivery.since,delivery.until,true)}. În exemplul cu ${cash(example.revenue)} pe comandă, diferența ar aduce circa <b>${val('gross',money.orders*delivery.fee)}</b> din transport la ${val('orders',money.orders)} comenzi livrabile. Taxa este o medie orientativă. Efectul asupra cererii rămâne de măsurat.</p>
      ${delivery.after==null?'':`<p>La rata efectivă de procesare observată de ${fmt(100*delivery.processingRate,2)}% aplicată coșului cu transport, ar rămâne circa <b>${val('gross',money.orders*delivery.after)}</b> pe an înaintea costurilor de operare. Tariful efectiv poate varia.</p>`}`:
      '<p>Calculul transportului așteaptă reconcilierea comisioanelor din decembrie.</p>'}
      <div class="fc-plan-grid">
        <div>
          <h3>Ritmul observat în Stripe</h3>
          <strong>${fmt(daily,1)} comenzi/zi</strong>
          <p>${fmt(actual.orders)} comenzi · ${interval(p.referenceStart,p.cutoff,true)}. Din ${fmt(fresh)} clienți noi, ${fmt(repeat)} au plătit de cel puțin două ori.</p>
          <p>Pe comandă, ${cash(basket)} brut și <b>${cash(unit)} pentru GreenGO</b> după taxele Stripe și rambursări, înainte de cheltuielile operaționale. Graficul folosește aceste încasări observate.</p>
        </div>
        <div>
          <h3>Capacitatea unui curier</h3>
          <strong>${greenfield2027.capacity.trigger}–${greenfield2027.capacity.maximum} livrări/zi</strong>
          <p>În Greenfield, drumul de la restaurant la client durează aproximativ 5 minute. Preluarea, predarea și returul fac parte din timpul total.</p>
          <p>De la <b>30 de comenzi într-o zi</b> alocăm al doilea curier flexibil. Împreună pot livra <b>60–80 de comenzi</b> pe zi, pentru toate restaurantele.</p>
        </div>
        <div>
          <h3>Venit în exemplul de buget</h3>
          <strong>${val('gross',money.revenue)}</strong>
          <p>Simulăm venituri de ${cash(example.revenue)} pe comandă din livrări și comisioane. Presupunem un coș de ${cash(example.basket)} și un cost de procesare de ${cash(example.processing)} pe comandă.</p>
          <p>Toate aceste valori sunt fictive. Poți compara rezultatul cu estimarea bazată pe rata observată de procesare.</p>
        </div>
      </div>
      ${staffing(money)}
      ${salaryPanel(money)}
      ${alternative?`<section class="fc-cost-test"><h3>Rezultat anual cu transport plătit de client</h3>
        <div><span>Procesare din buget<b>${val('net',money.result)}</b></span>
        <span>Procesare la ${fmt(delivery.processingRate*100,2)}%<b>${val('net',alternative.result)}</b></span>
        <span>Comenzi livrabile în buget<b>${fmt(money.orders)}</b></span></div>
        <h3>Prag de rentabilitate la rata de procesare observată</h3>
        <p>Comparație pentru 30 de zile cu aceeași echipă în fiecare zi. Includem salariile și contribuțiile plus ${cash(example.overhead)} pentru flotă și hub. În lunile cu echipă variabilă, costul depinde de zilele cu doi curieri.</p>
        ${breakEven(alternative.firstHalf,split?'Semestrul I · ':'')}
        ${split?breakEven(alternative.secondHalf,'Semestrul II · '):''}
      </section>`:''}
      <details><summary>Bugetul anual ipotetic la ${cash(example.revenue)} pe comandă · ${val('net',money.result)} după costurile listate</summary>
        <div class="fc-plan-costs">${rows.map(([name,value,detail])=>`<div><span>${name}</span><small>${detail}</small><b>${val('net',value)}</b></div>`).join('')}</div>
        <p>Rezultatul include salariile și contribuțiile angajatorului. Coșul este valoarea plătită de clienți. Doar venitul GreenGO intră în calculul rezultatului. Nu adăugăm sumele din Stripe la veniturile ipotetice.</p>
        <p>Rezultatul exclude sporurile, orele suplimentare, contabilitatea separată, impozitul firmei și extinderea flotei.</p>
      </details>
      <details><summary>Curieri, salarii și rezultat pe luni</summary>
        <p>Pentru curierul 2, împărțim zilele bugetate în zile cu program flexibil și zile cu normă întreagă. Rezultatul folosește comenzile livrabile la tariful și costul de procesare din plan.</p>
        <div class="fc-list fc-month-cost"><div class="fc-list-head"><span>Luna</span><span>Cerere/zi</span><span>Zile curier 2</span><span>Salarii cu CAM</span><span>Venit</span><span>Rezultat</span></div>${incomeRows}</div>
      </details>
      <details><summary>Cum se formează cele trei scenarii</summary>
        <p><b>Ritm actual.</b> Repetăm profilul recent al fiecărui restaurant pe zile și ore. Prețurile și sumele rămase pentru GreenGO urmează tranzacțiile observate.</p>
        <p><b>Proiecție.</b> Considerăm orientativ fiecare client nou cu cel puțin două plăți drept o gospodărie activă în plus. În ${p.referenceDays} zile au fost ${repeat}, echivalentul a ${fmt(additions,1)} în 30 de zile. Este o ipoteză despre creșterea netă. Stripe nu identifică gospodării și nu garantează că acești clienți vor rămâne activi.</p>
        <p>Folosim jumătate din creșterea lunii în curs și toată creșterea lunilor anterioare. Păstrăm cel puțin ritmul deja observat. Aplicăm programul restaurantelor înainte de alocarea curierilor. Estimarea orară se folosește doar la analiza vârfurilor. Bugetul include până la 80 de livrări pe zi și păstrează integral comenzile deja realizate.</p>
        <p><b>Plan integral.</b> De la ianuarie la decembrie, țintele fictive sunt ${p.plan.targets.join(', ')} de comenzi pe zi. Împărțim cererea pe zile și pe restaurante după istoricul recent și scădem orele închise. Banda din grafic compară scenarii de volum.</p>
      </details>
    </article>`;
  }
  function yearBreakdown(){
    const {year,next,ytd,a,end,days,settings,cutoff}=view;
    if(!next&&!ytd)return '';
    const first=settings.annual?.find(r=>r.year===year);
    const revision=year==='2027'?settings.revised2027:null;
    const archive=state.annual==='original'&&first?first:revision||first;
    const months=Array.from({length:12},(_,i)=>year+'-'+String(i+1).padStart(2,'0')).filter(m=>closeMonth(m)>=a);
    const actual=SNAPSHOT.restaurants.rows.filter(r=>r.d>=a&&r.d<=cutoff);
    const k=state.metric;
    const archiveLabel=entry=>{
      const amounts=sum(entry.months.map(selected));
      const initial=entry===first;
      const type=initial?scenarios[state.scenario]:paths[state.scenario];
      return `<p class="${initial?'fc-year-archive':'fc-revised-archive'}"><b>${initial?'Inițial':'Revizuit'} · ${type}</b> · ${dateLabel(roCalendar.format(new Date(entry.issuedAt)),true)} · ${val('orders',amounts.orders)} comenzi · ${val('gross',amounts.gross)} brut · ${val('net',amounts.net)} după Stripe</p>`;
    };
    const reference=archive===first?'Inițial':'Revizuit';
    const name=m=>monthLabel(m).split(' ')[0];
    const line=(m)=>{
      const future=days.filter(day=>day.d.startsWith(m));
      const achieved=actual.filter(r=>r.d.startsWith(m));
      const current=sum([...achieved,...future.map(selected)]);
      const recorded=archive?.months.find(row=>row.month===m);
      const original=recorded?selected(recorded)[k]:null;
      const complete=closeMonth(m)<=lastDay;
      const error=complete&&original!=null&&current[k]?percent(Math.abs((current[k]-original)/current[k])):'—';
      const status=complete?'Realizat':future.length&&m+'-01'>cutoff&&partialDay?.slice(0,7)!==m?'Estimat':'Parțial';
      return `<button type="button" data-fc-month="${m}" ${!future.length?'disabled':''}>
        <span>${name(m)}<small>${status}</small></span>${keys.map(field=>`<span>${val(field,current[field],field==='orders')}</span>`).join('')}
        ${archive?`<span data-label="${reference} · ${metrics[k]}">${val(k,original,k==='orders')}</span><span>${error}</span>`:''}
      </button>`;
    };
    return `<article class="card panel" id="fc-year-breakdown">
      <div class="panel-top"><h2>${year} pe luni</h2>${revision&&first?`<select class="select" aria-label="Comparație anuală" id="fc-compare-annual">${opts({revised:'Compară cu revizuirea',original:'Compară cu estimarea inițială'},state.annual||'revised')}</select>`:''}</div>
      <p class="fc-note">Toate restaurantele · ${labels()[state.scenario]} · Alege o lună pentru a vedea estimările pe zile.</p>
      ${first?archiveLabel(first):''}${revision?archiveLabel(revision):''}
      <div class="fc-yrows ${archive?'fc-yarchive':''}">
        <div><span>Luna</span><span>Comenzi</span><span>Brut</span><span>GreenGO</span>${archive?`<span>${reference} · ${metrics[k]}</span><span>Eroare</span>`:''}</div>
        ${months.map(line).join('')}
      </div>
      ${archive?`<p class="fc-note">Estimarea arhivată și eroarea urmăresc indicatorul ales sus. Eroarea se calculează după fiecare lună completă, folosind rezultatele reale.</p>`:''}
    </article>`;
  }
  function ranking(){
    const {rank,days,start,end}=view;
    const k=state.metric, max=Math.max(1,...rank.map(r=>Math.abs(r[k]||0)));
    return `<article class="card panel fc-rank"><h2>Restaurante</h2><p class="fc-note">${metrics[k]} · ${interval(start,end)}</p>
      <div class="fc-shops">${rank.map(r=>`<button data-fc-shop="${escape(r.key)}" aria-pressed="${state.shop===r.key}"><span>${escape(r.name)}</span><b>${val(k,r[k],k==='orders')}</b>
      <i><i style="width:${100*Math.abs(r[k]||0)/max}%"></i></i></button>`).join('')}</div>
      <p class="fc-note">Alege un restaurant pentru detaliile pe zile.${view.projection.partial&&days.length?' Azi sunt incluse și comenzile deja primite.':''}</p></article>`;
  }
  const dailyRow=day=>state.shop?day.restaurants.find(r=>r.key===state.shop):day;
  const allocation=day=>view.roster.byDate.get(day.d);
  const driverLabel=n=>n===1?'1 curier':n+' curieri';
  const dayRule=d=>view.settings.schedules.filter(r=>r.d===d&&(!state.shop||r.key===state.shop));
  function daily(){
    const {days,rank}=view;
    const size=7, count=Math.ceil(days.length/size);
    state.page=Math.max(0,Math.min(state.page,count-1));
    const items=days.slice(state.page*size,(state.page+1)*size);
    return `<article class="card panel fc-daily"><div class="panel-top"><h2>Previziuni zilnice</h2>
      <select class="select" aria-label="Restaurant pentru previziunile zilnice" id="fc-shop">${option('','Toate restaurantele',state.shop)}${rank.map(r=>option(r.key,r.name,state.shop)).join('')}</select></div>
      <div class="fc-list"><div class="fc-list-head"><span>Ziua</span><span>Comenzi</span><span>Brut</span><span>GreenGO</span></div>
      ${items.map(day=>{
        const row=selected(dailyRow(day)),rules=dayRule(day.d);
        const info=rules.length?(state.shop?scheduleLabel(rules[0]):'Program special'):'';
        const {drivers,excess,mode}=allocation(day);
        return `<button data-fc-day="${day.d}" aria-pressed="${day.d===state.day}"><span>${shortNames[weekday(day.d)]}, ${dateLabel(day.d)}${info?`<small>${info}</small>`:''}<small class="fc-drivers fc-mode-${mode}">${driverLabel(drivers)}${mode==='none'?'':' · '+secondMode[mode]}${excess?' · peste limită':''}</small></span>${keys.map(k=>`<span>${k==='orders'?dailyOrders(row.orders):val(k,row[k],true)}</span>`).join('')}</button>`;
      }).join('')}</div>
      <div class="fc-pager"><span>${interval(items[0].d,items.at(-1).d,true)}</span>${count>1?`<button class="btn" data-fc-step="-1" aria-label="Zilele precedente" ${!state.page?'disabled':''}>${icon('left')}</button>${state.page+1} / ${count}<button class="btn" data-fc-step="1" aria-label="Zilele următoare" ${state.page>=count-1?'disabled':''}>${icon('right')}</button>`:''}</div>
      <p class="fc-note">Curierii sunt alocați pentru toate restaurantele. Alege o zi pentru detalii pe ore. Fracțiile exprimă volumul estimat.</p></article>`;
  }
  function fleet(){
    const day=view.days.find(r=>r.d===state.day),capacity=view.settings.capacity;
    const hourly=selected(dailyRow(day)).hours;
    const remaining=day.d===partialDay?Number(sourceTime.slice(0,2)):0;
    const rows=hourly.map((n,h)=>({h,n,count:Math.ceil(n/capacity-1e-10)})).filter(r=>r.n>0&&r.h>=remaining);
    const max=Math.max(1,...rows.map(r=>r.n));
    const {drivers,excess,mode}=allocation(day);
    return `<article class="card panel fc-fleet"><div class="panel-top"><h2>Curieri pe zi</h2>${editable()?'<button class="btn" id="fc-capacity">Ritm orar</button>':''}</div>
      <p class="fc-note">${weekdays[weekday(day.d)]}, ${dateLabel(day.d,true)} · Toate restaurantele</p>
      <div class="fc-day-staff"><b>${driverLabel(drivers)}</b> · ${dailyOrders(selected(day).orders)} comenzi GreenGO
        <small>Curierul 2 · <b>${secondMode[mode]}</b>${mode==='full'?' din '+dateLabel(view.roster.fullFrom,true)+(drivers?'':'. Fără tură astăzi, salariul rămâne în buget'):'. Intră flexibil de la 30 de comenzi pe zi'}.${excess?' Peste capacitate rămân '+fmt(excess,1)+' comenzi.':''}</small></div>
      <p class="fc-note">Test pentru orele de vârf · ${escape(names.get(state.shop)||'Toate restaurantele')} · ${fmt(capacity,1)} livrări/oră/curier</p>
      <div class="fc-hours">${rows.length?`<div><span>Ora</span><span>Comenzi</span><span>Necesar</span></div>`+rows.map(({h,n,count})=>`<div><span>${formatHour(h)}</span><span><i style="width:${n/max*100}%"></i><b>${fmt(n,1)}</b></span><strong>${count}</strong></div>`).join(''):'Fără comenzi estimate în orele rămase.'}</div>
      <p class="fc-note">Necesarul orar estimează câți curieri ar prelua simultan comenzile la ritmul ales. Nu schimbă alocarea zilnică sau bugetul.${remaining?' Ora în curs include și comenzile primite.':''}</p></article>`;
  }
  function goals(){
    const {settings,month,progress,monthForecast}=view;
    const goal=settings.goals.find(g=>g.month===month);
    return `<article class="card panel fc-goals"><div class="panel-top"><h2>Obiective lunare</h2>${editable()?`<button class="btn" id="fc-goal">${goal?'Modifică':'Stabilește obiective'}</button>`:''}</div>
      <p class="fc-note">${monthLabel(month)} · toate restaurantele</p>
      ${goal?keys.filter(k=>goal[k]).map(k=>{
        const pct=progress[k]==null?null:progress[k]/goal[k];
        return `<div class="fc-goal"><div><b>${metrics[k]}</b><span>${pct==null?'—':percent(pct)}</span></div><i><i style="width:${Math.max(0,Math.min(100,(pct||0)*100))}%"></i></i>
          <div class="fc-note"><span>${val(k,progress[k],true)} din ${val(k,goal[k],true)}</span><span>Estimat ${val(k,monthForecast[k])}</span></div></div>`;
      }).join(''):'<p class="fc-empty">Nu există obiective stabilite pentru această lună.</p>'}
      </article>`;
  }
  // Compare immutable predictions with matching *completed* dates only. A
  // late refund may change the realized amount, never the original forecast.
  function baseline(){
    const saved=[...(view.settings.monthly||[])].sort((a,b)=>b.month.localeCompare(a.month));
    if(!saved.length)return '';
    const archive=saved.find(r=>r.month===state.archive)||saved[0];
    const {through,issuedAt,month,variants}=archive;
    const choices=variants?.normal?{normal:'Realist · program normal',base:'Realist · program special',low:'Prudent · program special',high:'Optimist · program special'}:scenarios;
    const reference=variants?.[state.reference]||state.reference==='base'?state.reference:(variants?.normal?'normal':'base');
    const initial=variants?.[reference]||archive;
    const {remaining}=initial;
    const end=closeMonth(month),start=move(through,1);
    const entire=end<=lastDay;
    const when=dateLabel(through,true)+', '+roTime.format(new Date(issuedAt));
    function actual(from,to){
      const entries=SNAPSHOT.restaurants.rows.filter(r=>r.d>=from&&r.d<=to);
      const amounts=sum(entries);
      if(entries.some(r=>r.unverified))amounts.orders=null;
      return amounts;
    }
    function comparison(expected,result,primary){
      return `<div class="fc-baseline-grid">
        <div class="fc-baseline-labels"><span>Indicator</span><span>Previziune inițială</span><span>Rezultat real</span><span>Diferență</span><span>Eroare</span></div>
        ${keys.map(k=>{
          const value=result?.[k],before=expected[k];
          const delta=before==null||value==null?null:value-before;
          const error=delta==null||value===0?null:Math.abs(delta/value);
          return `<div ${primary?`data-fc-baseline="${k}"`:''}>
            <b>${metrics[k]}</b>
            <span data-label="Previziune inițială">${val(k,before,!primary)}</span>
            <span data-label="Rezultat real">${val(k,value,true)}</span>
            <span data-label="Diferență">${delta>0?'+':''}${val(k,delta,true)}</span>
            <span data-label="Eroare">${error==null?'—':percent(error)}</span>
          </div>`;
        }).join('')}
      </div>`;
    }
    const elapsed=remaining.filter(r=>r.d<=lastDay);
    const latest=elapsed.at(-1)?.d;
    return `<article class="card panel fc-baseline">
      <div class="panel-top"><h2>Previziunea inițială și rezultatul real</h2>
        <div class="fc-cluster">
          ${variants?`<select id="fc-reference" class="select" aria-label="Scenariu arhivat">${opts(choices,reference)}</select>`:''}
          <select id="fc-month" class="select" aria-label="Luna previziunii inițiale">${saved.map(r=>option(r.month,monthLabel(r.month),month)).join('')}</select>
        </div>
      </div>
      <p class="fc-note">${choices[reference]} · date din ${when} · toate restaurantele · valorile inițiale rămân fixe.</p>
      ${comparison(initial,entire?actual(month+'-01',end):null,true)}
      ${entire?'':`<p class="fc-note">Rezultatele lunii vor apărea la prima sincronizare care include ziua completă de ${dateLabel(end,true)}.</p>`}
      <div class="fc-baseline-future">
        <h3>${latest?'Perioada estimată · '+interval(start,latest,true):'Perioada estimată · '+interval(start,end,true)}</h3>
        ${latest?`<p class="fc-note">Comparația include doar zilele complete de după estimarea inițială.</p>${comparison(sum(elapsed),actual(start,latest),false)}`:
          `<p class="fc-note">Vom compara separat zilele de după ${dateLabel(through)}, pe măsură ce avem rezultate complete.</p>`}
      </div>
      ${latest?'<p class="fc-note">Diferența se calculează scăzând estimarea din rezultatul real. Eroarea este diferența absolută raportată la valoarea reală și lipsește dacă aceasta este zero. Sumele reale includ ultimele rambursări și corecții disponibile.</p>':''}
    </article>`;
  }
  function accuracy(){
    const entries=view.settings.history.filter(r=>r.d<=view.cutoff&&r.d>=firstDay).sort((a,b)=>b.d.localeCompare(a.d)).slice(0,30);
    const k=state.metric,scale=k==='orders'?10:1;
    const counts={above:0,below:0,equal:0},rows=[];
    let absoluteError=0;
    for(const entry of entries){
      const forecast=entry[k],actual=view.actual(entry.d)[k];
      if(forecast==null||actual==null)continue;
      // Preserve the original precision for MAE. Subtract the displayed values
      // in tenths of orders or bani so an exact match never shows +0 or −0.
      absoluteError+=Math.abs(actual-forecast);
      const estimate=Math.sign(forecast)*Math.round(Math.abs(forecast)*scale);
      const delta=(actual*scale-estimate)/scale;
      const direction=delta>0?'above':delta<0?'below':'equal';
      counts[direction]++;
      const sign=delta>0?'+':delta<0?'−':'';
      rows.push(`<div><span>${dateLabel(entry.d)}</span><span>${val(k,estimate/scale,true)}</span><span>${val(k,actual,true)}</span><span data-direction="${direction}">${sign}${val(k,Math.abs(delta),true)}</span></div>`);
    }
    const days=n=>n===1?'1 zi':n+' zile';
    return `<article class="card panel fc-accuracy"><h2>${ggMark('target')}Precizia previziunilor</h2>
      <p class="fc-note">${metrics[k]} · scenariul realist din seara precedentă</p>
      ${rows.length?`<div class="fc-score">${val(k,absoluteError/rows.length,true)} <span>abatere absolută medie în ${days(rows.length)}</span></div>
        <div class="fc-directions">
          <span data-direction="above">${icon('gg-rise',16)}${days(counts.above)} peste estimare</span>
          <span data-direction="below">${icon('gg-fall',16)}${days(counts.below)} sub estimare</span>
          ${counts.equal?`<span data-direction="equal">${days(counts.equal)} la nivelul estimat</span>`:''}
        </div>
        <div class="fc-list"><div class="fc-list-head"><span>Ziua</span><span>Estimat</span><span>Realizat</span><span>Abatere</span></div>
        ${rows.join('')}</div>`:
        '<p class="fc-empty">Prima comparație va apărea după încheierea unei zile pentru care există o estimare salvată în avans.</p>'}
      </article>`;
  }
  function methods(){
    const {projection:p,cutoff,days,settings}=view;
    const overrides=settings.schedules.filter(s=>s.d>=p.start&&s.d<=view.end);
    let impact='';
    if(overrides.length){
      // Keep historical closures identical in both forecasts.
      const standard={...settings,schedules:settings.schedules.filter(s=>s.d<p.start)};
      const normal=p.plan?greenfield2027.project(SNAPSHOT,standard):forecastEngine.project(SNAPSHOT,standard,view.end,p.start);
      const typical=sum(normal.days.map(selected)),planned=sum(days.map(selected));
      const change=k=>val(k,Math.max(0,typical[k]-planned[k]),k==='orders');
      impact='Diferența estimată față de programul obișnuit · −'+change('orders')+' comenzi și −'+change('gross')+' brut.';
    }
    const week=offset=>sum(Array.from({length:7},(_,i)=>view.actual(move(cutoff,-offset-i)))).orders;
    const comparison=p.referenceDays<14?'':`În ultimele 7 zile de referință am avut ${fmt(week(0))} comenzi, față de ${fmt(week(7))} în cele 7 zile anterioare.`;
    const notes=[
      impact,
      p.partial&&days.length?'Prima zi include ce s-a încasat până la '+sourceTime+' și o estimare pentru orele rămase.':'',
      p.estimatedHours?'Până la următoarea sincronizare folosim distribuția orară a întregii platforme.':'',
      p.unverified?fmt(p.unverified)+' plăți fără comandă confirmată în datele de referință.':'',
      p.limited?'Istoric limitat. Estimările pot varia mult.':'',
      days.length&&!overrides.length&&!view.next?'Se aplică programul obișnuit.'+(editable()?' Adaugă separat zilele cu program special.':''):''
    ].filter(Boolean);
    if(p.plan)return impact?`<p class="fc-note">${impact}</p>`:'';
    return `<div class="fc-explain">${notes.length?`<span>${notes.join(' ')}</span>`:''}
      <details><summary>Cum se calculează previziunile</summary>
      <p>Folosim comenzile confirmate și încasările din ${interval(p.referenceStart,cutoff,true)}. Comparăm aceleași zile ale săptămânii și aceleași ore, separat pentru fiecare restaurant. Includem zilele fără vânzări. Excludem orele marcate ca închise. Folosim între două și patru săptămâni, când istoricul permite.</p>
      <p>${comparison} Scenariile prudent și optimist modifică volumul viitor cu ±${percent(p.spread)}, pe baza diferenței dintre ultimele două săptămâni. Banda arată scenarii posibile. Cererea de sărbători rămâne incertă, mai ales pentru perioade îndepărtate.</p>
      <p>Estimăm câștigul GreenGO folosind ponderea recentă a câștigului din brut pentru fiecare restaurant, după rambursări și taxe Stripe, înaintea cheltuielilor de operare. Valorile în curs de reconciliere apar cu „—”. Intervalele sunt în ora României.</p>
      </details></div>`;
  }
  function render(){
    $('#fc-horizon')?.remove();
    $('#export').insertAdjacentHTML('beforebegin',`<select class="btn" aria-label="Orizont de prognoză" id="fc-horizon">${opts(horizons,state.horizon)}</select>`);
    $('#export').lastChild.textContent=' Exportă CSV';
    $('#subtitle').classList.remove('partial');
    view=calculate();
    $('#export').title='Exportă previziunile zilnice · '+(names.get(state.shop)||'Toate restaurantele');
    const {a,end,cutoff,calendar,days,projection,chart}=view;
    const ready=projection.referenceStart&&names.size&&(days.length||end===cutoff);
    $('#subtitle').textContent=ready?interval(a,end,true)+(calendar?' · Realizat până pe '+dateLabel(cutoff):' · '+labels()[state.scenario]):'Estimări pe baza plăților din Stripe';
    $('#export').disabled=!days.length;
    const root=$('#view');
    if(!ready){
      root.innerHTML='<section class="fc"><article class="card panel"><h2>Date insuficiente pentru previziuni</h2><p class="note">Avem nevoie de comenzi confirmate recent și de distribuția lor pe ore. Estimările se vor recalcula la sincronizare.</p></article>'+baseline()+'</section>';
      return;
    }
    root.innerHTML=`<section class="fc">
      ${tools()}${cards()}${scope()}
      <div class="fc-main ${days.length?'':'fc-full'}"><article class="card" id="fc-chart"></article>${days.length?ranking():''}</div>
      ${methods()}${planBudget()}
      ${yearBreakdown()}
      ${view.next?'':baseline()}
      ${days.length?`<div class="fc-main fc-detail">${daily()}${fleet()}</div>`:'<p>Interval încheiat. Alege următoarele 7 sau 30 de zile pentru previziuni.</p>'}
      ${view.next?'':`<div class="fc-main fc-pair">${goals()}${accuracy()}</div>`}
    </section>`;
    forecastChart.mount($('#fc-chart'),{metric:state.metric,rows:chart,scenario:state.scenario,plan:!!projection.plan});
  }
  function csv(){
    if(!view.days.length)return;
    const restaurant=(names.get(state.shop)||'Toate restaurantele').replace(/^(?=[\s=+@-])/,"'").replaceAll('"','""');
    const rows=[['Data','Scenariu','Comenzi estimate','Brut estimat (lei)','Câștig GreenGO estimat (lei)','Necesar la vârf (test orar)','Program special','Include ore realizate','Restaurant']];
    const plan=view.projection.plan;
    if(plan)rows[0].push('Transport demonstrativ (lei)','Venit demonstrativ la '+cash(example.revenue)+' pe comandă (lei)','După procesare estimată cu transport (lei)');
    rows[0].push('Regim curier 2','Curieri alocați GreenGO','Cerere peste capacitate GreenGO');
    for(const day of view.days){
      const row=selected(dailyRow(day));
      const n=(v,f=2)=>v==null?'':v.toFixed(f).replace('.',',');
      rows.push([day.d,labels()[state.scenario],n(row.orders),n(row.gross/100),row.net==null?'':n(row.net/100),
        Math.ceil(Math.max(...row.hours)/view.settings.capacity-1e-10),dayRule(day.d).length?'Da':'Nu',day.d===partialDay?'Da':'Nu','"'+restaurant+'"']);
      const {drivers,excess,served,mode}=allocation(day);
      if(plan){
        const q=plan.delivery;
        // Share unserved forecasts proportionally without cutting paid orders.
        const observed=day.d===partialDay&&state.shop?SNAPSHOT.restaurants.rows.find(r=>r.d===day.d&&r.key===state.shop)?.orders||0:0;
        const future=selected(day).orders-view.actual(day.d).orders;
        const count=state.shop?row.orders-(excess&&future>0?(row.orders-observed)*excess/future:0):served;
        rows.at(-1).push(q?n(count*q.fee/100):'',n(count*example.revenue/100),q?.after==null?'':n(count*q.after/100));
      }
      rows.at(-1).push(secondMode[mode],drivers,n(excess));
    }
    saveCSV(rows,'previziuni','Previziuni zilnice · '+(names.get(state.shop)||'Toate restaurantele'),{a:view.start,b:view.end});
  }
  function form(title,body,commit){
    const dlg=document.createElement('dialog');
    dlg.id='fc-dialog';dlg.setAttribute('aria-labelledby','fc-modal-title');
    dlg.innerHTML=`<div class="modal-head"><h2 id="fc-modal-title">${title}</h2><button class="close" aria-label="Închide">${icon('x')}</button></div>
      <form><fieldset>${body}</fieldset><p role="alert" id="fc-error"></p>
        <div class="modal-actions"><button title="Închide" class="btn close" type="button">${commit?'Anulează':'Închide'}</button>
        ${commit?'<button type="submit" class="btn primary" id="fc-save">Salvează</button>':''}</div></form>`;
    let saving=false;
    dlg.addEventListener('cancel',e=>{if(saving)e.preventDefault()});
    dlg.addEventListener('close',()=>dlg.remove(),{once:true});
    document.body.append(dlg);
    dlg.querySelector('form').onsubmit=async e=>{
      e.preventDefault();
      if(!commit||saving)return;
      const {version,schedules,goals,capacity}=config();
      const draft=structuredClone({version,schedules,goals,capacity});
      const error=commit(draft);
      if(error){$('#fc-error').textContent=error;return}
      saving=true;$('#fc-error').textContent='';$('#fc-save').textContent='Se salvează…';
      const disable=b=>dlg.querySelectorAll('fieldset,.close,#fc-save').forEach(el=>el.disabled=b);
      disable(true);
      try{
        const res=await fetch('/api/forecast',{method:'POST',redirect:'error',cache:'no-store',credentials:'same-origin',signal:AbortSignal.timeout(12000),
          headers:{'Content-Type':'application/json','X-Green-Go':'1'},body:JSON.stringify(draft)});
        if(!res.ok){
          $('#fc-error').textContent=res.status===409?'Setările s-au schimbat în altă filă. Reîncarcă pagina înainte de a salva din nou.':
            res.status===400?'Verifică intervalele și numărul de excepții.':'Salvarea nu a reușit. Verifică sesiunea de autentificare.';
          return;
        }
        const updated=await res.json();
        if(updated.version!==version+1||!Array.isArray(updated.schedules))throw Error();
        SNAPSHOT.forecast=updated;
        dlg.close();dlg.remove();
        if(active==='forecast')render();
        notify('Setările au fost salvate. Previziunile au fost recalculate.');
      }catch{
        const warning=dlg.querySelector('#fc-error');
        if(warning)warning.textContent='Nu am putut confirma salvarea. Verifică conexiunea și reîncarcă pagina.';
      }finally{
        saving=false;disable(false);dlg.querySelector('#fc-save').textContent='Salvează';
      }
    };
    dlg.showModal();
    return dlg;
  }
  function targets(){
    const month=view.month,g=view.settings.goals.find(r=>r.month===month);
    form('Obiective lunare',`<p>${monthLabel(month)} · toate restaurantele</p>${keys.map(k=>{
      const money=k!=='orders';
      const value=g?.[k]?g[k]/(money?100:1):'';
      return `<label>${metrics[k]}${money?' (lei)':''}<input type="number" step="${money?'0.01':'1'}" min="${money?'0.01':'1'}" max="1000000000" id="fc-target-${k}" value="${value}" placeholder="Fără obiectiv"></label>`;
    }).join('')}<p>Lasă liber câmpul unui obiectiv pentru a-l elimina.</p>`,draft=>{
      const goal={month};
      for(const k of keys){
        const el=$('#fc-target-'+k);
        goal[k]=el.value?Math.round(el.valueAsNumber*(k==='orders'?1:100)):null;
      }
      draft.goals=draft.goals.filter(g=>g.month!==month);
      if(keys.some(k=>goal[k]))draft.goals.push(goal);
    });
  }
  function capacity(){
    form('Ritmul la orele de vârf',`<label>Comenzi pe oră pentru un curier<input required id="fc-speed" type="number" value="${view.settings.capacity}" min="0.1" max="20" step="0.1"></label>
      <p>Introdu o valoare între 0,1 și 20 pentru analiza orară. Capacitatea zilnică rămâne 30–40 de livrări pe curier.</p>`,draft=>{
        draft.capacity=$('#fc-speed').valueAsNumber;
      });
  }
  function calendar(){
    const admin=editable();
    const pending=structuredClone(view.settings.schedules);
    const min=view.start,max=view.next?view.end:move(min,730);
    const quick=new Set();
    for(let y=+min.slice(0,4);y<=+min.slice(0,4)+1;y++)
      for(const md of ['01-01','01-02','12-24','12-25','12-26','12-31']){
        const d=y+'-'+md;
        if(d>=min)quick.add(d);
      }
    const dates=[...quick].slice(0,6);
    let date=pending.filter(s=>s.d>=min&&s.d<=max).map(s=>s.d).sort()[0]||dates.find(d=>d<=view.end)||min;
    const dialog=form(ggMark('calendar')+'Program de sărbători',`<p>Setările modifică doar previziunile GreenGO. Orele sunt cele din România.</p>
      <div class="fc-dates">${dates.map(d=>`<button type="button" class="btn" data-fc-date="${d}">${dateLabel(d)}</button>`).join('')}</div>
      <label>Data programului<input type="date" id="fc-date" min="${min}" max="${max}" required value="${date}"></label>
      <div id="fc-rules"></div>
      <p id="fc-impact" aria-live="polite"></p>
      <div id="fc-other"></div>`,admin?draft=>{
        if(!read())return 'Ora de închidere trebuie să fie după ora deschiderii.';
        draft.schedules=pending;
      }:null);
    const field=$('#fc-date');
    const custom=(h,from)=>Array.from({length:24},(_,i)=>option(i+(from?0:1),formatHour(i+(from?0:1)),h)).join('');
    const impact=()=>{
      const changes=pending.filter(s=>s.d>=min&&s.d<=max);
      const all=[...new Set(changes.map(r=>r.d))].sort();
      $('#fc-other').innerHTML=all.length?`<p>Zile cu program special</p><div class="fc-dates">${all.map(d=>`<button type="button" data-fc-date="${d}" class="btn">${dateLabel(d,true)} · ${changes.filter(r=>r.d===d).length}</button>`).join('')}</div>`:'';
      dialog.querySelectorAll('[data-fc-date]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.fcDate===date)));
      let message='';
      if(date<=move(view.cutoff,732)){
        const revised=view.projection.plan&&date.startsWith('2027-');
        const day=revised?greenfield2027.project(SNAPSHOT,{...view.settings,schedules:pending})?.days.find(r=>r.d===date):forecastEngine.project(SNAPSHOT,{schedules:pending},date,date).days.at(-1);
        if(day)message=`${dateLabel(date,true)} · ${revised?'Proiecție':'Scenariul realist'} pentru toate restaurantele · ${val('orders',day.orders,true)} comenzi · ${val('gross',day.gross,true)} brut`;
      }
      $('#fc-impact').textContent=message||'Data aleasă este în afara perioadei de estimare.';
    };
    function populate(){
      field.value=date;
      $('#fc-rules').innerHTML=[...names].map(([key,name])=>{
        const rule=pending.find(r=>r.d===date&&r.key===key);
        const mode=!rule?'normal':!rule.to?'closed':'custom';
        return `<div data-fc-key="${escape(key)}"><b>${escape(name)}</b>${admin?`
          <select class="select" data-fc-mode aria-label="Program ${escape(name)}">${opts({normal:'Normal',closed:'Închis',custom:'Ore speciale'},mode)}</select>
          <div class="fc-time" ${mode!=='custom'?'hidden':''}>
            <label>De la<select class="select" data-fc-from>${custom(rule?.to?rule.from:11,true)}</select></label>
            <label>Până la<select class="select" data-fc-to>${custom(rule?.to||17,false)}</select></label>
          </div>`:`<span>${scheduleLabel(rule)}</span>`}</div>`;
      }).join('');
      impact();
    }
    function read(){
      if(!admin)return true;
      const rows=[];
      $('#fc-error').textContent='';
      for(const row of dialog.querySelectorAll('[data-fc-key]')){
        const mode=row.querySelector('[data-fc-mode]').value;
        const range=row.querySelector('.fc-time');
        range.hidden=mode!=='custom';
        if(mode==='normal')continue;
        const from=mode==='closed'?0:Number(row.querySelector('[data-fc-from]').value);
        const to=mode==='closed'?0:Number(row.querySelector('[data-fc-to]').value);
        if(mode==='custom'&&from>=to){
          $('#fc-error').textContent='Ora de închidere trebuie să fie după ora deschiderii.';
          $('#fc-impact').textContent='';
          return false;
        }
        rows.push({d:date,key:row.dataset.fcKey,from,to});
      }
      const others=pending.filter(r=>r.d!==date);
      pending.splice(0,pending.length,...others,...rows);
      return true;
    }
    function switchDate(d){
      if(!read()){field.value=date;return}
      date=d;populate();
    }
    dialog.addEventListener('click',e=>{
      const d=e.target.closest('[data-fc-date]')?.dataset.fcDate;
      if(d)switchDate(d);
    });
    dialog.addEventListener('change',e=>{
      if(e.target===field){if(field.validity.valid)switchDate(field.value)}
      else if(read())impact();
    });
    populate();
  }
  document.addEventListener('click',e=>{
    if(typeof active==='undefined'||active!=='forecast')return;
    const btn=e.target.closest('button');
    if(!btn)return;
    const d=btn.dataset;
    if(btn.id==='fc-calendar')return calendar();
    if(btn.id==='fc-goal'&&editable())return targets();
    if(btn.id==='fc-capacity'&&editable())return capacity();
    let target;
    if(d.fcMetric){state.metric=d.fcMetric;target='[data-fc-metric="'+state.metric+'"]'}
    else if(d.fcScenario){state.scenario=d.fcScenario;target='[data-fc-scenario="'+state.scenario+'"]'}
    else if(d.fcShop){state.shop=state.shop===d.fcShop?'':d.fcShop;target='#fc-shop'}
    else if(d.fcMonth||d.fcStaff){
      const index=view.days.findIndex(day=>day.d.startsWith(d.fcStaff||d.fcMonth));
      if(index<0)return;
      state.shop='';state.page=Math.floor(index/7);state.day=view.days[index].d;
      target='[data-fc-day="'+state.day+'"]';
    }
    else if(d.fcStep){state.page+=Number(d.fcStep);state.day=view.days[state.page*7].d;target='[data-fc-day="'+state.day+'"]'}
    else if(d.fcDay){state.day=d.fcDay;target='[data-fc-day="'+state.day+'"]'}
    else return;
    render();
    $(target)?.focus({preventScroll:true});
    if(d.fcShop||d.fcMonth||d.fcStaff)$('.fc-daily').scrollIntoView({block:'start'});
    if(d.fcDay&&innerWidth<960)$('.fc-fleet').scrollIntoView({block:'start'});
  });
  document.addEventListener('change',e=>{
    const {id,value}=e.target;
    if(id==='fc-horizon'){state.horizon=value;state.page=0;state.day=''}
    else if(['fc-pay-july','fc-pay-full','fc-pay-relief'].includes(id)){
      state.pay[id.slice(7)]=e.target.checked;
      const panel=$('#fc-budget-2027');
      const expanded=Array.from(panel.querySelectorAll('details'),el=>el.open);
      panel.outerHTML=planBudget();
      $$('#fc-budget-2027 details').forEach((el,i)=>el.open=expanded[i]);
      $('#'+id).focus({preventScroll:true});
      return;
    }
    else if(id==='fc-compare-annual'){
      state.annual=value;
      $('#fc-year-breakdown').outerHTML=yearBreakdown();
      $('#fc-compare-annual').focus({preventScroll:true});
      return;
    }
    else if(id==='fc-month'||id==='fc-reference'){
      if(id==='fc-month'){state.archive=value;state.reference=''}
      else state.reference=value;
      $('.fc-baseline').outerHTML=baseline();
      $('#'+id).focus({preventScroll:true});
      return;
    }
    else if(id==='fc-shop')state.shop=value;
    else return;
    render();$('#'+id).focus({preventScroll:true});
  });
  return {render,csv,restore,snapshot:()=>({...state,targetYear:reportYear+Number(state.horizon==='next')})};
})();
