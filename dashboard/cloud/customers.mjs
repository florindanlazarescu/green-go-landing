// The authenticated payment feed is transient. Project only short display names
// and statistics, never the keys, receipt addresses or payment-level details.
const dayMs=86400000;
const dayIndex=day=>Date.parse(day+'T00:00:00Z')/dayMs;
const iso=index=>new Date(index*dayMs).toISOString().slice(0,10);
const emptyCoverage=()=>({payments:0,unidentified:0,missingOrder:0,ambiguous:0,refunded:0,eligible:0});

function shortName(value){
  if(typeof value!=='string'||value.includes('@'))return null;
  const parts=value.trim().split(/\s+/);
  if(!parts.every(part=>/^[\p{L}\p{M}.'’\-]+$/u.test(part)))return null;
  const initial=Array.from(parts.at(-1))[0].toUpperCase();
  return parts[0]+(parts.length>1?' '+initial+'.':'');
}

function totals(){
  return {payments:0,gross:0,paid:0,net:0,missingNet:0,estimated:0,orders:0,
    first:null,last:null,firstTime:null,lastTime:null,shops:new Map()};
}
function payment(t,r){
  t.payments++;
  t.gross+=r.amount;
  t.paid+=r.amount-r.refund;
  if(Number.isSafeInteger(r.net)){
    t.net+=r.net;
    if(!r.settled)t.estimated++;
  }else t.missingNet++;
}
function order(t,r){
  t.orders++;
  if(!t.first){t.first=r.day;t.firstTime=r.created}
  t.last=r.day;
  t.lastTime=r.created;
  const shop=t.shops.get(r.restaurantKey)||{name:r.restaurant||'Restaurant fără nume',orders:0};
  shop.orders++;
  t.shops.set(r.restaurantKey,shop);
}
function summary(t){
  const {payments,gross,paid,missingNet,estimated,orders,first,last,shops}=t;
  const ranked=[...shops.values()].sort((a,b)=>b.orders-a.orders||a.name.localeCompare(b.name,'ro'));
  const favorites=ranked.filter(x=>x.orders===ranked[0].orders).map(x=>x.name);
  // The sum of inter-order gaps equals the last timestamp minus the first.
  const averageDays=orders>1?(t.lastTime-t.firstTime)/86400/(orders-1):null;
  return {payments,gross,paid,net:payments&&!missingNet?t.net:null,missingNet,estimated,
    orders,first,last,restaurants:shops.size,favorites,averageDays};
}

// a and b are inclusive local calendar labels, prevalidated by the HTTP route.
// The first retained payment sets an order's date. Independently of that date,
// every payment (including a refunded retry) contributes to its payer's money.
export function customerReport(rows,a,b){
  const coverage=emptyCoverage(),historyCoverage=emptyCoverage();
  const buyers=new Map(),sales=new Map(),seen=new Set();
  const sorted=rows.filter(r=>r.day<=b).sort((l,r)=>l.created-r.created);
  for(const r of sorted){
    if(r.id&&seen.has(r.id))continue;
    if(r.id)seen.add(r.id);
    const current=r.day>=a;
    historyCoverage.payments++;
    if(current)coverage.payments++;
    if(r.customerKey){
      let buyer=buyers.get(r.customerKey);
      if(!buyer){
        buyer={name:'Client fără nume',period:totals(),history:totals()};
        buyers.set(r.customerKey,buyer);
      }
      buyer.name=shortName(r.client)||buyer.name;
      payment(buyer.history,r);
      if(current)payment(buyer.period,r);
    }

    const code=r.orderKey||r.order;
    const excluded=r.amount<=r.refund?'refunded':!r.customerKey?'unidentified':
      !code||!r.restaurantKey||r.restaurantKey==='r-none'?'missingOrder':null;
    if(excluded){
      historyCoverage[excluded]++;
      if(current)coverage[excluded]++;
      continue;
    }
    const key=JSON.stringify([r.restaurantKey,code]);
    let sale=sales.get(key);
    if(!sale){
      sale={first:r,ambiguous:false,history:0,period:0};
      sales.set(key,sale);
    }
    if(sale.first.customerKey!==r.customerKey)sale.ambiguous=true;
    sale.history++;
    if(current)sale.period++;
  }

  const start=dayIndex(a),end=dayIndex(b);
  const monday=start-(new Date(start*dayMs).getUTCDay()+6)%7;
  const weeks=[];
  for(let d=monday;d<=end;d+=7){
    weeks.push({from:iso(Math.max(d,start)),to:iso(Math.min(d+6,end)),active:0,returning:0,
      partial:d<start||d+6>end});
  }
  // Map insertion order is chronological. Count one active customer per
  // calendar week, with a return requiring an order before that week's Monday.
  for(const sale of sales.values()){
    const category=sale.ambiguous?'ambiguous':'eligible';
    coverage[category]+=sale.period;
    historyCoverage[category]+=sale.history;
    if(sale.ambiguous)continue;
    const r=sale.first,buyer=buyers.get(r.customerKey);
    order(buyer.history,r);
    if(r.day<a)continue;
    order(buyer.period,r);
    const i=Math.floor((dayIndex(r.day)-monday)/7);
    if(buyer.week===i)continue;
    buyer.week=i;
    weeks[i].active++;
    if(dayIndex(buyer.history.first)<monday+i*7)weeks[i].returning++;
  }

  const clients=[];
  let active=0,repeat=0,multi=0,orders=0;
  for(const buyer of buyers.values()){
    if(!buyer.history.orders)continue;
    const period=summary(buyer.period),history=summary(buyer.history);
    clients.push({name:buyer.name,age:end-dayIndex(history.last),period,history});
    if(period.orders)active++;
    if(period.orders>=2)repeat++;
    if(period.restaurants>=2)multi++;
    orders+=period.orders;
  }
  clients.sort((l,r)=>r.period.orders-l.period.orders||r.period.paid-l.period.paid||
    l.age-r.age||l.name.localeCompare(r.name,'ro'));
  return {a,b,active,repeat,multi,orders,coverage,historyCoverage,weeks,clients};
}
