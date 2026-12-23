// One order per GreenGO orderId. Stripe payments have a separate lifecycle.
function watchDeliveries(panel,signal,denied,escape){
  const stages=[
    ['all','În lucru','clipboard'],['preparing','În pregătire','chef'],
    ['ready','Gata de ridicare','bag'],['picked','În livrare','bike']
  ];
  const byStatus={IN_PROGRESS:'preparing',ACCEPTED:'preparing',READY_TO_PICK:'ready',PICKED_UP:'picked'};
  const labels=Object.fromEntries(stages.map(([id,label])=>[id,label]));
  let filter='all',expanded=null,timer,request,rows=null,asOf,interval=120;
  const subtitle=$('#subtitle');
  panel.innerHTML=`<div class="work-stages" role="group" aria-label="Etapa comenzii">
    ${stages.map(([id,label,glyph])=>`<button type="button" data-stage="${id}" aria-pressed="${id===filter}" disabled>
      ${icon('gg-'+glyph,19)}<span>${label}</span><b>—</b></button>`).join('')}
    </div>
    <div id="work-message" role="status"></div>
    <div id="live-delay" hidden></div>
    <div id="work-items"></div>
    <div class="work-foot" hidden></div>`;
  const buttons=[...panel.querySelectorAll('[data-stage]')];
  const message=panel.querySelector('#work-message'),alerts=panel.querySelector('#live-delay');
  const items=panel.querySelector('#work-items'),footer=panel.querySelector('.work-foot');
  const messages={
    loading:['Se verifică comenzile în lucru…',''],
    unconfigured:['Conectarea la GreenGO este în așteptare','Lista va apărea după activarea accesului de citire la livrări. Plățile confirmate sunt disponibile în „Plăți Stripe”.'],
    error:['Comenzile nu au putut fi verificate','Vom reîncerca automat. Plățile Stripe rămân disponibile.']
  };
  function unavailable(state){
    rows=null;
    expanded=null;
    panel.dataset.state=state;
    subtitle.textContent=panel.dataset.label='Comenzi GreenGO · Ora României';
    for(const b of buttons){
      b.disabled=true;
      b.querySelector('b').removeAttribute('data-stage-count');
      b.querySelector('b').textContent='—';
    }
    items.replaceChildren();
    alerts.replaceChildren();
    alerts.hidden=footer.hidden=true;
    footer.replaceChildren();
    const [title,note]=messages[state];
    message.innerHTML=`<strong>${title}</strong>${note?'<p>'+note+'</p>':''}${state==='error'?'<button type="button" id="work-retry">Reîncearcă</button>':''}`;
  }
  function time(t){
    if(!Number.isFinite(t))return '—';
    const day=roCalendar.format(t);
    return (day===roCalendar.format(asOf)?'':dateLabel(day,false)+' · ')+roTime.format(t);
  }
  function row(r){
    const open=expanded===r.orderId;
    const age=Number.isFinite(r.created)&&asOf>=r.created?Math.floor((asOf-r.created)/60000):null;
    const courier=r.courier?escape(r.courier):r.status==='IN_PROGRESS'?'Nealocat':'Neconfirmat';
    const duration=age==null?'':age<1?' · sub 1 min':' · '+fmt(age)+' min';
    const field=(title,value)=>`<div><dt>${title}</dt><dd>${value}</dd></div>`;
    return `<button type="button" data-work-order="${r.orderId}" class="work-grid" data-phase="${r.stage}" aria-expanded="${open}" aria-controls="work-info-${r.orderId}">
      <span class="work-shop"><strong>${escape(r.restaurant)}</strong><small>#${r.orderId}${duration}</small></span>
      <span class="work-courier">${courier}</span>
      <span class="work-phase"><span>${labels[r.stage]}</span>${r.late?`<small>+${r.late} min la ridicare</small>`:''}</span>
      <strong class="work-price">${r.amount==null?'—':cash(r.amount)}</strong>${icon('right',17)}
    </button>
    <dl id="work-info-${r.orderId}" class="work-facts" ${open?'':'hidden'}>
      ${field('Ora plasării',time(r.created))}
      ${field(r.stage==='picked'?'Ridicată la':'Termen de ridicare',time(r.stage==='picked'?r.pickedUp:r.deadline))}
      ${field('Curier',courier)}${field('Suma comenzii',r.amount==null?'Indisponibilă':cash(r.amount))}
    </dl>`;
  }
  function draw(){
    const visible=rows.filter(r=>filter==='all'||r.stage===filter);
    const late=visible.filter(r=>r.late).sort((a,b)=>b.late-a.late);
    for(const b of buttons){
      const key=b.dataset.stage;
      b.disabled=false;
      b.setAttribute('aria-pressed',String(filter===key));
      b.querySelector('b').setAttribute('data-stage-count','');
      b.querySelector('b').textContent=fmt(key==='all'?rows.length:rows.filter(r=>key===r.stage).length);
    }
    alerts.hidden=!late.length;
    alerts.innerHTML=late.length?`${icon('gg-late',18)}
      <b>${late.length===1?'1 ridicare':late.length+' ridicări'} peste termen</b>
      <span>${late.length>1?'Cea mai mare întârziere · ':''}${escape(late[0].restaurant)} · ${late[0].late} min${late.length===1?' întârziere':''}</span>`:'';
    message.textContent=visible.length?'':rows.length?'Nu sunt comenzi în această etapă.':'Nu sunt comenzi în lucru acum.';
    const focus=document.activeElement?.dataset.workOrder;
    if(!visible.some(r=>r.orderId===expanded))expanded=null;
    items.innerHTML=visible.length?`<div class="work-grid work-labels" aria-hidden="true">
      <span>Restaurant</span><span>Curier</span><span>Etapă</span><span>Sumă</span></div>${visible.map(row).join('')}`:'';
    if(focus)items.querySelector('[data-work-order="'+focus+'"]')?.focus({preventScroll:true});
    const complete=visible.every(r=>r.amount!=null);
    const sum=visible.reduce((total,r)=>total+(r.amount??0),0);
    footer.hidden=!visible.length;
    footer.innerHTML=`<span>Durată de la plasare · la ora verificării</span><b>${visible.length===1?'1 comandă':fmt(visible.length)+' comenzi'} · ${complete?cash(sum):'Total incomplet'}</b>`;
  }
  function display(feed){
    if(feed.configured===false)return unavailable('unconfigured');
    asOf=Date.parse(feed.asOf);
    if(!Number.isFinite(asOf)||!Array.isArray(feed.deliveries))throw Error();
    interval=feed.interval===15?15:120;
    rows=feed.deliveries.map(r=>{
      if(!Object.hasOwn(byStatus,r.status)||!Number.isSafeInteger(r.orderId)||r.orderId<=0||
        (r.amount!=null&&(!Number.isSafeInteger(r.amount)||r.amount<0)))throw Error();
      const stage=byStatus[r.status],deadline=Date.parse(r.deadline),pickedUp=Date.parse(r.pickedUp);
      const late=stage!=='picked'&&!Number.isFinite(pickedUp)&&deadline<asOf?Math.ceil((asOf-deadline)/60000):0;
      return {...r,stage,late,deadline,pickedUp,created:Date.parse(r.created)};
    }).sort((a,b)=>(b.created||0)-(a.created||0)||b.orderId-a.orderId);
    panel.dataset.state=rows.length?'ready':'empty';
    subtitle.textContent=panel.dataset.label='GreenGO · Verificat la '+roTime.format(asOf)+' · Actualizare la '+(interval===15?'15 s':'2 min');
    draw();
  }
  function stop(){
    clearTimeout(timer);
    request?.abort();
    request=null;
  }
  async function check(){
    stop();
    if(signal.aborted||document.hidden)return;
    const current=request=new AbortController();
    try{
      const res=await fetch('/api/deliveries',{headers:{'X-Green-Go':'1',Accept:'application/json'},
        mode:'same-origin',credentials:'same-origin',cache:'no-store',redirect:'manual',
        signal:AbortSignal.any([current.signal,AbortSignal.timeout(15000)])});
      if(request!==current)return;
      if(res.type==='opaqueredirect'||[401,403].includes(res.status))return denied();
      if(!res.ok)throw Error();
      const feed=await res.json();
      if(request===current)display(feed);
    }catch{
      if(request===current)unavailable('error');
    }finally{
      if(request===current){
        request=null;
        if(panel.dataset.state!=='unconfigured'){
          // A second viewer can receive a shared snapshot close to its next check.
          const age=rows?Math.max(0,Date.now()-asOf):0;
          timer=setTimeout(check,Math.max(5000,interval*1000-age));
        }
      }
    }
  }
  panel.addEventListener('click',e=>{
    const button=e.target.closest('button');
    if(!button)return;
    if(button.id==='work-retry'){unavailable('loading');check();return}
    if(!rows)return;
    if(button.dataset.stage){filter=button.dataset.stage;draw()}
    if(button.dataset.workOrder){
      const id=Number(button.dataset.workOrder);
      expanded=expanded===id?null:id;
      draw();
    }
  },{signal});
  document.addEventListener('visibilitychange',()=>{
    stop();
    unavailable('loading');
    if(!document.hidden)check();
  },{signal});
  signal.addEventListener('abort',()=>{stop();panel.replaceChildren();delete panel.dataset.state},{once:true});
  unavailable('loading');
  check();
}
