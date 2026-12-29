// This panel has its own lifecycle. A change to courier availability need not
// coincide with a payment, and payment filters never apply to the current fleet.
function watchCouriers(panel,signal,denied){
  const clock=new Intl.DateTimeFormat('ro-RO',{timeZone:'Europe/Bucharest',
    hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
  const status=panel.querySelector('.fleet-status');
  const stamp=panel.querySelector('.fleet-stamp');
  const maxAge=90000,poll=60000;
  let pending,timer,expiry,lastAt,deadline;

  function show(state,markup,at){
    clearTimeout(expiry);
    if(at!==undefined){
      const age=Date.now()-at,now=performance.now();
      if(!Number.isFinite(at)||age< -5000||age>=maxAge)throw Error();
      // Re-reading one snapshot never renews its deadline, even if the device
      // clock moves backwards. The deadline runs independently of the poll.
      const due=now+maxAge-Math.max(0,age);
      deadline=at===lastAt?Math.min(deadline,due):due;
      lastAt=at;
      if(deadline<=now)throw Error();
      expiry=setTimeout(()=>{
        if(signal.aborted||document.hidden)return;
        loading();
        if(!pending)check();
      },Math.ceil(deadline-now));
    }
    panel.dataset.state=state;
    if(status.innerHTML!==markup)status.innerHTML=markup;
    stamp.textContent=at?'Verificat la '+clock.format(at)+' · Actualizare la 1 min':'';
  }
  function loading(){
    show('loading','<h2>Curieri disponibili</h2><p>Se verifică disponibilitatea…</p>');
  }
  function paint(feed){
    if(typeof feed?.asOf!=='string')throw Error();
    const at=Date.parse(feed.asOf);
    const available=n=>`<strong data-available-count class="${n?'':'fleet-none'}">${fmt(n)}</strong>`;
    if(Number.isSafeInteger(feed.available)&&feed.available>=0){
      const subtitle=feed.rosterUnavailable?'Lista nominală este temporar indisponibilă.':
        'Disponibilitate declarată în aplicația GreenGO';
      show('count',`<div class="fleet-top"><h2>Curieri disponibili</h2>${available(feed.available)}</div>
        <p>${subtitle}</p>`,at);
      return;
    }
    if(!Array.isArray(feed.couriers))throw Error();
    const names=document.createElement('ul');
    let ready=0;
    for(const c of feed.couriers){
      if(typeof c?.available!=='boolean'||typeof c.name!=='string')throw Error();
      if(c.available)ready++;
      const item=document.createElement('li'),label=document.createElement('span');
      item.className=c.available?'fleet-ready':'fleet-paused';
      label.textContent=c.available?'Disponibil':'Indisponibil';
      item.append(c.name,label);
      names.append(item);
    }
    show(names.childElementCount?'ready':'empty',
      `<div class="fleet-top"><h2>Curieri disponibili</h2>${available(ready)}</div>
        <p>Disponibilitate declarată în aplicația GreenGO</p>${names.childElementCount?names.outerHTML:''}`,at);
  }
  function stopPoll(){
    clearTimeout(timer);
    pending?.abort();
    pending=null;
  }
  async function check(){
    stopPoll();
    if(signal.aborted||document.hidden)return;
    const request=pending=new AbortController();
    const started=performance.now();
    let age=null;
    try{
      const res=await fetch('/api/couriers',{headers:{'X-Green-Go':'1',Accept:'application/json'},
        mode:'same-origin',credentials:'same-origin',cache:'no-store',redirect:'manual',
        signal:AbortSignal.any([request.signal,AbortSignal.timeout(12000)])});
      if(pending!==request)return;
      if(res.type==='opaqueredirect'||[401,403].includes(res.status))return denied();
      if(!res.ok)throw Error();
      const data=await res.json();
      if(pending===request){
        paint(data);
        // Poll when the shown snapshot turns one minute old, so every viewer
        // lines up with the Worker's shared cache instead of adding backend reads.
        age=Math.max(0,Date.now()-lastAt);
      }
    }catch{
      if(pending===request)show('error','<h2>Curieri disponibili</h2><p>Nu am putut verifica disponibilitatea. Reîncercăm automat.</p>');
    }finally{
      if(pending===request){
        pending=null;
        timer=setTimeout(check,Math.max(5000,age===null?poll-(performance.now()-started):poll-age));
      }
    }
  }
  signal.addEventListener('abort',()=>{
    stopPoll();
    clearTimeout(expiry);
  },{once:true});
  document.addEventListener('visibilitychange',()=>{
    if(document.hidden){
      stopPoll();
      loading();
    }else check();
  },{signal});
  check();
}
