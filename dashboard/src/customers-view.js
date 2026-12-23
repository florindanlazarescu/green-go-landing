// Private customer profiles are scoped to this view. Only aggregates enter the CSV.
const customerInsights=(()=>{
  let session;
  const limit=10;
  const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const fold=value=>value.normalize('NFD').replace(/\p{M}/gu,'').trim().toLowerCase();
  const segments=[
    ['new','Noi','1 comandă'],['repeat','Recurenți','2–3 comenzi'],
    ['loyal','Fideli','4–9 comenzi'],['vip','VIP','10+ comenzi']
  ];
  const segment=n=>segments[n>=10?3:n>=4?2:n>=2?1:0];
  const personLabel={new:'Nou',repeat:'Recurent',loyal:'Fidel',vip:'VIP'};
  const marks={new:'user',repeat:'loop',loyal:'star',vip:'gem',risk:'hour',inactive:'pause'};
  const recency=age=>age>=30?'inactive':age>=14?'risk':'recent';
  const recentLabel={inactive:'Inactiv',risk:'În risc',recent:'Activ recent'};
  function badges(c,profile=false){
    const [tag]=segment(c.history.orders),age=recency(c.age);
    const badge=(key,label)=>`<span class="ci-badge">${ggMark(marks[key])}${label}</span>`;
    return badge(tag,personLabel[tag])+(age==='recent'?
      (profile?' · '+recentLabel.recent:''):badge(age,recentLabel[age]));
  }
  const days=n=>n===1?'1 zi':fmt(n)+' zile';
  const gap=n=>n==null?'—':n===0?'Simultane':n<1/24?Math.max(1,Math.round(n*1440))+' min':
    n<1?fmt(n*24,1)+' ore':n===1?'1 zi':fmt(n,1)+' zile';
  const date=d=>d?dateLabel(d,d.slice(0,4)!==now.b.slice(0,4)):'—';
  const counts=clients=>segments.map(([key])=>clients.filter(c=>segment(c.history.orders)[0]===key).length);
  function coverageNote(c){
    const warnings=[
      [c.unidentified,'fără client identificabil'],[c.missingOrder,'fără comandă sau restaurant confirmat'],
      [c.ambiguous,'cu referințe ambigue']
    ].filter(([n])=>n).map(([n,label])=>fmt(n)+' '+label);
    return warnings.length?`<p class="ci-warning">Date parțiale. Plăți excluse din numărul comenzilor · ${warnings.join(' · ')}. Referințele noi pot apărea după verificarea Stripe.</p>`:'';
  }
  function metrics(r){
    const c=r.coverage;
    const k=(label,value,detail,id='')=>`<div><span>${label}</span><strong ${id?'id="'+id+'"':''}>${value}</strong><small>${detail}</small></div>`;
    return `<article class="card panel ci-overview">
      <div class="panel-top"><h2>Comenzi după rambursări</h2><span class="ci-date">${icon('calendar',15)} ${interval(r.a,r.b)}</span></div>
      <div class="ci-summary">
        ${k('Recurență la comenzi',percent(ratio(r.repeat,r.active)),r.active?fmt(r.repeat)+' din '+fmt(r.active)+' clienți':'Fără clienți eligibili','ci-rate')}
        ${k('Clienți cu comenzi',fmt(r.active),fmt(r.orders)+(r.orders===1?' comandă distinctă':' comenzi distincte'),'ci-active')}
        ${k('Clienți cu 2+ comenzi',fmt(r.repeat),'În perioada selectată')}
        ${k('La 2+ restaurante',fmt(r.multi),r.active?percent(r.multi/r.active)+' dintre clienți':'Fără clienți eligibili')}
      </div>
      <p class="note">Plăți incluse · ${fmt(c.eligible)} din ${fmt(c.payments)}. Rambursări integrale · ${fmt(c.refunded)}. Recurența măsoară clienții cu cel puțin două comenzi distincte în interval.</p>
      ${coverageNote(c)}
      ${c.payments!==now.total.n?'<p class="ci-warning">Lista comenzilor și raportul de plăți au fost citite la momente diferite. Verifică din nou după sincronizare.</p>':''}
      <details class="ci-help"><summary>Cum se calculează</summary>
        <p>Grupăm plățile după restaurant și codul comenzii. O comandă se numără o dată, în ziua primei plăți rămase după rambursări. O rambursare parțială păstrează comanda. O rambursare integrală elimină plata din calculul recurenței.</p>
        <p>Identificăm clienții după e-mail, inclusiv cel de facturare sau de pe chitanță, iar în lipsa lui folosim clientul Stripe. Acoperirea poate diferi de cea din analiza plăților. Livrarea nu este confirmată prin Stripe.</p>
      </details></article>`;
  }
  function distributionPanel(r){
    const n=r.clients.length,f=counts(r.clients);
    const risk=r.clients.filter(c=>recency(c.age)==='risk').length;
    const inactive=r.clients.filter(c=>recency(c.age)==='inactive').length;
    return `<article class="card panel ci-groups">
      <h2>Segmente de clienți</h2><p class="ci-caption">${fmt(n)} clienți · tot istoricul până la ${dateLabel(r.b,true)}</p>
      <div class="ci-bands">${segments.map(([key,label,range],i)=>`
        <button data-ci-group="${key}" aria-controls="ci-list" title="Vezi lista · ${label}" ${f[i]?'':'disabled'}>
          ${ggMark(marks[key])}<b>${label}</b><small>${range}</small>
          <span class="ci-share"><strong>${fmt(f[i])}</strong><small>${percent(ratio(f[i],n))}</small></span>
        </button>`).join('')}</div>
      <div class="ci-alerts">
        <button data-ci-age="risk" aria-controls="ci-list" ${risk?'':'disabled'}>
          ${ggMark(marks.risk)}<b>În risc</b><strong>${fmt(risk)}</strong><small>14–29 zile fără comenzi</small></button>
        <button data-ci-age="inactive" aria-controls="ci-list" ${inactive?'':'disabled'}>
          ${ggMark(marks.inactive)}<b>Inactivi</b><strong>${fmt(inactive)}</strong><small>30+ zile fără comenzi</small></button>
      </div>
      <p class="note">Inactivitatea se măsoară la finalul perioadei. Un client fidel poate fi și în risc.</p>
      ${coverageNote(r.historyCoverage)}
    </article>`;
  }
  function weekly(r){
    const peak=Math.max(1,...r.weeks.map(w=>w.active));
    const partial=w=>w.partial||w.to===partialDay;
    return `<article class="card panel ci-weekly"><h2>Fidelizare pe săptămâni</h2>
      <p class="ci-caption">Clienți cu o comandă anterioară săptămânii respective</p>
      <div class="ci-w-head"><span>Săptămâna</span><span>Reveniți / activi</span><span>Pondere</span></div>
      <div class="ci-scroll" tabindex="0" aria-label="Săptămâni, de la cea mai recentă">${r.weeks.slice().reverse().map(w=>`
        <div class="ci-week"><span>${interval(w.from,w.to)}${partial(w)?' *':''}</span>
        <div aria-hidden="true"><i style="width:${100*w.active/peak}%"><b style="width:${w.active?100*w.returning/w.active:0}%"></b></i></div>
        <strong>${w.returning} / ${w.active}</strong><span>${percent(ratio(w.returning,w.active))}</span></div>`).join('')}</div>
      <div class="ci-legend"><span><i></i>Reveniți</span><span><i></i>Prima comandă în săptămână</span></div>
      <p class="note">Numărăm fiecare client o singură dată pe săptămână, de luni până duminică.${r.weeks.some(partial)?' * Săptămână parțială.':''}</p>
    </article>`;
  }
  function directory(r){
    return `<article class="card panel ci-directory" id="ci-directory">
      <div class="panel-top"><h2>Clienți și preferințe</h2>
        <select id="ci-period" aria-label="Perioada pentru lista de clienți"><option value="period">Activi în interval</option><option value="history">Istoric până la ${dateLabel(r.b,true)}</option></select></div>
      <div class="ci-filters">
        <input type="search" id="ci-search" aria-label="Caută client sau restaurant preferat" autocomplete="off" spellcheck="false" placeholder="Client sau restaurant preferat">
        <select id="ci-segment" aria-label="Segment de clienți"><option value="all">Toate segmentele</option>${segments.map(([k,label,range])=>`<option value="${k}">${label} · ${range}</option>`).join('')}</select>
        <select id="ci-recency" aria-label="Zile de la ultima comandă"><option value="all">Orice activitate</option><option value="recent">Ultimele 14 zile</option><option value="risk">În risc · 14–29 zile</option><option value="inactive">Inactivi · 30+ zile</option></select>
        <select id="ci-sort" aria-label="Ordonează clienții"><option value="orders">Cele mai multe comenzi</option><option value="paid">Valoare plătită</option><option value="net">Câștig GreenGO</option><option value="age">Cea mai recentă comandă</option><option value="gap">Cea mai lungă pauză</option></select>
      </div>
      <div class="ci-tools"><strong id="ci-count" role="status"></strong>
        <label><input id="ci-multi" type="checkbox"> La 2+ restaurante</label><button id="ci-reset" class="link">Resetează</button></div>
      <div class="ci-cols" aria-hidden="true"><span>Client · segment</span><span>Comenzi</span><span>După rambursări</span><span>Câștig GreenGO</span><span>Ultima comandă</span><span>Restaurant preferat</span></div>
      <div id="ci-list"></div>
      <div class="ci-pages" id="ci-pages" hidden><button class="btn" aria-label="Pagina anterioară" id="ci-prev">${icon('left')}</button>
        <span></span><button class="btn" aria-label="Pagina următoare" id="ci-next">${icon('right')}</button></div>
      <p class="note" id="ci-scope"></p>
      <p class="note">Alege un client pentru detalii. „≈” indică o estimare înainte de cheltuielile operaționale. „—” indică date insuficiente.</p>
    </article>
    <dialog id="ci-dialog" aria-labelledby="ci-title"><div class="modal-head"><h2 id="ci-title"></h2>
      <button class="close" aria-label="Închide">${icon('x')}</button></div><div id="ci-profile"></div></dialog>`;
  }
  const net=t=>t.net==null?'—':(t.estimated?'≈ ':'')+cash(t.net);
  const favorite=t=>t.favorites.length?esc(t.favorites[0])+(t.favorites.length>1?' +'+(t.favorites.length-1):''):'—';
  function draw(s){
    const scope=$('#ci-period').value,q=fold($('#ci-search').value),group=$('#ci-segment').value;
    const age=$('#ci-recency').value,multi=$('#ci-multi').checked,sort=$('#ci-sort').value;
    const data=s.report,all=scope==='history';
    const rows=data.clients.map((c,index)=>({c,t:c[scope],index})).filter(({c,t})=>
      t.orders&&(group==='all'||group===segment(c.history.orders)[0])&&
      (age==='all'||recency(c.age)===age)&&(!multi||t.restaurants>=2)&&
      (!q||fold([c.name,...t.favorites].join(' ')).includes(q)));
    rows.sort((a,b)=>{
      if(sort==='age'||sort==='gap')return (a.c.age-b.c.age)*(sort==='age'?1:-1);
      return (a.t[sort]==null)-(b.t[sort]==null)||b.t[sort]-a.t[sort]||b.t.paid-a.t.paid;
    });
    const pages=Math.ceil(rows.length/limit);
    s.page=Math.max(0,Math.min(s.page,pages-1));
    $('#ci-count').textContent=fmt(rows.length)+(rows.length===1?' client':' clienți')+' · '+(all?'tot istoricul':interval(data.a,data.b));
    $('#ci-list').innerHTML=rows.slice(s.page*limit,(s.page+1)*limit).map(({c,t,index})=>{
      return `<button data-ci-client="${index}" aria-haspopup="dialog">
        <span><b>${esc(c.name)}</b><small class="ci-badges">${badges(c)}</small></span>
        <span><small>Comenzi</small>${fmt(t.orders)}</span><span><small>După rambursări</small>${cash(t.paid)}</span>
        <span><small>Câștig GreenGO</small>${net(t)}</span><span><small>Ultima comandă</small>${date(t.last)}</span>
        <span><small>Preferat</small>${favorite(t)}</span>${icon('right',16)}</button>`;
    }).join('')||noData('Niciun client pentru filtrele alese.');
    $('#ci-pages').hidden=pages<=1;
    $('#ci-prev').disabled=!s.page;
    $('#ci-next').disabled=s.page+1>=pages;
    $('#ci-pages span').textContent=`Pagina ${s.page+1} din ${pages}`;
    $('#ci-scope').textContent=(all?'Comenzile și valorile includ tot istoricul până la '+dateLabel(data.b,true)+'.':'Comenzile și valorile acoperă perioada selectată.')+
      ' Segmentul ține cont de toate comenzile până la '+dateLabel(data.b,true)+'.';
  }
  function detail(c){
    const h=c.history;
    const row=(label,show)=>`<div><span>${label}</span><b>${show(c.period)}</b><b>${show(h)}</b></div>`;
    $('#ci-title').textContent=c.name;
    $('#ci-profile').innerHTML=`<div class="ci-profile-intro"><b class="ci-badges">${badges(c,true)}</b>
      <span>${c.age?days(c.age)+' de la ultima comandă':'Ultima comandă pe '+dateLabel(now.b,true)}</span></div>
      <p class="ci-caption">Istoric până la ${dateLabel(now.b,true)} · interval selectat ${interval(now.a,now.b,true)}</p>
      <div class="ci-facts"><div><span>Indicator</span><b>Interval</b><b>Istoric</b></div>
      ${row('Comenzi',t=>fmt(t.orders))}
      ${row('Prima comandă',t=>date(t.first))}
      ${row('Ultima comandă',t=>date(t.last))}
      ${row('Interval mediu între comenzi',t=>gap(t.averageDays))}
      ${row('Restaurante',t=>fmt(t.restaurants))}
      ${row('Preferate',t=>esc(t.favorites.join(' · '))||'—')}
      ${row('Total brut',t=>cash(t.gross))}
      ${row('Rambursări',t=>cash(t.gross-t.paid))}
      ${row('După rambursări',t=>cash(t.paid))}
      ${row('Câștig GreenGO',net)}</div>
      <p class="note">Preferințele se bazează pe numărul de comenzi. Sumele includ toate plățile asociate clientului, inclusiv taxele plăților rambursate. Câștigul este calculat înainte de cheltuielile operaționale. „≈” indică o estimare.</p>
      ${h.missingNet?`<p class="ci-warning">Date de decontare incomplete pentru ${fmt(h.missingNet)} ${h.missingNet===1?'plată':'plăți'} din istoric. Afișăm câștigul doar când sunt disponibile toate sumele din coloana respectivă.</p>`:''}`;
    const modal=$('#ci-dialog');
    modal.showModal();
    modal.scrollTop=0;
  }
  function controls(s){
    const area=$('#ci-directory');
    const reset=()=>{
      for(const select of area.querySelectorAll('select'))select.selectedIndex=0;
      $('#ci-multi').checked=false;
      $('#ci-search').value='';
    };
    const update=()=>{s.page=0;draw(s)};
    $('#ci-search').oninput=update;
    area.onchange=e=>{
      if(e.target.id==='ci-search')return;
      if(e.target.id==='ci-recency'&&['risk','inactive'].includes(e.target.value))$('#ci-period').value='history';
      if(e.target.id==='ci-period'&&e.target.value==='period')$('#ci-recency').value='all';
      update();
    };
    $('#ci-reset').onclick=()=>{reset();update()};
    $('#ci-prev').onclick=()=>{s.page--;draw(s)};
    $('#ci-next').onclick=()=>{s.page++;draw(s)};
    $('#ci-list').onclick=e=>{
      const btn=e.target.closest('[data-ci-client]');
      if(btn)detail(s.report.clients[Number(btn.dataset.ciClient)]);
    };
    $('#ci-dialog').onclose=()=>{
      if(session===s){$('#ci-title').textContent='';$('#ci-profile').replaceChildren()}
    };
    s.root.querySelector('.ci-groups').onclick=e=>{
      const btn=e.target.closest('button');
      if(!btn)return;
      reset();$('#ci-period').value='history';
      if(btn.dataset.ciGroup)$('#ci-segment').value=btn.dataset.ciGroup;
      if(btn.dataset.ciAge)$('#ci-recency').value=btn.dataset.ciAge;
      update();area.scrollIntoView({block:'start'});$('#ci-search').focus({preventScroll:true});
    };
    draw(s);
  }
  function leave(){
    if(!session)return;
    session.abort.abort();
    clearTimeout(session.retry);
    session=null;
    $('#ci-dialog')?.close();
    $('#customer-insights')?.replaceChildren();
  }
  function accessLost(){
    leave();
    const root=$('#customer-insights');
    if(root)root.innerHTML='<div class="card panel ci-wait" role="status">Sesiunea a expirat. <a class="btn" id="ci-relogin" href="/#customers">Autentifică-te din nou</a></div>';
    $('#ci-relogin')?.addEventListener('click',e=>{e.preventDefault();location.reload()});
  }
  window.addEventListener('green-sync',e=>{
    if(e.detail?.failure==='ACCESS'&&session)accessLost();
  });
  async function mount(a,b){
    leave();
    if(window.greenSyncStatus?.failure==='ACCESS')return accessLost();
    const root=$('#customer-insights');
    const s=session={root,abort:new AbortController(),page:0};
    root.innerHTML='<div class="card panel ci-wait" role="status">Se verifică istoricul comenzilor…</div>';
    const timer=setTimeout(()=>s.abort.abort(),30000);
    try{
      const res=await fetch('/api/customers?'+new URLSearchParams({from:a,to:b}),{
        headers:{'X-Green-Go':'1','Accept':'application/json'},cache:'no-store',
        credentials:'same-origin',mode:'same-origin',redirect:'manual',signal:s.abort.signal
      });
      if(session!==s)return;
      if(res.type==='opaqueredirect'||[401,403].includes(res.status))return accessLost();
      if(!res.ok)throw Error('UNAVAILABLE');
      const {report:r,syncedAt,pending}=await res.json();
      if(session!==s)return;
      if(syncedAt!==SNAPSHOT.syncedAt||r?.a!==a||r?.b!==b||!Array.isArray(r.clients))throw Error('CHANGED');
      if(pending){
        root.innerHTML='<div class="card panel ci-wait" role="status">Verificăm comenzile mai vechi în Stripe. Indicatorii vor apărea automat după verificare.</div>';
        s.retry=setTimeout(()=>{if(session===s)mount(a,b)},60000);
        return;
      }
      s.report=r;
      root.innerHTML=metrics(r)+'<div class="ci-split">'+distributionPanel(r)+weekly(r)+'</div>'+directory(r);
      controls(s);
    }catch(error){
      if(session!==s)return;
      s.report=null;
      root.innerHTML=`<div class="card panel ci-wait" role="status"><span>${error.message==='CHANGED'?'Raportul s-a actualizat. Reîncarcă pagina pentru a vedea noile date.':'Istoricul comenzilor este momentan indisponibil. Indicatorii de plată rămân disponibili.'}</span>
        <button id="ci-retry" class="btn">${icon('refresh',16)} ${error.message==='CHANGED'?'Reîncarcă pagina':'Reîncearcă'}</button></div>`;
      $('#ci-retry').onclick=()=>error.message==='CHANGED'?reopen():mount(a,b);
    }finally{clearTimeout(timer)}
  }
  function extendSummary(fields,values,rate){
    const r=session?.report;
    fields.push('Analiză comenzi','Comenzi distincte după rambursări','Clienți cu comenzi','Clienți cu 2+ comenzi',
      'Recurență la comenzi (%)','Clienți la 2+ restaurante','Plăți incluse','Rambursate integral','Fără client','Fără referință sau restaurant','Referință ambiguă',
      ...segments.map(([,label])=>label+' (istoric până la finalul intervalului)'),'În risc (14–29 zile)','Inactivi (30+ zile)');
    if(!r){values.push('Indisponibil');while(values.length<fields.length)values.push('');return}
    const c=r.coverage;
    values.push((c.unidentified+c.missingOrder+c.ambiguous)?'Parțial':'Disponibil',r.orders,r.active,r.repeat,rate(ratio(r.repeat,r.active)),r.multi,
      c.eligible,c.refunded,c.unidentified,c.missingOrder,c.ambiguous,...counts(r.clients),
      r.clients.filter(c=>recency(c.age)==='risk').length,r.clients.filter(c=>recency(c.age)==='inactive').length);
  }
  return {mount,leave,extendSummary};
})();
