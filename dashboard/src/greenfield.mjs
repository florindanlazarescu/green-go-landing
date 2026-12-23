import {forecastEngine} from './forecast.mjs';

// Public example only. Monthly targets and budget amounts are fictitious.
// Keep them separate from measured Stripe results. Monetary values are in bani.
export const greenfield2027=(()=>{
  const example=Object.freeze({
    targets:Object.freeze([24,45,48,54,60,72,72,72,72,78,78,78]),
    basket:7000,revenue:1400,processing:125,overhead:500000
  });
  const {targets:plan,overhead}=example;
  const first='2027-01-01',end='2027-12-31';
  const capacity=Object.freeze({trigger:30,maximum:40});
  const permanentThreshold=37;
  // Only the December pilot is known to have free delivery. Never subtract
  // processing twice or infer a new delivery charge from post-launch receipts.
  function delivery(snapshot,cutoff){
    const until=cutoff<'2026-12-31'?cutoff:'2026-12-31';
    const since=forecastEngine.add(until,-13);
    const rows=snapshot.restaurants.rows.filter(r=>r.d>=since&&r.d.startsWith('2026-12-')&&r.d<=until);
    const actual=rows.reduce(add,zero());
    if(!actual.orders||!actual.gross||rows.some(r=>r.unverified||r.app==null||r.appBack==null))return null;
    const commission=rows.reduce((n,r)=>n+r.app-r.appBack,0)/actual.orders;
    const fee=Math.max(0,example.revenue-commission);
    const basket=actual.gross/actual.orders;
    const processingRate=rows.some(r=>r.fees==null)?null:rows.reduce((n,r)=>n+r.fees,0)/actual.gross;
    const after=processingRate==null?null:commission+fee-(basket+fee)*processingRate;
    return {since:since<'2026-12-01'?'2026-12-01':since,until,orders:actual.orders,commission,fee,basket,processingRate,after};
  }
  const zero=()=>({orders:0,gross:0,net:0});
  function add(row,item){
    row.orders+=item.orders;
    row.gross+=item.gross;
    row.net=row.net==null||item.net==null?null:row.net+item.net;
    return row;
  }
  function scaled(row,x){
    return {orders:row.orders*x,gross:row.gross*x,net:row.net==null?null:row.net*x,hours:row.hours.map(v=>v*x)};
  }
  function revise(row,base,high){
    // Use the unsmoothed Stripe pace as the lower comparator. The observed
    // intraday component is passed through unchanged under every assumption.
    const current=scaled(row,1),expanded=scaled(row,high);
    Object.assign(row,scaled(row,base),{low:current,high:expanded});
  }
  function project(snapshot,settings={}){
    const cutoff=forecastEngine.cutoff(snapshot);
    if(!cutoff||cutoff>=end||cutoff<'2026-01-01')return null;
    const start=cutoff<first?first:forecastEngine.add(cutoff,1);
    const out=forecastEngine.project(snapshot,settings,end,start);
    if(!out.days.length)return null;
    const history=snapshot.restaurants.rows.filter(r=>r.d>=out.referenceStart&&r.d<=cutoff);
    const actual=history.reduce(add,zero());
    const daily=actual.orders/out.referenceDays;
    const newcomers=(snapshot.contacts||[]).filter(r=>r.d>=out.referenceStart&&r.d<=cutoff&&!r.prev_d);
    const fresh=newcomers.reduce((n,r)=>n+r.contacts,0);
    const repeat=newcomers.filter(r=>r.second_d&&r.second_d<=cutoff).reduce((n,r)=>n+r.contacts,0);
    // An observed new repeat payer is a proxy for ONE net new household.
    // Assume 3 monthly orders per household and a 30-day planning month.
    // No exponential extrapolation of week-on-week launch growth.
    const additions=repeat*30/out.referenceDays;
    const dailyStep=additions*3/30;
    const rules=settings.schedules||[];
    const special=rules.some(s=>s.d>=start&&s.d<=end);
    // Measure the mix BEFORE removing planned closures. Never redistribute a
    // closed restaurant's orders among other operators or across open dates.
    const unadjusted=special?forecastEngine.project(snapshot,{schedules:rules.filter(s=>s.d<start)},end,start).days:out.days;
    const buckets=new Map();
    for(const day of unadjusted){
      if(out.partial&&day.d===start)continue;
      const m=day.d.slice(0,7);
      if(!buckets.has(m))buckets.set(m,{days:0,orders:0});
      const bucket=buckets.get(m);
      bucket.days++;
      bucket.orders+=day.orders;
    }
    const anchorMonth=Number(start.slice(5,7));
    const firstDays=new Date(Date.UTC(2027,anchorMonth,0)).getUTCDate();
    const skipped=(Number(start.slice(8))-1+(out.partial?1:0))/firstDays;
    for(const [m,bucket] of buckets){
      const index=Number(m.slice(5,7))-1;
      const elapsed=index+1-anchorMonth;
      const periods=elapsed===0?(1-skipped)/2:elapsed+0.5-skipped;
      const pace=bucket.orders/bucket.days;
      const demand=daily+dailyStep*periods;
      // Demand precedes dispatch. The hourly peak setting and restaurant
      // count cannot tell us how many orders residents will place.
      const central=repeat?Math.max(pace,demand):pace;
      const expanded=Math.max(central,plan[index]);
      bucket.base=pace?central/pace:1;
      bucket.high=pace?expanded/pace:1;
    }
    for(const day of out.days){
      const m=day.d.slice(0,7),bucket=buckets.get(m);
      const full=bucket&&!(out.partial&&day.d===start);
      const base=full?bucket.base:1,high=full?bucket.high:1;
      revise(day,base,high);
      for(const shop of day.restaurants)revise(shop,base,high);
    }
    out.plan={daily,actual,fresh,repeat,additions,dailyStep,
      targets:plan.slice(),hasSchedule:special,delivery:delivery(snapshot,cutoff)};
    return out;
  }

  // Use total demand for the date, before rounding and across all restaurants.
  // Never discard actual orders, including those already paid on a partial day.
  function dispatch(orders,observed=0){
    if(!Number.isFinite(orders)||!Number.isFinite(observed)||orders<0||observed<0||observed>orders+1e-9)
      throw RangeError('Volum zilnic invalid');
    const drivers=orders>=capacity.trigger-1e-9?2:orders>0?1:0;
    const overflow=Math.max(0,orders-Math.max(observed,drivers*capacity.maximum));
    const excess=overflow<1e-9?0:overflow;
    return {drivers,excess,served:orders-excess,stretch:orders>2*capacity.trigger+1e-9};
  }
  // Evaluate the 14 days BEFORE each date. Both adjacent weeks must
  // independently clear the threshold. Only served volume can qualify,
  // and a day without activity still counts towards the weekly average.
  function roster(days,from=first,through=end){
    const entries=new Map(),byDate=new Map();
    for(const day of days){
      const {d}=day;
      if(!/^\d{4}-\d\d-\d\d$/.test(d)||d<from||d>through||entries.has(d)||forecastEngine.add(d,0)!==d)
        throw RangeError('Zi invalidă sau duplicată');
      entries.set(d,day);
    }
    let fullFrom=null,weeks=null,best=null;
    const recent=[];
    for(let d=from;d<=through;d=forecastEngine.add(d,1)){
      if(!fullFrom&&recent.length===14){
        const mean=offset=>recent.slice(offset,offset+7).reduce((s,n)=>s+n,0)/7;
        const pair=[mean(0),mean(7)];
        const lower=Math.min(...pair);
        if(!best||lower>Math.min(...best.weeks))best={d,weeks:pair};
        if(lower>permanentThreshold+1e-9){
          fullFrom=d;
          weeks=pair;
        }
      }
      const {orders,observed}=entries.get(d)??{orders:0};
      const row=dispatch(orders,observed);
      const mode=fullFrom?'full':row.drivers===2?'flex':'none';
      // The position remains funded on a closure, even without a shift.
      if(fullFrom&&orders>0)row.drivers=2;
      byDate.set(d,{...row,mode});
      recent.push(row.served);
      if(recent.length>14)recent.shift();
    }
    return {fullFrom,weeks,best,byDate};
  }
  // Monthly gross and employer CAM for ONE full-time position, in bani.
  // HG 146/2026. A second position is a budget allocation, not payroll advice.
  function payroll(month,{july=false,relief=false}={}){
    if(!Number.isInteger(month)||month<1||month>12)throw RangeError('Lună invalidă');
    const wage=july&&month>=7?460000:432500;
    const reduction=relief?(month<7?20000:10000):0;
    const cam=Math.round((wage-reduction)*225/10000);
    return {wage,cam,total:wage+cam};
  }
  // One row per calendar date. Missing dates have no demand. The first
  // position is always budgeted, even when every restaurant is closed.
  function budget(days,options={}){
    return costRoster(roster(days),options);
  }
  function costRoster(schedule,options={}){
    const months=Array.from({length:12},(_,i)=>({
      month:'2027-'+String(i+1).padStart(2,'0'),length:new Date(Date.UTC(2027,i+1,0)).getUTCDate(),
      demand:0,orders:0,excess:0,overDays:0,stretchDays:0,secondDays:0,flexDays:0,fullDays:0,firstDouble:null
    }));
    for(const [d,allocation] of schedule.byDate){
      const m=months[Number(d.slice(5,7))-1];
      m.demand+=allocation.served+allocation.excess;
      m.orders+=allocation.served;
      m.excess+=allocation.excess;
      if(allocation.excess)m.overDays++;
      if(allocation.stretch)m.stretchDays++;
      if(allocation.mode!=='none'){
        m.secondDays++;
        if(allocation.mode==='full')m.fullDays++;
        else m.flexDays++;
        if(!m.firstDouble||d<m.firstDouble)m.firstDouble=d;
      }
    }
    const year={months,firstDouble:months.find(m=>m.firstDouble)?.firstDouble||null,
      fullFrom:schedule.fullFrom,weeks:schedule.weeks,best:schedule.best};
    for(const [i,m] of months.entries()){
      const pay=payroll(i+1,options);
      const fraction=options.full&&m.secondDays?1:m.secondDays/m.length;
      m.gross=pay.wage+Math.round(pay.wage*fraction);
      m.cam=pay.cam+Math.round(pay.cam*fraction);
      m.courier=m.gross+m.cam;
      m.primary=pay.total;
      m.secondary=m.courier-m.primary;
      m.overhead=overhead;
      m.basket=m.orders*example.basket;
      m.revenue=m.orders*example.revenue;
      m.processing=m.orders*example.processing;
      m.result=m.revenue-m.processing-m.courier-m.overhead;
      for(const field of ['demand','orders','excess','overDays','stretchDays','secondDays','flexDays','fullDays','gross','cam','courier',
        'primary','secondary','overhead','basket','revenue','processing','result'])
        year[field]=(year[field]??0)+m[field];
    }
    return year;
  }
  function sensitivity(year,quote){
    if(quote?.after==null)return null;
    // Benchmark two steady rosters in a 30-day month, since adding a
    // second salary can move the business below break-even a second time.
    const thresholds=m=>[1,2].map(n=>quote.after>0?Math.ceil((m.primary*n+overhead)/quote.after):null);
    return {result:year.orders*quote.after-year.courier-year.overhead,
      firstHalf:thresholds(year.months[0]),secondHalf:thresholds(year.months[6])};
  }
  return {example,project,budget,delivery,sensitivity,payroll,capacity,dispatch,roster,costRoster,permanentThreshold};
})();
