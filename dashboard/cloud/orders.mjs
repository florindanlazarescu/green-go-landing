import {digest,title} from './restaurants.mjs';
import {restaurantMatches} from './stripe.mjs';

// Transient, per-payment data for the authenticated live view only. Keep the
// aggregate snapshots independent of these fields, including on partial reads.
const natural=n=>Number.isSafeInteger(n)&&n>=0;
const idOf=value=>typeof value==='string'?value:value?.id;
const stripeRef=/(?:^|[^a-zA-Z0-9])(?:acct|cus|ch|py|pi|pm|cs|evt|txn|fee|tr|re|seti|sub|in|sk|pk|rk|whsec)_[a-zA-Z0-9_]+/;
function plain(value){
  if(typeof value!=='string')return null;
  const text=value.replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g,' ').replace(/\s+/g,' ').trim();
  return text&&!stripeRef.test(text)&&!/[<>]/.test(text)?text:null;
}
function emailOf(value){
  const address=plain(value);
  return address&&address.length<=254&&/^[^\s@]+@[^\s@]+$/.test(address)?address.toLowerCase():null;
}
function orderOf(value){
  if(typeof value!=='string')return null;
  const code=value.trim();
  return /^#?[a-zA-Z0-9][a-zA-Z0-9._/-]{0,95}$/.test(code)&&!stripeRef.test(code)?code:null;
}

// Retain just the amounts needed to check the Connect match. Never apportion
// a restaurant's aggregate commissions or reversals across its customers.
function economics(c,dest,amount){
  const tx=c.balance_transaction,app=c.application_fee_amount;
  if(c.disputed!==false||!dest||(c.refunded && c.amount_refunded!==amount)||
     !/^tr_[a-zA-Z0-9_]+$/.test(idOf(c.transfer))||
     (c.destination!=null&&idOf(c.destination)!==dest)||
     (c.transfer_data?.amount!=null&&c.transfer?.amount!=null&&c.transfer_data.amount!==c.transfer.amount)||
     (c.transfer?.currency!=null&&c.transfer.currency!=='ron')||
     (c.transfer?.destination!=null&&idOf(c.transfer.destination)!==dest)||
     (c.application_fee?.amount!=null&&c.application_fee.amount!==app)||
     (c.application_fee?.currency!=null&&c.application_fee.currency!=='ron')||
     !natural(app)||app>amount||tx?.currency!=='ron'||tx.amount!==amount||!natural(tx.fee))return null;
  const sent=c.transfer?.amount??c.transfer_data?.amount;
  const recovered=c.transfer?.amount_reversed,returned=c.application_fee?.amount_refunded;
  const reversed=c.transfer?.reversed,refunded=c.application_fee?.refunded;
  const estimate=c.amount_refunded || reversed || recovered || refunded || returned ||
    (sent!=null && sent!==amount) ? null : app-tx.fee;
  return {app,fee:tx.fee,sent,recovered,returned,reversed,refunded,estimate};
}

function settledNet(fields,api,sql){
  if(!api || fields.amount!==sql.amount || fields.refund!==sql.refund || api.app!==sql.app ||
    (api.sent!=null && api.sent!==sql.sent) || (api.recovered!=null && api.recovered!==sql.recovered) ||
    (api.returned!=null && api.returned!==sql.returned) || (api.reversed && sql.recovered!==sql.sent) ||
    (api.refunded && sql.returned!==sql.app))return null;
  const net=sql.amount-sql.refund-sql.sent+sql.recovered+sql.app-sql.returned-api.fee;
  return Number.isSafeInteger(net)?net:null;
}

export class OrdersCollector {
  #payments=new Map();
  add(c,d){
    if(c?.object!=='charge'||c.livemode!==true||c.currency!=='ron'||
       c.status!=='succeeded'||c.captured!==true||!natural(c.created)||!c.created||
       typeof c.id!=='string'||!/^(ch|py)_[a-zA-Z0-9_]+$/.test(c.id)||
       typeof d!=='string'||!/^\d{4}-\d\d-\d\d$/.test(d))return;
    const amount=c.amount_captured??c.amount,refund=c.amount_refunded;
    if(!natural(c.amount)||!natural(amount)||!amount||amount>c.amount||!natural(refund)||refund>amount)return;
    const customer=c.customer?.deleted||c.customer?.livemode===false?null:c.customer;
    const email=emailOf(customer?.email)||emailOf(c.billing_details?.email)||emailOf(c.receipt_email);
    const customerId=idOf(customer);
    const identity=email?'mail:'+email:/^cus_[a-zA-Z0-9_]+$/.test(customerId)?'customer:'+customerId:null;
    const name=plain(customer?.name)||plain(c.billing_details?.name);
    const account=idOf(c.transfer_data?.destination)||idOf(c.destination);
    const dest=/^acct_[a-zA-Z0-9_]+$/.test(account)?account:'';
    // Keep distinct payments for the same order. Retries of one charge
    // update a row without making another order or a second audible alert.
    const api=economics(c,dest,amount);
    this.#payments.set(c.id,{dest,identity,api,fields:{
      created:c.created,day:d,order:orderOf(c.metadata?.order_id),client:name?.slice(0,200)||null,email,
      amount,refund,net:api?.estimate??null,disputed:c.disputed===true
    }});
  }
  async finish(book,{customers=false}={}){
    const names=new Map(),hashes=new Map(),matches=new Map();
    for(const item of Array.isArray(book?.rows)?book.rows:[]){
      if(typeof item?.rid==='string')names.set(item.rid,title(plain(item.brand),item.rid));
      if(customers && item.rid!=='none'){
        for(const entry of restaurantMatches(item))matches.set(entry.id,{...entry,rid:item.rid,day:item.d});
      }
    }
    const hash=key=>{
      if(!hashes.has(key))hashes.set(key,digest(key));
      return hashes.get(key);
    };
    const rows=await Promise.all(Array.from(this.#payments,async ([charge,{dest,identity,api,fields}])=>{
      const [id,rid,customerKey]=await Promise.all([hash('charge:'+charge),hash(dest),identity?hash(identity):null]);
      const row={id,...fields,customerKey,restaurant:names.get(rid)||title('',rid),restaurantKey:'r-'+rid.slice(0,16)};
      if(customers){
        const entry=matches.get(id);
        const match=entry && entry.rid===rid && entry.day===fields.day &&
          Date.parse(book.asOf)>=fields.created*1000 ? entry : null;
        row.orderKey=fields.order?await hash('order:'+fields.order):match?.orderKey??null;
        if(match?.adjustment)row.net=settledNet(fields,api,match.adjustment);
        row.settled=!!match?.adjustment && row.net!==null;
      }
      return row;
    }));
    return rows.sort((a,b)=>b.created-a.created);
  }
}
