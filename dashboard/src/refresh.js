// File pages have an opaque origin. The local service also requires this installation's random ID.
(() => {
  const button=$('#refresh'),label=button.innerHTML, status=$('#synced');
  let waiting=false;
  async function ask(action){
    const res=await fetch('http://127.0.0.1:47831/'+action,{
      method:'POST',headers:{'X-Green-Go':LOCAL_ID},cache:'no-store',credentials:'omit',
      redirect:'error',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(6000)
    });
    if(res.status===429)return {failure:'WAIT'};
    if(!res.ok)throw Error('LOCAL');
    return await res.json();
  }
  const help={
    WAIT:'Așteaptă câteva secunde, apoi încearcă din nou.',
    ACCESS:'Verifică autentificarea în Codex și reconectează Stripe dacă sesiunea a expirat.',
    CODEX_MISSING:'Deschide Codex și verifică dacă aplicația este instalată.',
    STALE:'Stripe încă nu are date complete pentru ziua de ieri. Încearcă mai târziu.',
    TIMEOUT:'Stripe nu a răspuns la timp. Încearcă din nou mai târziu.',
    LOCAL:'Deschide „Green Go.cmd” din folderul Stripe pentru a porni actualizarea locală.'
  };
  const savedKey='gg-refresh-state';
  function reopen(){
    try{
      const restaurantState=typeof getRestaurantState==='function'?getRestaurantState():null;
      const forecastState=typeof forecastView!=='undefined'?forecastView.snapshot():null;
      sessionStorage.setItem(savedKey,JSON.stringify({preset,a:now.a,b:now.b,metric,kind,compare,timeKey,dow,filter,sortKey,direction,restaurantState,forecastState,y:scrollY,at:Date.now()}));
    }catch{}
    location.reload();
  }
  function restore(){
    try{
      const data=JSON.parse(sessionStorage.getItem(savedKey));
      sessionStorage.removeItem(savedKey);
      if(!data||Date.now()-data.at>30000)return;
      if(Object.hasOwn(metrics,data.metric))metric=data.metric;
      if(['trend','bar'].includes(data.kind))kind=data.kind;
      if(typeof data.compare==='boolean')compare=data.compare;
      if(['n','gross'].includes(data.timeKey))timeKey=data.timeKey;
      if(Number.isInteger(data.dow)&&data.dow>=0&&data.dow<7)dow=data.dow;
      if(['all','active','refunds','failed'].includes(data.filter))filter=data.filter;
      if(Object.hasOwn(columns,data.sortKey))sortKey=data.sortKey;
      if(data.direction===1)direction=1;
      if(data.restaurantState&&typeof restoreRestaurantState==='function')restoreRestaurantState(data.restaurantState);
      if(data.forecastState&&typeof forecastView!=='undefined')forecastView.restore(data.forecastState);
      if(Object.hasOwn(presets,data.preset)&&presetRange(data.preset)){
        preset=data.preset;
        [now,prev]=periods(...presetRange(preset));
      }else if([data.a,data.b].every(x=>typeof x==='string'&&/^\d{4}-\d\d-\d\d$/.test(x))&&data.a>=firstDay&&data.a<=data.b&&data.b<=availableEnd()){
        preset='custom';[now,prev]=periods(data.a,data.b);
      }
      render();
      requestAnimationFrame(()=>scrollTo(0,Number(data.y)||0));
      notify('Datele au fost actualizate din Stripe.');
    }catch{}
  }
  function mark(enabled){
    button.disabled=enabled;button.classList.toggle('busy',enabled);
    button.setAttribute('aria-busy',String(enabled));
    button.innerHTML=enabled?icon('refresh')+'Se actualizează…':label;
    status.textContent=enabled?'Se citesc datele Stripe…':'Actualizat '+syncedTimestamp;
  }
  function failed(reason){
    const detail=help[reason]||'Verifică accesul la Stripe și încearcă din nou.';
    notify('Actualizare nereușită. '+detail+' Ultima versiune a fost păstrată.');
    clearTimeout(timeout);timeout=setTimeout(()=>$('#notice').classList.remove('visible'),11000);
  }
  async function refresh(){
    if(waiting)return;
    waiting=true;mark(true);
    try{
      let state=await ask('refresh');
      const deadline=Date.now()+16*60000;
      while(state.running){
        if(Date.now()>deadline){failed('TIMEOUT');return}
        await new Promise(resolve=>setTimeout(resolve,2400));
        state=await ask('status');
      }
      if(state.failure)failed(state.failure);
      else if(state.syncedAt&&state.syncedAt!==SNAPSHOT.syncedAt)reopen();
      else failed('INCOMPLETE');
    }catch{failed('LOCAL')}
    finally{mark(false);waiting=false}
  }
  button.addEventListener('click',refresh);
  restore();
  // Observe successful hourly updates without asking Stripe to run extra queries.
  async function checkForUpdate(){
    if(waiting||document.hidden||document.querySelector('dialog[open]'))return;
    try{
      const state=await ask('status');
      if(!waiting&&!state.running&&Date.parse(state.syncedAt)>Date.parse(SNAPSHOT.syncedAt||SNAPSHOT.refreshed))reopen();
    }catch{}
  }
  setInterval(checkForUpdate,90000);
  document.addEventListener('visibilitychange',checkForUpdate);
})();
