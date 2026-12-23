// Dates are local calendar labels. Arithmetic in UTC keeps them stable on DST boundaries.
const dayMs = 864e5;
const stamp = d => Date.parse(d + 'T00:00:00Z');
const move = (d,n) => new Date(stamp(d)+dayMs*n).toISOString().slice(0,10);
const span = (a,b) => Math.round((stamp(b)-stamp(a))/dayMs)+1;
const weekday = d => (new Date(stamp(d)).getUTCDay()+6)%7;
const firstDay = SNAPSHOT.days[0].d, lastDay = SNAPSHOT.end;
// lastDay is always complete. The 14-day preset may include one partial day.
const partialDay = SNAPSHOT.partialDay;
const roCalendar = new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Bucharest'});
const hasToday = (at=new Date()) => partialDay===roCalendar.format(at);
const availableEnd = (at=new Date()) => partialDay&&partialDay<=roCalendar.format(at)?partialDay:lastDay;
const roTime=new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Bucharest',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
function coveredHours(d){
  if(d===partialDay)return Number(roTime.format(new Date(SNAPSHOT.refreshed)).slice(0,2));
  return d>=firstDay&&d<=lastDay?24:0;
}
function sameHourComparison(d){
  if(!d||d!==partialDay||!hasToday())return null;
  const prior=move(d,-7), through=coveredHours(d);
  if(!through||prior<firstDay)return null;
  const slice=day=>{
    let gross=0,n=0;
    for(const entry of sourceDays.get(day)?.hours?.split(',')||[]){
      const [h,count,value]=entry.split(':').map(Number);
      if(h<through){n+=count;gross+=value}
    }
    return {d:day,n,gross,median:paymentMedian([sourceDays.get(day)],0,through)};
  };
  return {today:slice(d),prior:slice(prior),through};
}
function fortnightEnd(at=new Date()){
  // Keep the last observed evening after midnight until the next report
  // supplies the full day. Never insert an unobserved day as zero payments.
  const date=roCalendar.format(at);
  if(partialDay && (partialDay<date || (partialDay===date && roTime.format(at)>='21:00')))return partialDay;
  return lastDay;
}
function presetRange(key,at=new Date()){
  if(key==='today')return hasToday(at)?[partialDay,partialDay]:null;
  const end=String(key)==='14'?fortnightEnd(at):lastDay;
  return [key==='all'?firstDay:move(end,1-Number(key)),end];
}
const sourceDays = new Map(SNAPSHOT.days.map(r=>[r.d,r]));
// Stripe groups equal captured amounts per local hour. Pool the frequencies
// across the selected rows, never the daily medians. Monetary units are bani.
const groupedAmounts=new Map(SNAPSHOT.days.filter(r=>r.amounts).map(r=>[
  r.d,r.amounts.split(',').map(part=>part.split(':').map(Number))
]));
function paymentMedian(rows,fromHour=0,untilHour=24){
  const counts=new Map();
  let n=0;
  for(const row of rows){
    if(!row?.n)continue;
    const groups=groupedAmounts.get(row.d);
    if(!groups)return null; // Historical snapshots have only hourly sums.
    for(const [h,amount,count] of groups){
      if(h<fromHour||h>=untilHour)continue;
      counts.set(amount,(counts.get(amount)||0)+count);
      n+=count;
    }
  }
  if(!n)return null;
  const left=Math.floor((n-1)/2),right=Math.floor(n/2);
  let seen=0,lower;
  for(const amount of Array.from(counts.keys()).sort((a,b)=>a-b)){
    seen+=counts.get(amount);
    if(seen>left&&lower===undefined)lower=amount;
    if(seen>right)return lower===amount?amount:(lower+amount)/2;
  }
  return null;
}
const monthNames = ['ian.','feb.','mar.','apr.','mai','iun.','iul.','aug.','sept.','oct.','nov.','dec.'];
const weekdays = ['Luni','Marți','Miercuri','Joi','Vineri','Sâmbătă','Duminică'];
const shortNames = ['Lun','Mar','Mie','Joi','Vin','Sâm','Dum'];
const dateLabel = (d,year=false) => `${+d.slice(8)} ${monthNames[+d.slice(5,7)-1]}${year?' '+d.slice(0,4):''}`;
function interval(a,b,year=false) {
  if(a===b) return dateLabel(a,year);
  const twoYears = a.slice(0,4)!==b.slice(0,4);
  return (a.slice(0,7)===b.slice(0,7)?+a.slice(8):dateLabel(a,twoYears))+'–'+dateLabel(b,year||twoYears);
}
const fmt = (val,k=0) => val==null ? '—' : new Intl.NumberFormat('ro-RO',{minimumFractionDigits:k,maximumFractionDigits:k,useGrouping:'always'}).format(val);
const cash = cents => cents==null?'—':fmt(cents/100,2)+' lei';
const medianCash = cents => cents==null||Number.isInteger(cents)?cash(cents):fmt(cents/100,3)+' lei';
const percent = v => v==null?'—':fmt(v*100,1)+'%';
const ratio = (x,y) => y>0 ? x/y : null;
const difference = (x,y) => y>0 && x!=null ? (x-y)/y : null;
const counters = ['n','gross','refunds','ref_n','fees','missing','identified_n','disputed_n','failed','other_n','s1','s2','s3','s4'];
const init = () => Object.fromEntries(counters.map(k=>[k,0]));
function amounts(row,rows=[row]) {
  row.median = paymentMedian(rows);
  row.net = row.missing ? null : row.gross-row.refunds-row.fees;
  if(row.missing) row.fees=null;
  row.success = ratio(row.n,row.n+row.failed);
  row.refRate = ratio(row.refunds,row.gross);
  return row;
}
function summarize(rows) {
  const sums = init();
  for(const r of rows) for(const k of counters) sums[k]+=r[k]??0;
  return amounts(sums,rows);
}
function customerRetention(window,entry,days) {
  if (!window || entry.next_d===undefined) return null;
  if (entry.prev_d) return window;
  const deadline=move(entry.d,days);
  // Follow each new customer's full observation window, even beyond the
  // selected interval. Never count the opt-in partial day as complete.
  if (deadline<=lastDay) {
    window.eligible+=entry.contacts;
    if (entry.next_d>entry.d && entry.next_d<=deadline) window.returned+=entry.contacts;
  }
  return window;
}
function report(a,b) {
  const byTime = Array.from({length:7},()=>Array.from({length:24},()=>({n:0,gross:0})));
  const rows = Array.from({length:span(a,b)},(_,i)=>{
    const d=move(a,i), row = amounts({d,...init(),...sourceDays.get(d)});
    if(row.hours) for(const part of row.hours.split(',')){
      const [h,n,gross]=part.split(':').map(Number);
      const cell=byTime[weekday(d)][h];
      cell.n+=n; cell.gross+=gross;
    }
    row.fresh=0; row.again=0; row.known=0; row.repeats=0;
    return row;
  });
  const cohort=()=>({eligible:0,returned:0,rate:null});
  const cust = {fresh:0,back:0,known:0,unique:0,repeatCustomers:0,recurrenceRate:null,
    frequency:[0,0,0,0,0],valuePerCustomer:null,retention7:cohort(),retention30:cohort()};
  let knownGross=0;
  for(const entry of SNAPSHOT.contacts) {
    if(entry.d<a || entry.d>b) continue;
    const day=rows[span(a,entry.d)-1];
    // Each customer contributes exactly once, on their first active day in [a,b].
    // second_d is the day of their second payment starting from that day (possibly the same day).
    if(entry.second_d===undefined) cust.repeatCustomers=null;
    const later=[entry.second_d,entry.third_d,entry.fourth_d,entry.fifth_d];
    if(later.includes(undefined)) cust.frequency=null;
    if(!entry.prev_d || entry.prev_d<a) {
      if(cust.repeatCustomers!==null && entry.second_d && entry.second_d<=b)
        cust.repeatCustomers+=entry.contacts;
      if(cust.frequency) {
        const category=later.filter(date=>date && date<=b).length;
        cust.frequency[category]+=entry.contacts;
      }
    }
    cust.retention7=customerRetention(cust.retention7,entry,7);
    cust.retention30=customerRetention(cust.retention30,entry,30);
    if(entry.known_gross==null) knownGross=null;
    else if(knownGross!==null) knownGross+=entry.known_gross;
    if(!entry.prev_d) {
      day.fresh+=entry.contacts;
      cust.fresh+=entry.contacts;
    } else {
      day.again+=entry.contacts;
      if(entry.prev_d<a) cust.back+=entry.contacts;
    }
    day.known+=entry.payments;
    cust.known+=entry.payments;
    day.repeats+=entry.payments-(!entry.prev_d?entry.contacts:0);
  }
  cust.unique=cust.fresh+cust.back;
  if(cust.repeatCustomers!==null) cust.recurrenceRate=ratio(cust.repeatCustomers,cust.unique);
  if(knownGross!==null) cust.valuePerCustomer=ratio(knownGross,cust.unique);
  for(const period of [cust.retention7,cust.retention30]) {
    if(period) period.rate=ratio(period.returned,period.eligible);
  }
  return {a,b,rows,total:summarize(rows),cust,byTime};
}
function periods(a,b) {
  const length=span(a,b), prev=move(a,-length);
  return [report(a,b),b<=lastDay&&prev>=firstDay?report(prev,move(a,-1)):null];
}
function buckets(range,step) {
  const result=[];
  for(let i=0;i<range.rows.length;i+=step){
    const part=range.rows.slice(i,i+step);
    result.push({...summarize(part),a:part[0].d,b:part.at(-1).d});
  }
  return result;
}
const totalsByHour = (r,dow=null) => Array.from({length:24},(_,h)=>{
  const sums={n:0,gross:0,h};
  r.byTime.forEach((v,i)=>{if(dow==null||i===dow){sums.n+=v[h].n;sums.gross+=v[h].gross}});
  return sums;
});
