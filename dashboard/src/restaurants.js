// Only daily aggregates are rendered. Amounts stay in bani until display or CSV export.
const restaurantView=(()=>{
  const fields={
    name:'Restaurant', orders:'Comenzi', gross:'Valoare totală', refunds:'Rambursări',
    rate:'Rată rambursări', commission:'Comision GreenGO', fees:'Taxe Stripe',
    perOrder:'Câștig / comandă', net:'Câștig GreenGO'
  };
  const keys=Object.keys(fields);
  const state={sort:'orders',dir:-1,compare:true,restaurant:''};
  const escape=value=>String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
  const number=(field,x)=>{
    if(x==null)return '—';
    if(field==='orders')return fmt(x);
    if(field==='rate')return percent(x);
    return fmt(x/100,2);
  };
  const comparing=()=>!!prev&&state.compare;
  const label=(period)=>interval(period.a,period.b,true);
  function restore(value){
    if(!value||typeof value!=='object')return;
    if(keys.includes(value.sort))state.sort=value.sort;
    if([1,-1].includes(value.dir))state.dir=value.dir;
    if(typeof value.compare==='boolean')state.compare=value.compare;
    if(typeof value.restaurant==='string')state.restaurant=value.restaurant;
  }
  function total(rows){
    const sums={};
    for(const field of ['n','orders','unverified','gross','refunds','ref_n','fees','app','appBack','net','missing']){
      sums[field]=rows.some(r=>r[field]==null)?null:rows.reduce((s,r)=>s+r[field],0);
    }
    // A missing component is not a zero fee. Avoid averaging over a subset of orders.
    if(sums.missing)sums.net=null;
    sums.commission=sums.app==null||sums.appBack==null?null:sums.app-sums.appBack;
    sums.rate=ratio(sums.ref_n,sums.n);
    sums.perOrder=sums.unverified||sums.net==null?null:ratio(sums.net,sums.orders);
    return sums;
  }
  const nameOrder=new Intl.Collator('ro',{numeric:true,sensitivity:'base'});
  const byName=(a,b)=>nameOrder.compare(a.name,b.name)||a.key.localeCompare(b.key);
  const order=(a,b)=>{
    const key=state.sort;
    if(key==='name')return byName(a,b)*state.dir;
    if(a[key]==null||b[key]==null)return (a[key]==null)-(b[key]==null)||byName(a,b);
    return (a[key]-b[key])*state.dir||b.gross-a.gross||byName(a,b);
  };
  function group(period){
    const selected=SNAPSHOT.restaurants.rows.filter(r=>r.d>=period.a&&r.d<=period.b);
    const grouped=new Map();
    for(const row of selected){
      if(!grouped.has(row.key))grouped.set(row.key,[]);
      grouped.get(row.key).push(row);
    }
    return {selected,grouped,...total(selected)};
  }
  function ranking(){
    const current=group(now), prior=prev?group(prev):null;
    const restaurants=new Set(current.grouped.keys());
    if(comparing())for(const key of prior.grouped.keys())restaurants.add(key);
    const ranked=Array.from(restaurants,key=>{
      const rows=current.grouped.get(key)||[], earlier=prior?.grouped.get(key)||[];
      const name=(rows.at(-1)||earlier.at(-1)).name;
      return {key,name,...total(rows),previous:prior?total(earlier):null};
    }).sort(order);
    if(!restaurants.has(state.restaurant))state.restaurant='';
    return {ranked,current,prior,summary:{...current,previous:prior,name:'Total'}};
  }
  function cards(summary){
    const entries=[['net','Câștig GreenGO','gg-wallet'],['orders','Comenzi','gg-bag'],
      ['gross','Valoare totală','gg-tot'],['perOrder','Câștig / comandă','gg-coins']];
    const cards=entries.map(([key,title,glyph],i)=>{
      const displayValue=v=>key==='orders'?fmt(v):cash(v);
      const base=summary.previous?.[key],value=summary[key];
      let note='';
      if(value==null)note='<span class="no-change">Date insuficiente</span>';
      else if(comparing()){
        const diff=base>0?change(value,base):'';
        note=diff+'<span class="r-base">Anterior '+displayValue(base)+'</span>';
      }
      return kpi(title,displayValue(value),glyph,i,note,null,'r-'+key);
    }).join('');
    return '<div class="stats">'+cards+'</div>';
  }
  function cell(row,key){
    const main=number(key,row[key]);
    const old=comparing()?'<small>'+number(key,row.previous[key])+'</small>':'';
    return '<b'+(row[key]<0?' class="r-loss"':'')+'>'+main+'</b>'+old;
  }
  function tableRow(row,i){
    return '<tr>'+keys.map(k=>{
      const value=k!=='name'?cell(row,k):
        (i==null?'':'<span class="r-rank">'+(i+1)+'</span>')+'<b>'+escape(row.name)+'</b>';
      return '<td data-r-value="'+k+'">'+value+'</td>';
    }).join('')+'</tr>';
  }
  function mobileRow(row,i){
    const badge=i==null?'':'<span class="r-rank">'+(i+1)+'</span>';
    return '<details><summary>'+badge+'<b>'+escape(row.name)+'</b>'+icon('down',16)+
      '<span class="r-mobile-top">'+['orders','net'].map(k=>'<span>'+fields[k]+cell(row,k)+'</span>').join('')+'</span></summary>'+
      '<dl>'+['gross','refunds','rate','commission','fees','perOrder'].map(k=>
        '<div><dt>'+fields[k]+'</dt><dd>'+cell(row,k)+'</dd></div>').join('')+'</dl></details>';
  }
  function rankingPanel({ranked,summary}){
    const compareButton=prev?'<button type="button" class="btn" id="restaurant-compare" aria-pressed="'+state.compare+'">'+
      (state.compare?icon('check',15):'')+'Compară perioadele</button>':'';
    const context=comparing()?'<span class="r-current">'+label(now)+'</span><span class="r-old">'+label(prev)+' · sub fiecare valoare</span>':'';
    const head=keys.map(k=>{
      const on=k===state.sort;
      const attr=on?' aria-sort="'+(state.dir<0?'descending':'ascending')+'"':'';
      return '<th scope="col"'+attr+'><button type="button" data-r-sort="'+k+'">'+fields[k]+icon(on?'down':'sort',14)+'</button></th>';
    }).join('');
    const choose=keys.map(k=>'<option value="'+k+'" '+(state.sort===k?'selected':'')+'>'+fields[k]+'</option>').join('');
    return '<article class="card panel r-ranking">'+
      '<div class="panel-top"><h2>Clasamentul restaurantelor</h2>'+compareButton+'</div>'+
      '<div class="r-context">'+context+'<span>Sume în lei</span></div>'+
      '<div class="r-table"><table id="restaurant-ranking" aria-label="Clasamentul restaurantelor, sume în lei">'+
      '<thead><tr>'+head+'</tr></thead><tbody>'+ranked.map(tableRow).join('')+
      '</tbody><tfoot>'+tableRow(summary)+'</tfoot></table></div>'+
      '<div class="r-mobile"><div class="r-controls"><label>Sortare<select class="select" id="restaurant-sort">'+choose+
      '</select></label><label>Ordine<select class="select" id="restaurant-direction"><option value="-1" '+(state.dir<0?'selected':'')+
      '>Descrescător</option><option value="1" '+(state.dir>0?'selected':'')+'>Crescător</option></select></label></div>'+
      ranked.map(mobileRow).join('')+mobileRow(summary)+'</div>'+
      '<p class="note">Comisionul GreenGO exclude comisioanele restituite. Rata rambursărilor arată ce procent dintre plăți a fost rambursat parțial sau integral.</p></article>';
  }
  // Signed contributions can exceed 100% when another restaurant has a loss.
  const shareOf=(row,all)=>row.net!=null&&all.net>0?row.net/all.net:null;
  function shares({ranked,current}){
    const sorted=ranked.filter(r=>r.n>0).sort((a,b)=>(a.net==null)-(b.net==null)||b.net-a.net||byName(a,b));
    const pos=Math.max(0,...sorted.map(r=>r.net)),neg=Math.max(0,...sorted.map(r=>-r.net));
    // Ordinarily the entire rail represents 100% of net earnings. When losses
    // cross the origin, preserve one common scale across all signed amounts.
    const scale=Math.max(current.net||0,pos+neg,1);
    const bars=sorted.map(row=>{
      const pct=shareOf(row,current);
      const width=100*Math.abs(row.net||0)/scale, left=100*(neg+Math.min(0,row.net))/scale;
      const selected=row.key===state.restaurant;
      return '<button type="button" data-r-share="'+escape(row.key)+'" aria-pressed="'+selected+'" title="Vezi evoluția comenzilor">'+
        '<span class="r-bar-name">'+escape(row.name)+'</span><b>'+cash(row.net)+'</b><strong>'+percent(pct)+'</strong>'+
        '<span class="r-rail" aria-hidden="true"><i style="left:'+left+'%;width:'+width+'%" class="'+(row.net<0?'r-negative':'')+'"></i></span></button>';
    }).join('');
    const note=current.net==null?'Ponderile apar după confirmarea tuturor sumelor.':
      current.net<=0?'Ponderile se calculează când câștigul total este pozitiv.':
      neg?'O pierdere reduce totalul. Ponderile pozitive pot depăși împreună 100%.':'Alege un restaurant pentru a vedea cum au evoluat comenzile.';
    return '<article class="card panel" id="restaurant-share"><h2>Pondere în câștigul GreenGO</h2>'+
      '<div class="r-bars">'+bars+'</div><p class="note">'+note+'</p></article>';
  }
  function series(period,group){
    const quantities=new Map();
    for(const row of group.selected){
      if(state.restaurant&&state.restaurant!==row.key)continue;
      quantities.set(row.d,(quantities.get(row.d)||0)+row.orders);
    }
    return period.rows.map(({d})=>({d,n:quantities.get(d)||0}));
  }
  const xFor=(i,len)=>len===1?50:100*i/(len-1);
  let chart;
  function dayText(i){
    const point=({d,n})=>dateLabel(d,true)+' · '+fmt(n)+(n===1?' comandă':' comenzi')+(d===partialDay?' (parțial)':'');
    return point(chart.days[i])+(chart.old?'   /   '+point(chart.old[i]):'');
  }
  function trend({current,prior,ranked}){
    const days=series(now,current),old=comparing()?series(prev,prior):null;
    const n=days.length, maximum=Math.max(2,...days.map(r=>r.n),...(old||[]).map(r=>r.n));
    const step=Math.ceil(maximum/4), top=step*4;
    const yFor=value=>100-100*value/top;
    const line=(data,cls)=>{
      const dots=data.map(({n:v},i)=>[xFor(i,n),yFor(v)]);
      return '<svg aria-hidden="true" class="r-line '+cls+'" viewBox="0 0 100 100" preserveAspectRatio="none">'+
        (n>1?'<polyline points="'+dots.map(p=>p.join(',')).join(' ')+'"/>':'')+'</svg>'+
        (n<=31?dots.map(([x,y])=>'<i class="r-dot '+cls+'" style="left:'+x+'%;top:'+y+'%"></i>').join(''):'');
    };
    const ticks=Math.min(n,7);
    const dates=Array.from({length:ticks},(_,j)=>{
      const idx=ticks===1?0:Math.round(j*(n-1)/(ticks-1));
      return '<span class="r-tick" style="left:'+xFor(idx,n)+'%">'+dateLabel(days[idx].d)+'</span>';
    }).join('');
    const grid=Array.from({length:5},(_,i)=>'<div class="r-level" style="top:'+(i*25)+'%"><span>'+fmt((4-i)*step)+'</span></div>').join('');
    const options=[...ranked].sort(byName).map(r=>
      '<option value="'+escape(r.key)+'" '+(state.restaurant===r.key?'selected':'')+'>'+escape(r.name)+'</option>').join('');
    chart={days,old,i:n-1};
    return '<article class="card panel r-trend"><div class="panel-top"><h2>Evoluția comenzilor</h2>'+
      '<select class="select" id="restaurant-select" aria-label="Restaurant pentru evoluția comenzilor"><option value="">Toate restaurantele</option>'+options+'</select></div>'+
      '<div class="r-context"><span class="r-current">'+label(now)+'</span>'+(old?'<span class="r-old">'+label(prev)+'</span>':'')+'</div>'+
      '<div class="r-plot"><div id="restaurant-trend" role="slider" tabindex="0" aria-label="Comenzi pe zi" aria-valuemin="1" aria-valuemax="'+n+
      '" aria-valuenow="'+n+'" aria-valuetext="'+dayText(n-1)+'" data-start="'+now.a+'" data-end="'+now.b+'">'+
      grid+(old?line(old,'r-before'):'')+line(days,'r-present')+dates+
      '<div class="r-marker" style="left:'+xFor(n-1,n)+'%"></div></div></div>'+
      '<p id="r-day">'+dayText(n-1)+'</p></article>';
  }
  function explanation(summary){
    const notes=[];
    if(summary.unverified)notes.push(fmt(summary.unverified)+(summary.unverified===1?
      ' plată fără cod de comandă.':' plăți fără cod de comandă.')+' Sumele includ toate plățile. Numărăm doar comenzile identificate.');
    if(summary.missing||summary.net==null||summary.commission==null)notes.push('Datele financiare sunt în curs de confirmare. Valorile incomplete sunt marcate cu „—”.');
    const stamp=SNAPSHOT.restaurants.asOf;
    const date=stamp&&Number.isFinite(Date.parse(stamp))?' Datele detaliate din Stripe acoperă perioada până la '+localTimestamp.format(new Date(stamp))+'.':'';
    return (notes.length?'<p class="business-warning">'+notes.join(' ')+'</p>':'')+
      '<details class="r-methods"><summary>Câștigul GreenGO este calculat înainte de cheltuielile de operare. <b>Vezi calculul</b></summary>'+
      '<p>Din comisionul încasat de GreenGO scădem comisionul restituit și taxele Stripe. Adăugăm diferența dintre plățile clienților după rambursări și transferurile către restaurante după recuperări. În general, această diferență este zero. Costurile curierilor și impozitele se calculează separat.</p>'+
      '<p>Numărăm comenzile plătite, inclusiv cele rambursate ulterior, după codul comenzii sau referința Stripe Checkout. Atribuim rambursările zilei plății inițiale. Împărțim câștigul GreenGO la numărul de comenzi numai când toate plățile au o referință.</p>'+
      '<p>Verificăm zilnic la ora 12:00 comisioanele restituite și sumele recuperate de la restaurante. O actualizare manuală poate verifica și sumele rămase în așteptare.'+date+'</p></details>';
  }
  function html(){
    if(!Array.isArray(SNAPSHOT.restaurants?.rows))return '<div class="restaurants card panel">'+
      noData('Clasamentul va fi disponibil după sincronizarea datelor pe restaurante.')+'</div>';
    const view=ranking();
    if(!view.current.n&&!now.total.n)return '<div class="restaurants card panel">'+noData('Nu există plăți în perioada selectată.')+'</div>';
    if(!view.current.n)return '<div class="restaurants card panel">'+noData('Datele pe restaurante nu sunt încă disponibile pentru această perioadă.')+'</div>';
    return '<section class="restaurants">'+cards(view.summary)+explanation(view.summary)+rankingPanel(view)+
      '<div class="split r-charts">'+trend(view)+shares(view)+'</div></section>';
  }
  function exportRows(){
    if(!SNAPSHOT.restaurants?.rows?.length||!now.total.n)return notify('Nu există restaurante de exportat în acest interval.');
    const {ranked,summary,prior}=ranking();
    if(!summary.n)return notify('Datele pe restaurante nu sunt disponibile pentru acest interval.');
    const columns=['Comenzi','Valoare totală (RON)','Rambursări (RON)','Rată rambursări (%)','Comision GreenGO după restituiri (RON)',
      'Taxe Stripe (RON)','Câștig pe comandă (RON)','Câștig GreenGO înainte de cheltuieli (RON)','Pondere câștig (%)',
      'Plăți','Plăți rambursate','Plăți fără cod de comandă','Comision brut GreenGO (RON)','Comision restituit (RON)','Plăți în verificare'];
    const decimal=new Intl.NumberFormat('ro-RO',{useGrouping:false,minimumFractionDigits:2,maximumFractionDigits:2});
    const line=(row,all)=>{
      const money=v=>v==null?'':decimal.format(v/100);
      const pct=v=>v==null?'':decimal.format(100*v);
      return [row.orders,money(row.gross),money(row.refunds),pct(row.rate),money(row.commission),money(row.fees),money(row.perOrder),
        money(row.net),pct(shareOf(row,all)),row.n,row.ref_n,row.unverified,money(row.app),money(row.appBack),row.missing];
    };
    const data=[['Restaurant','De la','Până la',...columns]];
    if(comparing())data[0].push('Anterior de la','Anterior până la',...columns.map(c=>'Anterior · '+c));
    for(const row of [...ranked,summary]){
      const record=[csvText(row.name),now.a,now.b,...line(row,summary)];
      if(comparing())record.push(prev.a,prev.b,...line(row.previous,prior));
      data.push(record);
    }
    saveCSV(data,'restaurante','Clasamentul restaurantelor a fost exportat.');
  }
  function refreshView(focus){
    const box=document.querySelector('#view .restaurants');
    if(!box)return;
    const scroll=box.querySelector('.r-table')?.scrollLeft||0;
    box.outerHTML=html();
    const table=document.querySelector('.r-table');
    if(table)table.scrollLeft=scroll;
    document.querySelector(focus)?.focus({preventScroll:true});
  }
  document.addEventListener('click',e=>{
    const button=e.target.closest('.restaurants button');
    if(!button)return;
    const {rSort,rShare}=button.dataset;
    if(keys.includes(rSort)){
      state.dir=state.sort===rSort?-state.dir:rSort==='name'?1:-1;
      state.sort=rSort;
      refreshView('[data-r-sort="'+rSort+'"]');
    }else if(button.id==='restaurant-compare'){
      state.compare=!state.compare;
      refreshView('#restaurant-compare');
    }else if(rShare!=null){
      state.restaurant=state.restaurant===rShare?'':rShare;
      refreshView('#restaurant-select');
      document.querySelector('.r-trend')?.scrollIntoView({block:'nearest'});
    }
  });
  document.addEventListener('change',e=>{
    const {id,value}=e.target;
    if(id==='restaurant-select')state.restaurant=value;
    else if(id==='restaurant-sort'&&keys.includes(value))state.sort=value;
    else if(id==='restaurant-direction'&&[1,-1].includes(+value))state.dir=+value;
    else return;
    refreshView('#'+id);
  });
  function inspectDay(plot,index){
    const count=chart.days.length;
    chart.i=Math.max(0,Math.min(count-1,index));
    plot.querySelector('.r-marker').style.left=xFor(chart.i,count)+'%';
    plot.setAttribute('aria-valuenow',chart.i+1);
    plot.setAttribute('aria-valuetext',dayText(chart.i));
    document.querySelector('#r-day').textContent=dayText(chart.i);
  }
  const pointer=e=>{
    const plot=e.target.closest('#restaurant-trend');
    if(!plot)return;
    const rect=plot.getBoundingClientRect();
    if(rect.width)inspectDay(plot,Math.round((e.clientX-rect.left)/rect.width*(chart.days.length-1)));
  };
  document.addEventListener('pointermove',pointer);
  document.addEventListener('pointerdown',pointer);
  document.addEventListener('keydown',e=>{
    if(e.target.id!=='restaurant-trend')return;
    const positions={Home:0,End:chart.days.length-1,ArrowRight:chart.i+1,ArrowLeft:chart.i-1};
    if(!Object.hasOwn(positions,e.key))return;
    e.preventDefault();
    inspectDay(e.target,positions[e.key]);
  });
  return {html,exportRows,restore,snapshot:()=>({...state})};
})();
function restaurants(){return restaurantView.html()}
function restaurantCSV(){restaurantView.exportRows()}
function getRestaurantState(){return restaurantView.snapshot()}
function restoreRestaurantState(value){restaurantView.restore(value)}
