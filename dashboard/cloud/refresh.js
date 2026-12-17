function watchStripe(reopen){
  const button=document.querySelector('#refresh');
  const message=document.querySelector('#sync-message');
  const show=text=>{message.textContent=text;message.hidden=!text};
  const problems={
    WAIT:'O actualizare a fost solicitată recent. Încearcă mai târziu.',
    STALE:'Stripe încă nu a furnizat date suficient de recente.',
    INCOMPLETE:'Datele primite de la Stripe sunt incomplete sau nu se potrivesc cu istoricul.',
    TIMEOUT:'Actualizarea s-a oprit după depășirea timpului de așteptare.',
    ACCESS:'Sesiunea a expirat. Reîncarcă pagina pentru autentificare.',
    STRIPE_ACCESS:button?'Stripe a refuzat accesul la raport. Verifică permisiunea de citire a interogărilor.':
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
      show('Se citesc datele din Stripe. Pagina se va actualiza automat.');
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
      if(Date.parse(state.syncedAt)>baseline){
        if(!start&&window.greenPC?.enabled()&&(document.hidden||document.querySelector('dialog[open]')))return;
        queuedStart=false;return reopen();
      }
      if(state.failure)return failed(state.failure);
      show(activeSync&&SNAPSHOT?'Datele disponibile sunt deja afișate.':idle);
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
    if(window.greenPC?.enabled()||(!document.hidden&&!document.querySelector('dialog[open]')))refresh(false);
  }
  setInterval(checkForUpdate,90000);
  document.addEventListener('visibilitychange',checkForUpdate);
  refresh(false);
}
