// All inputs are daily cumulative totals. Never bridge unavailable amounts with a line.
const forecastChart=(()=>{
  const titles={orders:'Comenzi cumulate',gross:'Încasări brute cumulate · lei',net:'Câștig GreenGO cumulat · lei'};
  const scenarios={low:'prudent',base:'realist',high:'optimist'};
  const valid=Number.isFinite;
  const green='var(--green)',blue='var(--fc-blue)';
  function mount(root,{metric,rows,scenario,plan=false}){
    const labelScenario=plan?{low:'Ritm actual',base:'Proiecție',high:'Plan integral'}[scenario]:'Scenariul '+scenarios[scenario];
    const last=rows.length-1,cut=rows.findLastIndex(r=>r.actual),title=titles[metric];
    const money=metric!=='orders',unit=money?100:1;
    const amount=v=>!valid(v)?'—':money?cash(v):fmt(v,Number.isInteger(v)?0:1);
    const known=rows.filter(r=>valid(r.value));
    if(!known.length){
      root.innerHTML=`<h2>${title}</h2><p class="empty">Nu sunt suficiente date pentru acest indicator.</p>`;
      return;
    }
    const band=rows.some(r=>!r.actual&&valid(r.value)&&valid(r.low)&&valid(r.high)&&r.low!==r.high);
    const special=rows.some(r=>r.special);
    root.innerHTML=`<div class="fc-heading"><h2>${title}</h2><span></span></div>
      <div class="legend">
        ${cut>=0?'<span><i></i>Realizat</span>':''}
        ${last>cut?`<span><i class="fc-estimate"></i>${labelScenario}</span>`:''}
        ${band?`<span><i class="fc-band"></i>${plan?'Ritm actual – plan integral':'Interval prudent – optimist'}</span>`:''}
        ${special?'<span><i class="fc-special"></i>Program special</span>':''}
      </div>
      <svg role="slider" tabindex="0" aria-label="${title}. Folosește săgețile pentru a parcurge zilele."
        aria-valuemin="1" aria-valuemax="${rows.length}"></svg>
      <div class="fc-readout"><b></b><div><span>În ziua respectivă <b></b></span><span>Cumulat <b></b></span>
        ${band?'<span>Interval cumulat <b></b></span>':''}</div></div>
      ${known.length<rows.length?'<p class="note">Graficul este întrerupt acolo unde lipsesc date.</p>':''}`;
    root.querySelector('.fc-heading span').textContent=interval(rows[0].d,rows[last].d,true);
    const svg=root.querySelector('svg');
    const [day,daily,total,range]=root.querySelectorAll('.fc-readout b');
    const twoYears=rows[0].d.slice(0,4)!==rows[last].d.slice(0,4);
    let index=last,width,height,locate,guide,dot;
    function inspect(i){
      index=i;
      const r=rows[i],here=locate(i);
      day.classList.toggle('fc-projection',!r.actual);
      day.textContent=[shortNames[weekday(r.d)],dateLabel(r.d,twoYears)].join(', ')+
        (r.actual?' · realizat':' · estimare')+(r.special?' · program special':'');
      daily.textContent=amount(r.daily);
      total.textContent=amount(r.value);
      if(range){
        const bounds=[r.low,r.high].sort((a,b)=>a-b);
        range.textContent=r.actual||!valid(r.value)||!bounds.every(valid)?'—':
          bounds.map(n=>fmt(n/unit,money?2:1)).join(' – ')+(money?' lei':'');
      }
      svg.setAttribute('aria-valuenow',String(i+1));
      svg.setAttribute('aria-valuetext',day.textContent+'. În ziua respectivă '+daily.textContent+'. Cumulat '+total.textContent+
        (range&&!r.actual?'. Interval cumulat '+range.textContent:''));
      guide.setAttribute('transform',`translate(${here.x} 0)`);
      dot.setAttribute('visibility',valid(r.value)?'visible':'hidden');
      if(valid(r.value)){
        dot.setAttribute('cy',here.y);
        dot.setAttribute('fill',r.actual?green:blue);
      }
    }

    // Choose tick spacing in lei or orders, including losses and all-zero intervals.
    const values=known.flatMap(r=>[r.value,r.low,r.high]).filter(valid);
    const min=Math.min(0,...values)/unit,max=Math.max(0,...values)/unit;
    const rough=Math.max((max-min)/4,1/unit),power=10**Math.floor(Math.log10(rough));
    const step=[1,1.5,2,2.5,3,4,5,6,8,10].map(n=>n*power).find(n=>n>=rough&&Number.isInteger(n*unit))||10*power;
    const low=Math.floor(min/step),high=Math.max(low+1,Math.ceil(max/step));
    const digits=step%1?(Math.round(step*100)%10?2:1):0;
    const tick=i=>fmt(i*step,digits);
    const label=v=>fmt(v/unit,money||Number.isInteger(v)?digits:1);
    function draw(){
      const w=svg.clientWidth,h=svg.clientHeight;
      if(!w||!h||w===width&&h===height)return;
      width=w;height=h;
      const left=Math.max(30,Math.max(tick(high).length,tick(low).length)*8+9),top=26,bottom=h-32;
      const end=rows[last].value;
      const right=w-Math.max(30,valid(end)?label(end).length*9+10:0);
      const dx=Math.max(1,right-left)/Math.max(1,last);
      const X=i=>last?left+i*dx:(left+right)/2;
      const Y=v=>bottom-(v/unit/step-low)/(high-low)*(bottom-top);
      locate=i=>({x:X(i),y:valid(rows[i].value)?Y(rows[i].value):null});
      let html='<defs><linearGradient id="fc-wash" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#1db67e" stop-opacity=".2"/><stop offset="1" stop-color="#1db67e" stop-opacity=".015"/></linearGradient></defs>';
      for(let i=low;i<=high;i++){
        const y=Y(i*step*unit);
        html+=`<path class="gridline" d="M${left} ${y}H${right}" ${i?'stroke-dasharray="4 4"':''}/>
          <text x="${left-9}" y="${y+4}" text-anchor="end">${tick(i)}</text>`;
      }
      // Include the changeover date when it fits between the two edge labels.
      const gap=Math.ceil((w<450?58:68)/dx);
      const ticks=[0],ends=cut>=gap&&last-cut>=gap?[cut,last]:[last];
      for(const to of ends){
        const from=ticks.at(-1),count=to===from?0:Math.max(1,Math.floor((to-from)/gap));
        for(let j=1;j<=count;j++)ticks.push(from+Math.round((to-from)*j/count));
      }
      for(const i of ticks){
        html+=`<text x="${X(i)}" y="${bottom+22}" text-anchor="middle">${dateLabel(rows[i].d)}</text>`;
      }
      rows.forEach((r,i)=>{
        if(!r.special)return;
        const x=Math.max(left,X(i)-dx/2),span=Math.max(1,Math.min(right,X(i)+dx/2)-x);
        html+=`<rect x="${x}" y="${top}" width="${span}" height="${bottom-top}" fill="#ffedcf" opacity=".8"/>
          <path d="M${x} ${top}h${span}" stroke="var(--fc-gold)" stroke-width="3"/>`;
      });
      if(cut>=0&&cut<last)html+=`<path d="M${X(cut)} ${top}V${bottom}" stroke="#8ba59b" stroke-dasharray="3 4"/>`;

      // Share the last observed point between the two lines if it is available.
      function runs(from,to,fields,render){
        let run=[];
        for(let i=from;i<=to+1;i++){
          if(i<=to&&fields.every(k=>valid(rows[i][k])))run.push(i);
          else if(run.length){render(run);run=[]}
        }
      }
      const path=(indices,key='value')=>indices.map(i=>X(i).toFixed(2)+' '+Y(rows[i][key]).toFixed(2)).join('L');
      if(band)runs(Math.max(0,cut),last,['value','low','high'],ids=>{
        if(ids.length===1){
          const i=ids[0];
          html+=`<path d="M${X(i)} ${Y(rows[i].low)}V${Y(rows[i].high)}" stroke="${blue}" stroke-width="8" opacity=".16"/>`;
        }else html+=`<path d="M${path(ids,'low')}L${path(ids.slice().reverse(),'high')}Z" fill="${blue}" opacity=".16"/>`;
      });
      function line(ids,actual){
        const stroke=actual?green:blue,d='M'+path(ids);
        if(ids.length===1){
          html+=`<circle cx="${X(ids[0])}" cy="${Y(rows[ids[0]].value)}" r="3" fill="${stroke}"/>`;
          return;
        }
        if(actual)html+=`<path d="${d}V${Y(0)}H${X(ids[0])}Z" fill="url(#fc-wash)"/>`;
        html+=`<path d="${d}" stroke="${stroke}" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round" fill="none" ${actual?'':'stroke-dasharray="7 5"'}/>`;
      }
      runs(0,cut,['value'],ids=>line(ids,true));
      if(cut<last)runs(Math.max(0,cut),last,['value'],ids=>line(ids,false));
      for(const i of new Set([cut,last])){
        if(i<0||!valid(rows[i].value))continue;
        const {x,y}=locate(i),r=rows[i],text=label(r.value);
        const before=i!==last,anchor=before?'end':'start';
        html+=`<circle cx="${x}" cy="${y}" r="4" fill="${r.actual?green:blue}"/>`;
        if(!before||x-left>text.length*9+7){
          const shift=before?(rows[i-1]?.value>r.value&&bottom-y>=20?19:-11):4;
          html+=`<text class="fc-value${r.actual?'':' fc-projection'}" text-anchor="${anchor}"
            x="${x+(before?-6:7)}" y="${y+shift}">${text}</text>`;
        }
      }
      svg.innerHTML=html+`<g><path d="M0 ${top}V${bottom}" stroke="#425950" stroke-dasharray="2 4" opacity=".5"/>
        <circle r="5" stroke="white" stroke-width="2"/></g>`;
      guide=svg.lastElementChild;
      dot=guide.lastElementChild;
      inspect(index);
      svg.onpointerdown=svg.onpointermove=e=>{
        const i=Math.round((e.clientX-svg.getBoundingClientRect().left-left)/dx);
        if(i!==index)inspect(Math.max(0,Math.min(last,i)));
      };
    }
    svg.onpointerleave=e=>{if(e.pointerType==='mouse'&&locate)inspect(last)};
    svg.onkeydown=e=>{
      const keys={ArrowRight:index+1,ArrowUp:index+1,ArrowLeft:index-1,ArrowDown:index-1,
        Home:0,End:last,PageUp:index+7,PageDown:index-7};
      if(!Object.hasOwn(keys,e.key)||!locate)return;
      e.preventDefault();
      inspect(Math.max(0,Math.min(last,keys[e.key])));
    };
    draw();
    new ResizeObserver((_,observer)=>{
      if(!svg.isConnected)observer.disconnect();
      else draw();
    }).observe(svg);
  }
  return {mount};
})();
