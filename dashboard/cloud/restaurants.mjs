// Join a live daily aggregation to Stripe Connect's settlement data. Neither
// order IDs nor account IDs are persisted, including in the admin snapshot.
const natural=n=>Number.isSafeInteger(n)&&n>=0;
const idOf=obj=>typeof obj==='string'?obj:obj?.id;
export async function digest(destination){
  if(!destination)return 'none';
  const data=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(destination));
  return Array.from(new Uint8Array(data,0,16),v=>v.toString(16).padStart(2,'0')).join('');
}

export class RestaurantCollector {
  groups=new Map();
  orders=new Map();
  add(c,d,h){
    const dest=idOf(c.transfer_data?.destination)||idOf(c.destination)||'';
    const group=d+'|'+dest;
    if(!this.groups.has(group))this.groups.set(group,{
      d,dest,n:0,orders:0,unverified:0,gross:0,refunds:0,ref_n:0,fees:0,
      missingFees:0,missingApp:0,app:0,exceptional:0,disputed:0,hours:[]
    });
    const row=this.groups.get(group);
    if(Number.isInteger(h)){
      let slot=row.hours.find(entry=>entry[0]===h);
      if(!slot)row.hours.push(slot=[h,0,0]);
      slot[1]++;
      slot[2]+=c.amount;
    }
    row.n++;
    row.gross+=c.amount;
    row.refunds+=c.amount_refunded;
    if(c.amount_refunded)row.ref_n++;
    if(c.disputed)row.disputed++;
    const fee=c.balance_transaction;
    if(fee?.currency==='ron' && fee.amount===c.amount && natural(fee.fee))row.fees+=fee.fee;
    else row.missingFees++;
    if(natural(c.application_fee_amount))row.app+=c.application_fee_amount;
    else row.missingApp++;
    // A standard destination charge sends the entire amount to its restaurant.
    // Transfers with an explicit split or no confirmed ID need reconciliation.
    if(!dest||!idOf(c.transfer)||(c.transfer_data?.amount!=null && c.transfer_data.amount!==c.amount))
      row.exceptional++;
    const order=typeof c.metadata?.order_id==='string'?c.metadata.order_id.trim():'';
    if(order){
      // Newest-first pages: the final occurrence is the first payment day.
      const key=dest+'|'+order;
      const previous=this.orders.get(key);
      if(previous)previous.orders--;
      row.orders++;
      this.orders.set(key,row);
    }else row.unverified++;
  }
  async finish(snapshot){
    const names=new Map(),rows=[];
    const sums=new Map();
    for(const {dest,...row} of this.groups.values()){
      if(!names.has(dest))names.set(dest,await digest(dest));
      rows.push({...row,rid:names.get(dest)});
      const day=sums.get(row.d)||{n:0,gross:0,refunds:0,ref_n:0,fees:0,missingFees:0};
      for(const field of Object.keys(day))day[field]+=row[field];
      sums.set(row.d,day);
    }
    for(const day of snapshot.days){
      if(!day.n)continue;
      const total=sums.get(day.d);
      if(!total || !Object.keys(total).every(k=>total[k]===day[k==='missingFees'?'missing':k]))return null;
      sums.delete(day.d);
    }
    if(sums.size)return null;
    return {syncedAt:snapshot.syncedAt,rows:rows.reverse()};
  }
}

export function title(name,rid){
  if(rid==='none')return 'Fără restaurant';
  const fallback='Restaurant · '+rid.slice(0,5).toUpperCase();
  if(!name||name==='Restaurant fără nume'||/@|(?:acct|cus|ch|pi|sk|rk|whsec)_[A-Za-z0-9_]+/.test(name))return fallback;
  return name.replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g,' ').replace(/\s+/g,' ').trim().slice(0,100)||fallback;
}

export function restaurantReport(facts,book){
  if(!facts)return;
  const settled=new Map(),names=new Map();
  for(const item of book?.rows||[]){
    settled.set(item.d+item.rid,item);
    names.set(item.rid,title(item.brand,item.rid));
  }
  const rows=facts.rows.map(r=>{
    const {d,rid,n,gross,refunds,ref_n}=r;
    const sql=settled.get(d+rid);
    const sameSales=sql && sql.n===n && sql.gross===gross;
    // Checkout references fill the gap before order_id was added to charges.
    const {orders,unverified}=sameSales?sql:r;
    const fees=r.missingFees?null:r.fees;
    const app=sameSales && r.missingApp ? sql.app : r.missingApp ? null : r.app;
    let appBack=null,net=null;
    const complete=sameSales && !sql.missing && sql.refunds===refunds &&
      sql.ref_n===ref_n && app===sql.app && !r.disputed;
    if(complete){
      appBack=sql.app_back;
      if(fees!=null)net=gross-refunds-sql.sent+sql.recovered+app-appBack-fees;
    }else if(!r.exceptional && !r.disputed && app!=null && !(sql?.missing) &&
      (!sql || sql.n<=n && sql.gross<=gross && sql.app<=app) &&
      refunds===(sql?.refunds??0) && ref_n===(sql?.ref_n??0)){
      // New destination payments since the last SQL extract. Preserve any
      // previous reversals. Never assume a new refund returned the platform fee.
      appBack=sql?.app_back??0;
      const adjustment=sql?sql.gross-sql.refunds-sql.sent+sql.recovered:0;
      if(fees!=null)net=app-appBack-fees+adjustment;
    }
    const missing=net===null ? Math.min(n,Math.max(1,r.missingFees,r.disputed,
      appBack===null?Math.max(ref_n,r.exceptional,r.missingApp):0)) : 0;
    return {d,key:'r-'+rid.slice(0,16),name:names.get(rid)||title('',rid),n,orders,unverified,
      gross,fees,refunds,ref_n,app,appBack,net,missing,
      ...(r.hours?.length?{hours:r.hours}:{})};
  });
  return {asOf:book?.asOf||null,rows};
}

// A delayed result must not erase a historical restaurant or lower its coverage.
// Refunds and transfer corrections may change independently from sales.
export function keepBook(previous,next){
  if(!next?.rows?.length||!Number.isFinite(Date.parse(next.asOf)))return false;
  if(!previous)return true;
  if(Date.parse(previous.asOf)>Date.parse(next.asOf))return false;
  const byGroup=new Map(next.rows.map(r=>[r.d+r.rid,r]));
  return previous.rows.every(old=>{
    const row=byGroup.get(old.d+old.rid);
    return row && row.n>=old.n && row.gross>=old.gross;
  });
}
