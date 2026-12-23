// Shared by the private dashboard and the Worker that freezes tomorrow's forecast.
// The only clock is the report's coverage timestamp. Reopening an older report
// must not turn unseen hours into observations. Money stays in bani.
export const forecastEngine=(()=>{
  const dayMs=86400000;
  const add=(d,n)=>new Date(Date.parse(d)+n*dayMs).toISOString().slice(0,10);
  const valid=d=>typeof d==='string' && /^\d{4}-\d{2}-\d{2}$/.test(d) &&
    Number.isFinite(Date.parse(d)) && add(d,0)===d;
  const zone={timeZone:'Europe/Bucharest'};
  const calendar=new Intl.DateTimeFormat('sv-SE',zone);
  const time=new Intl.DateTimeFormat('en-GB',{...zone,hourCycle:'h23',hour:'2-digit',minute:'2-digit',second:'2-digit'});
  function through(snapshot){
    if(!snapshot?.partialDay)return 0;
    const at=new Date(snapshot.refreshed);
    if(!Number.isFinite(+at) || calendar.format(at)!==snapshot.partialDay)return 0;
    const [h,m,s]=time.format(at).split(':').map(Number);
    return h+m/60+(s+at.getUTCMilliseconds()/1000)/3600;
  }
  function cutoff(snapshot){
    if(!valid(snapshot?.end))return null;
    return snapshot.partialDay===add(snapshot.end,1) && through(snapshot)>=21
      ?snapshot.partialDay:snapshot.end;
  }
  const zeros=()=>Array(24).fill(0);
  const empty=()=>({orders:0,gross:0,net:0,hours:zeros()});
  const natural=x=>Number.isSafeInteger(x)&&x>=0;
  const open=(rule,h)=>!rule||(h>=rule.from&&h<rule.to);
  function total(group,row){
    group.orders+=row.orders;
    group.gross+=row.gross;
    group.net=group.net==null||row.net==null?null:group.net+row.net;
    for(let h=0;h<24;h++)group.hours[h]+=row.hours[h];
  }

  // Hourly facts count charges. Scale by the day's distinct verified order
  // count so duplicate charges, and payments awaiting an ID, are not new orders.
  function byHour(row,entries){
    if(!Array.isArray(entries)||!entries.length)return;
    const hours=zeros(),amounts=zeros();
    let payments=0,gross=0;
    for(const entry of entries){
      if(!Array.isArray(entry))return;
      const [h,n,g]=entry;
      if(!natural(h)||h>=24||!natural(n)||!natural(g))return;
      payments+=n;
      gross+=g;
      hours[h]+=n;
      amounts[h]+=g;
    }
    if(!payments||!gross)return;
    for(let h=0;h<24;h++){
      hours[h]=hours[h]*row.orders/payments;
      amounts[h]=amounts[h]*row.gross/gross;
    }
    return {hours,amounts,orders:row.orders,gross:row.gross,net:row.missing||!Number.isFinite(row.net)?null:row.net};
  }

  // Missing calendar dates within the report are zero days. An explicitly
  // closed hour isn't a sample of demand for a normally open hour.
  function profile(shop,dates,rules){
    const hours=zeros(),amounts=zeros(),samples=zeros();
    for(const d of dates){
      const row=shop.data.get(d),rule=rules.get(d+'|'+shop.key);
      for(let h=0;h<24;h++){
        if(!open(rule,h)&&!row?.amounts[h])continue;
        samples[h]++;
        if(row){
          hours[h]+=row.hours[h];
          amounts[h]+=row.amounts[h];
        }
      }
    }
    for(let h=0;h<24;h++)if(samples[h]){
      hours[h]/=samples[h];
      amounts[h]/=samples[h];
    }
    return {hours,amounts};
  }
  function estimate(shop,index,rule,elapsed,actual,spread){
    const model=shop.profiles[index];
    const future=empty();
    for(let h=0;h<24;h++){
      if(!open(rule,h)||h+1<=elapsed)continue;
      const fraction=Math.min(1,h+1-elapsed);
      future.hours[h]=model.hours[h]*fraction;
      future.orders+=future.hours[h];
      future.gross+=model.amounts[h]*fraction;
    }
    function scenario(scale){
      const gross=future.gross*scale;
      const row={orders:future.orders*scale,gross,hours:future.hours.map(n=>n*scale),
        net:!gross?0:shop.rate==null?null:gross*shop.rate};
      if(actual)total(row,actual);
      return row;
    }
    return {key:shop.key,name:shop.name,...scenario(1),low:scenario(1-spread),high:scenario(1+spread)};
  }
  function project(snapshot,settings,endISO,fromISO){
    const base=cutoff(snapshot),tomorrow=base&&add(base,1);
    const start=fromISO??tomorrow;
    const partial=!!start && start===snapshot.partialDay;
    const out={cutoff:base,start,partial,days:[],referenceStart:null,referenceDays:0,
      limited:true,estimatedHours:false,unverified:0,spread:0};
    const rows=snapshot?.restaurants?.rows;
    if(!base||!Array.isArray(rows)||!rows.length||!valid(start)||start<tomorrow||
      !valid(endISO)||endISO>add(base,732)||endISO>add(start,365))return out;
    const days=new Map((snapshot.days||[]).map(row=>[row.d,row]));
    const first=snapshot.days?.[0]?.d || rows.reduce((d,row)=>row.d<d?row.d:d,base);
    if(!valid(first)||first>base)return out;
    const available=1+(Date.parse(base)-Date.parse(first))/dayMs;
    const activity=Array.from({length:4},()=>new Set());
    const weekly=[0,0,0,0];
    for(const r of rows){
      const week=Math.floor((Date.parse(base)-Date.parse(r.d))/(7*dayMs));
      if(week>=0&&week<4&&r.orders>0){
        activity[week].add(r.d);
        weekly[week]+=r.orders;
      }
    }
    // Start at two calendar weeks. Admit a 3rd and 4th week only when
    // consecutive weeks have activity on at least four distinct dates each.
    let weeks=0;
    while(weeks<4&&activity[weeks].size>=4&&available>=(weeks+1)*7)weeks++;
    out.referenceDays=Math.min(available,Math.max(14,weeks*7));
    out.referenceStart=add(base,1-out.referenceDays);
    if(!weekly[0]&&!weekly[1])return out;
    // Scenario scale is the deviation from the two-week mean. It is not a
    // confidence interval. Apply the same volume change to every future hour.
    if(available>=14)out.spread=Math.abs(weekly[0]-weekly[1])/(weekly[0]+weekly[1]);
    const shops=new Map();
    const last=partial?start:base;
    for(const r of rows){
      if(r.d<out.referenceStart||r.d>last)continue;
      if(!natural(r.orders)||!natural(r.gross))return out;
      let sample=byHour(r,r.hours);
      if(!sample){
        // Pre-upgrade snapshots have hourly totals only at the platform level.
        out.estimatedHours=true;
        const parts=days.get(r.d)?.hours;
        if(typeof parts==='string')sample=byHour(r,parts.split(',').map(p=>p.split(':').map(Number)));
      }
      if(!sample)return out;
      if(!shops.has(r.key))shops.set(r.key,{key:r.key,name:r.name,data:new Map(),history:empty()});
      const shop=shops.get(r.key);
      shop.data.set(r.d,sample);
      if(r.d<=base)total(shop.history,sample);
      out.unverified+=r.unverified||0;
    }
    if(!shops.size)return out;
    out.limited=weeks<2||out.unverified>0;
    const rules=new Map();
    for(const rule of settings?.schedules||[]){
      if(rule&&natural(rule.from)&&natural(rule.to)&&rule.to<=24&&
        (rule.from<rule.to||rule.from===0&&rule.to===0))rules.set(rule.d+'|'+rule.key,rule);
    }
    const dates=Array.from({length:out.referenceDays},(_,i)=>add(out.referenceStart,i));
    // Index weekdays by offset from tomorrow. No wall-clock DST arithmetic.
    const samples=Array.from({length:7},(_,i)=>{
      const same=dates.filter((_,j)=>(dates.length-j+i)%7===0);
      return same.length?same:dates;
    });
    for(const shop of shops.values()){
      const {net,gross}=shop.history;
      shop.rate=net==null||!gross?null:net/gross;
      shop.profiles=samples.map(group=>profile(shop,group,rules));
    }
    // Keep the weekday aligned with the last observation when skipping the
    // rest of the current year. Never train on predicted days.
    const offset=(Date.parse(start)-Date.parse(tomorrow))/dayMs;
    for(let i=0,d=start;d<=endISO;d=add(start,++i)){
      const day={d,special:false,restaurants:[],...empty(),low:empty(),high:empty()};
      const today=partial&&i===0,elapsed=today?through(snapshot):0;
      for(const shop of shops.values()){
        const rule=rules.get(d+'|'+shop.key);
        if(rule)day.special=true;
        const row=estimate(shop,(offset+i)%7,rule,elapsed,today&&shop.data.get(d),out.spread);
        day.restaurants.push(row);
        total(day,row);
        total(day.low,row.low);
        total(day.high,row.high);
      }
      out.days.push(day);
    }
    return out;
  }
  return {project,cutoff,add};
})();
