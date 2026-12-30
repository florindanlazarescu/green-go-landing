// Only the hosted dashboard loads this module. Keep the feed, search terms and
// audio opt-in scoped to a visit to this tab, outside the aggregate report.
const ordersView=(()=>{
  const limit=20;
  const text=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const fold=v=>v.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().trim();
  const today=()=>roCalendar.format(new Date());
  const time=r=>roTime.format(r.created*1000);
  const count=n=>n===1?'1 plată':fmt(n)+' plăți';
  let session;

  function shortName(row){
    if(!row.client||row.client.includes('@'))return 'Client neidentificat';
    const parts=row.client.trim().split(/\s+/);
    return parts.length>1?parts[0]+' '+Array.from(parts.at(-1))[0].toUpperCase()+'.':parts[0];
  }
  function paymentStatus(r){
    if(r.disputed)return ['flag','Contestată'];
    if(!r.refund)return ['check','Plătită'];
    return r.refund===r.amount?['refund','Rambursată']:['part','Rambursată parțial'];
  }
  function badge(r){
    const [mark,label]=paymentStatus(r);
    return `<span class="live-status">${ggMark(mark)}${label}</span>`;
  }
  function detail(s,id){
    const dialog=$('#live-detail'),row=s.rows.find(r=>r.id===id);
    if(!row){dialog.close();return}
    s.selected=id;
    const history=row.customerKey?s.rows.filter(r=>r.customerKey===row.customerKey):[];
    const gross=history.reduce((sum,r)=>sum+r.amount,0);
    const refunds=history.reduce((sum,r)=>sum+r.refund,0);
    const field=(k,v)=>`<div><dt>${k}</dt><dd>${text(v||'Indisponibil')}</dd></div>`;
    const top=dialog.scrollTop,scroll=$('.live-history')?.scrollTop||0;
    $('#live-info').innerHTML=`
      <div class="live-total"><strong>${cash(row.amount)}</strong>${badge(row)}</div>
      <dl class="live-facts">
        ${field('Client',row.client)}${field('E-mail',row.email)}
        ${field('Restaurant',row.restaurant)}${field('Număr comandă',row.order)}
        ${field('Ora plății în Stripe',dateLabel(row.day,true)+' · '+time(row))}
        ${field('Câștig GreenGO estimat',row.net==null?'Indisponibil':cash(row.net))}
        ${row.refund?field('Rambursat',cash(row.refund))+field('După rambursare',cash(row.amount-row.refund)):''}
      </dl>
      <p class="live-note">${row.net==null?'Nu avem suficiente date pentru a estima câștigul acestei plăți.':'Estimarea scade taxa Stripe din comisionul GreenGO. Decontarea poate include ajustări.'}</p>
      <h3>Istoricul clientului</h3>
      ${history.length?`<p class="live-note">Toate restaurantele și perioadele disponibile · ${count(history.length)}</p>
        <div class="live-totals"><span>Total plătit<b>${cash(gross)}</b></span>
          <span>După rambursări<b>${cash(gross-refunds)}</b></span></div>
        <ul class="live-history" tabindex="0" aria-label="Plățile clientului">${history.map(r=>`<li>
          <span>${text(r.restaurant)}<small>${dateLabel(r.day,true)} · ${time(r)}</small></span>
          <span>${cash(r.amount)}${badge(r)}</span></li>`).join('')}</ul>`:
        '<p class="live-note">Stripe nu a furnizat un e-mail sau un identificator de client pentru asocierea plăților.</p>'}`;
    if(!dialog.open)dialog.showModal();
    else {dialog.scrollTop=top;if($('.live-history'))$('.live-history').scrollTop=scroll}
  }
  function rowHtml(r,s){
    return `<tr data-payment="${text(r.id)}" class="${s.fresh.has(r.id)?'live-new':''}">
      <td>${time(r)}${s.day===r.day?'':'<small>'+dateLabel(r.day,r.day.slice(0,4)!==s.day.slice(0,4))+'</small>'}</td>
      <td><button aria-haspopup="dialog">${text(shortName(r))}</button></td>
      <td>${text(r.restaurant)}</td>
      <td>${cash(r.amount)}</td>
      <td>${badge(r)}${icon('right',16)}</td></tr>`;
  }
  function draw(s){
    const period=$('#live-period').value,custom=period==='custom';
    const shop=$('#live-restaurant').value,q=fold($('#live-search').value);
    $('#live-dates').hidden=!custom;
    $('#live-reset').hidden=!shop&&!q&&period==='today';
    s.day=today();
    const from=custom?$('#live-from').value:period==='all'?'':move(s.day,1-(Number(period)||1));
    const to=custom?$('#live-to').value:s.day;
    const invalid=custom&&(!from||!to||from>to);
    const filtered=invalid?[]:s.rows.filter(r=>r.day>=from&&r.day<=to&&(!shop||shop===r.restaurantKey)&&
      (!q||fold([r.client,r.email,r.order].join(' ')).includes(q)));
    const n=filtered.length,pages=Math.ceil(n/limit);
    // Keep the entire matching set for export, before slicing the visible page.
    s.report={rows:filtered,period:{a:from||firstDay,b:to}};
    $('#export').disabled=!n||s.retry;
    s.page=Math.min(Math.max(0,pages-1),Math.max(0,s.page));
    const start=s.page*limit;
    const focus=document.activeElement?.closest('[data-payment]')?.dataset.payment;
    $('#live-list').innerHTML=filtered.slice(start,start+limit).map(r=>rowHtml(r,s)).join('');
    if(focus)$$('#live-list [data-payment]').find(el=>el.dataset.payment===focus)?.querySelector('button').focus({preventScroll:true});
    $('#live-table').hidden=!n;
    $('#live-empty').hidden=!!n;
    const emptyToday=!q&&!shop&&period==='today';
    $('#live-empty').innerHTML=invalid?'Alege un interval valid.':emptyToday?
      'Nu sunt încă plăți confirmate azi. <button id="live-all">Vezi tot istoricul</button>':
      'Nu există plăți pentru filtrele alese.';
    $('#live-count').textContent=invalid?'':count(n)+' · '+cash(filtered.reduce((sum,r)=>sum+r.amount,0))+' brut';
    $('#live-nav').hidden=pages<=1;
    $('#live-page').textContent=`${s.page+1} / ${pages}`;
    $('#live-prev').disabled=!start;
    $('#live-next').disabled=start+limit>=n;
    return filtered;
  }
  function csv(){
    const s=session;
    if(!s?.rows||s.retry||s.work)return;
    if(s.day!==today())draw(s);
    const {rows,period}=s.report;
    if(!rows.length)return;
    const money=v=>v==null?'':(v/100).toFixed(2).replace('.',',');
    const data=[['Data','Ora (România)','Client','Restaurant','Număr comandă','Sumă (RON)',
      'Rambursat (RON)','După rambursări (RON)','Câștig GreenGO estimat (RON)','Status']];
    for(const r of rows){
      data.push([r.day,time(r),csvText(shortName(r)),csvText(r.restaurant),csvText(r.order),
        money(r.amount),money(r.refund),money(r.amount-r.refund),money(r.net),paymentStatus(r)[1]]);
    }
    saveCSV(data,'comenzi-live','Export CSV · '+count(rows.length),period,new Date(s.refreshed));
  }
  function audioLabel(on){
    const button=$('#live-audio');
    button.setAttribute('aria-pressed',String(on));
    $('#live-sound-test').hidden=!on;
    button.innerHTML=`<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M3 9h4l5-5v16l-5-5H3z"/>${on?'<path d="M16 8a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14"/>':'<path d="m16 9 6 6m0-6-6 6"/>'}</svg>
      Sunet ${on?'pornit':'oprit'}`;
  }
  const listening=()=>!!session?.audio;
  const listeningChanged=()=>window.dispatchEvent(new Event('green-listening'));
  function stopSound(s){
    const sound=s.audio;
    if(!sound)return;
    s.audio=null;
    sound.channel?.close();
    for(const release of sound.locks)release();
    sound.ctx.close().catch(()=>{});
    listeningChanged();
  }
  function soundUnavailable(s){
    stopSound(s);
    if(session!==s)return;
    audioLabel(false);
    notify('Nu am putut porni soneria. Apasă din nou pe „Sunet oprit”.');
  }
  async function toggleSound(s){
    const button=$('#live-audio');
    if(s.audio){
      stopSound(s);
      audioLabel(false);
      return;
    }
    button.disabled=true;
    button.setAttribute('aria-busy','true');
    try{
      // Unlock playback inside the user gesture, before awaiting the private asset.
      const sound=s.audio={ctx:new AudioContext(),next:0,locks:new Set(),heard:new Set()};
      // Other tabs may discover this payment much later. Exchange only the
      // existing opaque payment hashes in memory, never customer data.
      try{
        sound.channel=new BroadcastChannel('greengo-payment-alert');
        sound.channel.onmessage=({data})=>{
          if(!Array.isArray(data))return;
          for(const id of data)if(typeof id==='string')sound.heard.add(id);
          while(sound.heard.size>256)sound.heard.delete(sound.heard.values().next().value);
        };
      }catch{/* A restricted browser can still play the alert in this tab. */}
      listeningChanged();
      // When the page opens on deliveries no Stripe rows have been requested.
      // Catch up silently on opt-in, before considering additions to the feed.
      const baseline=s.work&&(s.deferred||!s.rows);
      sound.initializing=!!baseline;
      const ready=sound.ctx.resume();
      const catchUp=baseline?sync(s.deferred||window.greenSyncStatus||{}).then(()=>{
        sound.initializing=false;
        if(!s.rows||s.retry)throw Error('ALERT_BASELINE');
      }):null;
      s.deferred=null;
      const [res]=await Promise.all([
        fetch('/assets/comanda-noua.wav',{mode:'same-origin',credentials:'same-origin',
          redirect:'error',signal:AbortSignal.any([s.abort.signal,AbortSignal.timeout(12000)])}),
        ready,catchUp
      ]);
      if(!res.ok)throw Error('ALERT_UNAVAILABLE');
      sound.buffer=await sound.ctx.decodeAudioData(await res.arrayBuffer());
      if(session!==s||s.audio!==sound)return;
      if(sound.ctx.state!=='running')throw Error('ALERT_SUSPENDED');
      audioLabel(true);
      if(sound.pending){chime(s,sound.pending);sound.pending=null}
    }catch{
      soundUnavailable(s);
    }finally{
      if(session===s){button.disabled=false;button.removeAttribute('aria-busy')}
    }
  }
  // An explicit preview uses the same recording without creating a payment.
  async function chime(s,batch=null){
    const sound=s.audio;
    if(!sound||sound.initializing)return;
    if(!sound.buffer){
      if(!batch)return;
      sound.pending={version:batch.version,ids:[...new Set([...(sound.pending?.ids||[]),...batch.ids])]};
      return;
    }
    try{
      const {ctx,buffer}=sound;
      if(ctx.state!=='running')await ctx.resume();
      const play=()=>{
        if(session!==s||s.audio!==sound||batch?.ids.every(id=>sound.heard.has(id)))return;
        const source=ctx.createBufferSource();
        source.buffer=buffer;
        source.connect(ctx.destination);
        // Preserve the spoken ending if two refreshes arrive close together.
        const at=Math.max(ctx.currentTime,sound.next);
        source.start(at);
        sound.next=at+buffer.duration;
        if(batch){
          for(const id of batch.ids)sound.heard.add(id);
          while(sound.heard.size>256)sound.heard.delete(sound.heard.values().next().value);
          sound.channel?.postMessage(batch.ids);
        }
        return new Promise(resolve=>{
          const release=()=>{sound.locks.delete(release);resolve()};
          sound.locks.add(release);
          source.onended=release;
        });
      };
      // Two tabs may finish the same refresh before either hears the other.
      // Hold the lock only during playback, never while waiting for an order.
      if(batch&&navigator.locks){
        await navigator.locks.request('greengo-alert:'+batch.version,{ifAvailable:true},lock=>lock&&play());
      }else await play();
    }catch{
      if(s.audio===sound)soundUnavailable(s);
    }
  }
  function apply(s,feed){
    const previous=s.rows&&new Set(s.rows.map(r=>r.id));
    s.rows=feed.rows;
    s.syncedAt=feed.syncedAt;
    s.refreshed=feed.refreshed||s.syncedAt;
    s.version=feed.restaurantVersion||null;
    const added=previous?s.rows.filter(r=>!previous.has(r.id)&&!r.refund&&!r.disputed):[];
    s.fresh=new Set(added.map(r=>r.id));
    clearTimeout(s.timer);
    if(added.length)s.timer=setTimeout(()=>{
      s.fresh.clear();
      if(session===s)$$('#live-list .live-new').forEach(el=>el.classList.remove('live-new'));
    },20000);
    const shops=new Map(s.rows.map(r=>[r.restaurantKey,r.restaurant])),select=$('#live-restaurant'),old=select.value;
    select.replaceChildren(new Option('Toate restaurantele',''));
    for(const [key,name] of [...shops].sort((a,b)=>a[1].localeCompare(b[1],'ro')))select.add(new Option(name,key));
    if(shops.has(old))select.value=old;
    $('#live-loading').hidden=true;
    $('#live-content').hidden=false;
    $('#live-problem').hidden=true;
    const matches=draw(s);
    if(s.selected)detail(s,s.selected);
    if(Date.parse(s.syncedAt)>Date.parse(SNAPSHOT.syncedAt||SNAPSHOT.refreshed))s.reopen=reopen;
    $('#synced').textContent='Actualizat '+localTimestamp.format(new Date(Math.max(Date.parse(s.syncedAt),Date.parse(s.refreshed))));
    $('#asof').textContent='Plăți până la '+roTime.format(new Date(s.refreshed))+' · ora României';
    reportStatus();
    if(added.length&&s.audio){
      // Hidden payment filters must not silence today's operations view.
      const eligible=s.work?added.filter(r=>r.day===s.day):matches.filter(r=>s.fresh.has(r.id));
      const ids=eligible.map(r=>r.id);
      if(ids.length)chime(s,{version:s.syncedAt,ids});
    }
  }
  function denied(){
    leave(false);
    $('#export').disabled=true;
    $('#view').innerHTML='<div class="card live-message" role="alert">Acces indisponibil. Reîncarcă pagina pentru autentificare.</div>';
  }
  async function sync(state={},refreshOtherTabs){
    const s=session;
    if(!s)return;
    if(refreshOtherTabs)s.reopen=refreshOtherTabs;
    if(state.failure==='ACCESS')return denied();
    if(s.work&&!s.audio){s.deferred=state;return}
    if(s.loading)return;
    if(s.rows&&(!state.syncedAt||Date.parse(state.syncedAt)<=Date.parse(s.syncedAt))&&
       (!state.syncedAt||(state.restaurantVersion||null)===s.version)&&!s.retry){
      if(today()!==s.day)draw(s);
      return;
    }
    s.loading=true;
    try{
      const res=await fetch('/api/orders',{headers:{'X-Green-Go':'1','Accept':'application/json'},
        mode:'same-origin',credentials:'same-origin',cache:'no-store',redirect:'manual',
        signal:AbortSignal.any([s.abort.signal,AbortSignal.timeout(30000)])});
      if(session!==s)return;
      if(res.type==='opaqueredirect'||[401,403].includes(res.status))return denied();
      if(!res.ok)throw Error();
      const feed=await res.json();
      if(session!==s)return;
      if(!Array.isArray(feed.rows)||!Number.isFinite(Date.parse(feed.syncedAt)))throw Error();
      s.retry=false;
      apply(s,feed);
    }catch{
      if(session!==s)return;
      s.retry=true;
      $('#export').disabled=true;
      $('#live-loading').hidden=true;
      $('#live-problem').hidden=false;
    }finally{s.loading=false}
  }
  function leave(refresh=true){
    const s=session;
    if(!s)return;
    session=null;
    s.abort.abort();
    s.work?.abort();
    clearTimeout(s.timer);
    stopSound(s);
    $('#live-detail')?.close();
    $('#live-sound')?.remove();
    $('#live-tabs')?.remove();
    $('.titlebar').classList.remove('live-title','working');
    $('#export').hidden=false;
    $('#synced').textContent=s.header;
    $('#asof').textContent=s.asof;
    $('#view').replaceChildren();
    if(refresh&&s.reopen)s.reopen();
  }
  function choose(s,work){
    if(session!==s||s.work!==undefined&&work===!!s.work)return;
    $('#live-active-tab').setAttribute('aria-pressed',String(work));
    $('#live-payments-tab').setAttribute('aria-pressed',String(!work));
    $('.titlebar').classList.toggle('working',work);
    $('#export').hidden=$('#live-payments').hidden=work;
    $('#live-audio').title=work
      ?'Sonerie și anunț în română pentru plățile noi de azi, inclusiv în fundal.'
      :'Sonerie și anunț în română pentru plățile noi care corespund filtrelor, inclusiv în fundal.';
    $('#live-operations').hidden=!work;
    if(work){
      s.work=new AbortController();
      watchDeliveries($('#live-operations'),s.work.signal,denied,text);
    }else{
      s.work?.abort();
      s.work=null;
      $('#subtitle').textContent='Curieri GreenGO și plăți Stripe  ·  Ora României';
      sync(s.deferred||{});
      s.deferred=null;
    }
    if(s.audio)listeningChanged();
  }
  function render(){
    $('#subtitle').classList.remove('partial');
    $('#subtitle').textContent=session?.work?$('#live-operations').dataset.label:'Curieri GreenGO și plăți Stripe  ·  Ora României';
    const button=$('#export');
    button.title='Exportă toate plățile filtrate, cu numele prescurtate și fără e-mailuri';
    button.lastChild.textContent=' Exportă CSV';
    if(session)return;
    button.disabled=true;
    const s=session={page:0,abort:new AbortController(),header:$('#synced').textContent,asof:$('#asof').textContent};
    $('.titlebar').classList.add('live-title');
    $('.actions').insertAdjacentHTML('beforebegin',`<div id="live-tabs" role="group" aria-label="Ce afișăm în Comenzi LIVE">
      <button id="live-active-tab" type="button" aria-controls="live-operations">În lucru</button>
      <button id="live-payments-tab" type="button" aria-controls="live-payments">Plăți Stripe</button>
    </div>`);
    $('#live-active-tab').onclick=()=>choose(s,true);
    $('#live-payments-tab').onclick=()=>choose(s,false);
    button.insertAdjacentHTML('beforebegin',`<div id="live-sound">
      <button id="live-audio" type="button" class="btn"></button>
      <button id="live-sound-test" type="button" class="btn" aria-label="Testează soneria și vocea" title="Testează soneria și vocea" hidden>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M6 4a1 1 0 0 1 1.5-.86l13 8a1 1 0 0 1 0 1.72l-13 8A1 1 0 0 1 6 20z"/></svg>
        <span>Test</span>
      </button>
    </div>`);
    audioLabel(false);
    $('#live-audio').onclick=()=>toggleSound(s);
    $('#live-sound-test').onclick=async({currentTarget:test})=>{
      test.disabled=true;
      try{await chime(s)}finally{test.disabled=false}
    };
    $('#view').innerHTML=`<section class="card" id="live-couriers" data-state="loading" aria-label="Disponibilitatea curierilor">
      ${ggMark('bike')}
      <div class="fleet-status" role="status"><h2>Curieri disponibili</h2><p>Se verifică disponibilitatea…</p></div>
      <span class="fleet-stamp"></span>
    </section>
    <section id="live-operations" class="card" aria-label="Comenzi în lucru" hidden></section>
    <section class="card live-card" id="live-payments" aria-label="Plăți confirmate">
      <div id="live-loading" class="live-message" role="status">Se încarcă plățile…</div>
      <div id="live-problem" class="live-message" role="alert" hidden>Nu am putut actualiza plățile. <button id="live-retry">Reîncearcă</button></div>
      <div id="live-content" hidden>
        <div class="live-filters">
          <label class="live-search"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/></svg>
            <input id="live-search" type="search" autocomplete="off" spellcheck="false" aria-label="Caută client, e-mail sau număr de comandă" placeholder="Client, e-mail sau număr de comandă"></label>
          <select id="live-restaurant" aria-label="Restaurant"></select>
          <select id="live-period" aria-label="Perioada">
            <option value="today">Azi</option><option value="7">Ultimele 7 zile</option><option value="30">Ultimele 30 de zile</option>
            <option value="all">Tot istoricul</option><option value="custom">Perioadă aleasă</option>
          </select>
          <div id="live-dates" hidden><label>De la<input type="date" id="live-from" value="${today()}"></label>
            <label>Până la<input type="date" id="live-to" value="${today()}"></label></div>
        </div>
        <div class="live-summary"><span id="live-count" role="status"></span><button id="live-reset" hidden>Resetează filtrele</button></div>
        <table id="live-table" aria-label="Plăți în ordinea celor mai recente">
          <thead><tr>${['Ora','Client','Restaurant','Suma','Status'].map(h=>`<th scope="col">${h}</th>`).join('')}</tr></thead>
          <tbody id="live-list"></tbody>
        </table>
        <div class="live-message" id="live-empty" hidden></div>
        <div id="live-nav" hidden><button id="live-prev" aria-label="Pagina anterioară">${icon('left')}</button>
          <span id="live-page"></span><button id="live-next" aria-label="Pagina următoare">${icon('right')}</button></div>
      </div>
    </section>
    <dialog id="live-detail" aria-labelledby="live-detail-title">
      <div class="modal-head"><h2 id="live-detail-title">Detalii plată</h2><button class="close" aria-label="Închide">${icon('x')}</button></div>
      <div id="live-info"></div>
    </dialog>`;
    $('#live-detail').onclose=()=>{s.selected=null;if(session===s)$('#live-info').replaceChildren()};
    $('#live-detail').onclick=e=>{
      if(e.target!==e.currentTarget)return;
      const rect=e.target.getBoundingClientRect();
      if(e.clientX<rect.left||e.clientX>rect.right||e.clientY<rect.top||e.clientY>rect.bottom)e.target.close();
    };
    $('.live-filters').oninput=()=>{s.page=0;draw(s)};
    $('.live-card').onclick=e=>{
      const row=e.target.closest('[data-payment]');
      if(row)return detail(s,row.dataset.payment);
      const id=e.target.closest('button')?.id;
      if(id==='live-retry')return sync();
      if(id==='live-reset'||id==='live-all'){
        $('#live-search').value=$('#live-restaurant').value='';
        $('#live-period').value=id==='live-all'?'all':'today';
        s.page=0;
      }else if(id==='live-next'||id==='live-prev')s.page+=id==='live-next'?1:-1;
      else return;
      draw(s);
    };
    watchCouriers($('#live-couriers'),s.abort.signal,denied);
    choose(s,document.body.dataset.deliveries==='true');
  }
  window.addEventListener('pagehide',()=>leave(false));
  return {render,leave,sync,csv,listening,mounted:()=>!!session,refreshed:()=>session?.refreshed};
})();
