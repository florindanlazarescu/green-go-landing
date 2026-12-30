function watchStripe(reopen,ordersView){
  const button=document.querySelector('#refresh');
  const message=document.querySelector('#sync-message');
  const show=text=>{message.textContent=text;message.hidden=!text};
  const problems={
    WAIT:'O actualizare a fost solicitată recent. Încearcă mai târziu.',
    STALE:'Stripe încă nu a furnizat date suficient de recente.',
    INCOMPLETE:'Datele primite de la Stripe sunt incomplete sau nu se potrivesc cu istoricul.',
    TIMEOUT:'Actualizarea s-a oprit după depășirea timpului de așteptare.',
    ACCESS:'Sesiunea a expirat. Reîncarcă pagina pentru autentificare.',
    STRIPE_ACCESS:button?'Stripe a refuzat accesul la date. Verifică permisiunea de citire în Stripe.':
      'Actualizarea raportului este indisponibilă. Anunță administratorul dacă problema persistă.',
    FETCH:'Conexiunea a fost întreruptă. Verifică accesul la internet.',
    SERVER:'Starea actualizării este temporar indisponibilă.'
  };
  const logout=document.querySelector('.logout');
  const recheck=()=>{document.body.hidden=true;location.reload()};
  window.addEventListener('pageshow',e=>{if(e.persisted)recheck()});
  logout.addEventListener('click',()=>{document.body.hidden=true});
  const disabled=button?'Sincronizarea cu Stripe nu este configurată.':'Actualizarea raportului este indisponibilă.';
  const idle=!SYNC_ENABLED?disabled+(SNAPSHOT?' Sunt afișate ultimele date disponibile.':''):
    SNAPSHOT?'':'Nu există încă date.@@EMPTY_NOTE@@';
  show(idle);
  if(!SYNC_ENABLED&&button){button.disabled=true;button.title=disabled}
  const baseline=SNAPSHOT?Date.parse(SNAPSHOT.syncedAt||SNAPSHOT.refreshed):0;
  const watchingPayments=()=>!!ordersView?.listening();
  const followUpdates=()=>!document.hidden||watchingPayments();
  let running=false,queuedStart=false;
  async function request(start){
    const res=await fetch(start?'/api/refresh':'/api/status',{
      method:start?'POST':'GET',headers:{'X-Green-Go':'1','Accept':'application/json'},
      mode:'same-origin',credentials:'same-origin',cache:'no-store',redirect:'manual',signal:AbortSignal.timeout(30000)
    });
    if(res.type==='opaqueredirect'||[401,403].includes(res.status))return {failure:'ACCESS'};
    if(res.status===429)return {failure:'WAIT'};
    if(!res.ok)return {failure:'SERVER'};
    return res.json();
  }
  function publish(state){
    window.greenSyncStatus=state;
    scheduleChecks();
    window.dispatchEvent(new CustomEvent('green-sync',{detail:state}));
    return state;
  }
  async function ask(start){
    const state=await request(start);
    // The start endpoint returns only the outcome of the request. The next
    // status read replaces the entire state, including role-specific fields.
    if(start&&state.failure!=='ACCESS'){
      return publish({...window.greenSyncStatus,running:false,failure:null,...state});
    }
    return publish(state);
  }
  function failed(reason){
    const explanation=problems[reason]||'Actualizarea din Stripe nu a reușit.';
    show(explanation+(SNAPSHOT?' Ultimul raport valid rămâne disponibil.':' Nu există încă un raport valid.'));
  }
  async function refresh(start){
    if(start&&(!button||!SYNC_ENABLED))return;
    if(running){
      if(start&&!button.disabled)queuedStart=true;
      return;
    }
    const label=button?.innerHTML;
    running=true;
    let activeSync=false;
    const busy=()=>{
      queuedStart=false;
      activeSync=true;
      if(button){
        button.disabled=true;
        button.setAttribute('aria-busy','true');
        button.classList.add('busy');
        button.lastChild.textContent='Se actualizează…';
      }
      if(start||!SNAPSHOT)show('Se citesc datele din Stripe. Pagina se va actualiza automat.');
    };
    try{
      if(start)busy();
      let state=await ask(start);
      const deadline=Date.now()+16*60000;
      if(state.running&&!start)busy();
      while(state.running){
        if(Date.now()>deadline){
          publish({...state,running:false,failure:'TIMEOUT'});
          return failed('TIMEOUT');
        }
        await new Promise(resolve=>setTimeout(resolve,5000));
        state=await ask(false);
      }
      // Another sync may have succeeded since this tab was last visible, even
      // if the most recent attempt failed. The new page will show that warning.
      if(window.greenPC?.enabled())await window.greenPC.mirror(state);
      const restaurantChange=SNAPSHOT?.restaurants && state.restaurantVersion &&
        state.restaurantVersion!==SNAPSHOT.restaurants.asOf;
      const forecastChange=SNAPSHOT?.forecast && state.forecastVersion>SNAPSHOT.forecast.version;
      const changed=Date.parse(state.syncedAt)>baseline||restaurantChange||forecastChange;
      if(ordersView?.mounted()){
        if(followUpdates()||state.failure==='ACCESS')await ordersView.sync(state,changed?reopen:null);
        if(state.failure)return failed(state.failure);
        show(idle);
        return;
      }
      if(changed){
        if(!start&&(document.hidden||document.querySelector('dialog[open]')))return;
        queuedStart=false;return reopen();
      }
      if(state.failure)return failed(state.failure);
      show(start&&SNAPSHOT?'Datele disponibile sunt deja afișate.':idle);
    }catch{
      publish({running:false,failure:'FETCH'});
      failed('FETCH');
    }
    finally{
      if(activeSync&&button){
        button.disabled=!SYNC_ENABLED;
        button.setAttribute('aria-busy','false');
        button.classList.remove('busy');
        button.innerHTML=label;
      }
      running=false;
      if(queuedStart){queuedStart=false;refresh(true)}
    }
  }
  button?.addEventListener('click',()=>refresh(true));
  function checkForUpdate(){
    if(window.greenPC?.enabled()||watchingPayments()||(!document.hidden&&!document.querySelector('dialog[open]:not(#live-detail)')))refresh(false);
  }
  // Only poll the stored report status here. Each tab can enter or leave
  // webhook mode without a reload. Only an opted-in payment view keeps the
  // live cadence in the background. The browser may still throttle timers.
  let timer,delay;
  function scheduleChecks(){
    const ms=SYNC_ENABLED&&window.greenSyncStatus?.mode==='live'&&followUpdates()?15000:90000;
    if(ms===delay)return;
    if(delay)clearInterval(timer);
    delay=ms;
    timer=setInterval(checkForUpdate,ms);
  }
  scheduleChecks();
  document.addEventListener('visibilitychange',()=>{scheduleChecks();checkForUpdate()});
  window.addEventListener('green-listening',scheduleChecks);
  window.addEventListener('online',checkForUpdate);
  refresh(false);
}
