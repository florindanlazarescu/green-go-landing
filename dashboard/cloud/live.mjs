import {Jobs, available, isSyncHour} from './jobs.mjs';
import {directReport} from './direct.mjs';
import {startQueries, pollQueries, startRestaurants, pollRestaurants} from './stripe.mjs';
import {RestaurantCollector, keepBook, restaurantReport} from './restaurants.mjs';
import {OrdersCollector} from './orders.mjs';
import {customerReport} from './customers.mjs';
import {recordForecast} from './forecast.mjs';
import {matchesHistory} from './reconcile.mjs';
import {reportWindow, readyToPublish} from '../report.mjs';

const hour=new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Bucharest',hour:'2-digit',hourCycle:'h23'});
const minute=60000;
export function directEnabled(env){
  return available(env) && typeof env.STRIPE_DIRECT_KEY==='string' &&
    /^rk_live_[a-zA-Z0-9_]+$/.test(env.STRIPE_DIRECT_KEY);
}
export function liveEnabled(env){
  return directEnabled(env) && typeof env.STRIPE_WEBHOOK_SECRET==='string' &&
    /^whsec_[A-Za-z0-9_-]{1,256}$/.test(env.STRIPE_WEBHOOK_SECRET);
}

// A single Durable Object has a single alarm. Schedule the earliest task
// atomically with every change, including events received while reading Stripe.
async function save(tx,s){
  await tx.put('state',s);
  const due=Math.min(s.direct?.due??Infinity,s.audit?.due??Infinity,s.menu?.due??Infinity);
  if(Number.isFinite(due))await tx.setAlarm(Math.max(Date.now()+1,due));
}
function enqueue(s,trigger){
  delete s.job; // An in-flight legacy SQL result cannot replace a live snapshot.
  s.direct={trigger,due:Date.now()+(trigger==='webhook'?1500:200),attempt:0,started:Date.now()};
  s.failure=null;
}

export class LiveJobs extends Jobs {
  constructor(storage,env,templates,api={directReport,startQueries,pollQueries,startRestaurants,pollRestaurants}){
    super(storage,env,templates,api);
  }
  async status(admin=false){
    const s=await this.db.get('state')||{};
    const status={mode:liveEnabled(this.env)?'live':'direct',running:!!(s.direct||s.job),
      failure:s.failure||null,end:s.end||null,syncedAt:s.syncedAt||null};
    if(s.restaurantVersion)status.restaurantVersion=s.restaurantVersion;
    if(s.forecastVersion)status.forecastVersion=s.forecastVersion;
    if(s.menu)status.restaurantPending=true;
    if(s.restaurantError)status.restaurantError=true;
    if(admin===true){
      status.history=s.history||[];
      if(s.reconciliation)status.reconciliation=s.reconciliation;
    }
    return status;
  }
  // Keep the payment list out of Durable Object storage and all aggregate reports.
  // On eviction, share a single read-only rebuild across concurrent viewers.
  async orders(customers=false){
    const state=await this.db.get('state');
    if(!state?.syncedAt||!directEnabled(this.env))return null;
    if(this.orderFeed?.syncedAt!==state.syncedAt){
      if(!this.loadingOrders){
        const collector=new OrdersCollector();
        this.loadingOrders=this.api.directReport(this.env.STRIPE_DIRECT_KEY,Date.now(),fetch,collector)
          .then(async report=>{
            readyToPublish(await this.db.get('snapshot'),report);
            if((await this.db.get('state'))?.syncedAt===state.syncedAt)
              this.orderFeed={syncedAt:state.syncedAt,refreshed:report.refreshed,collector};
          }).finally(()=>{this.loadingOrders=null});
      }
      await this.loadingOrders;
    }
    const feed=this.orderFeed,current=await this.db.get('state');
    if(!feed||feed.syncedAt!==current?.syncedAt)return null;
    const restaurantVersion=current.restaurantVersion||null;
    const key=customers?'customerRows':'liveRows';
    if(feed[key]?.version!==restaurantVersion){
      const rows=await feed.collector.finish(await this.db.get('restaurantBook'),{customers});
      feed[key]={version:restaurantVersion,rows};
    }
    return {syncedAt:feed.syncedAt,refreshed:feed.refreshed,restaurantVersion,rows:feed[key].rows};
  }
  async customers(from,to){
    const snapshot=await this.db.get('snapshot');
    if(!snapshot||to>(snapshot.partialDay||snapshot.end))return null;
    const feed=await this.orders(true);
    if(!feed||feed.syncedAt!==snapshot.syncedAt)return null;
    const {syncedAt,refreshed,restaurantVersion,rows}=feed;
    const report=customerReport(rows,from,to);
    // Older daily books cannot match Checkout references. On first use, share
    // one read of the upgraded SQL projection, without refreshing payments.
    let pending=false;
    if(this.templates.restaurants&&restaurantVersion&&report.historyCoverage.missingOrder){
      pending=await this.db.transaction(async tx=>{
        const s=await tx.get('state');
        if(!s||s.customerBook||s.restaurantVersion!==restaurantVersion)return false;
        if(s.menu)return true;
        const now=Date.now();
        if(now-(s.menuStarted||0)<60*minute)return false;
        this.scheduleMenu(s,now);
        await save(tx,s);
        return true;
      });
    }
    return {syncedAt,refreshed,restaurantVersion,report,pending};
  }
  async start(trigger='manual',time=Date.now(),digest){
    if(!directEnabled(this.env))return {failure:'DISABLED'};
    const slot=Math.floor(time/3600000);
    if(trigger==='hourly'){
      if(!isSyncHour(time)||slot!==Math.floor(Date.now()/3600000))return {running:false};
    }else if(trigger==='webhook'){
      if(!liveEnabled(this.env)||!/^[a-f0-9]{64}$/.test(digest))throw Error('DISABLED');
    }else if(trigger!=='manual')return {running:false};
    return this.db.transaction(async tx=>{
      const s=await tx.get('state')||{};
      const now=Date.now();
      if(trigger==='hourly'){
        if(s.scheduledHour>=slot)return {running:!!s.direct};
        s.scheduledHour=slot;
        if(hour.format(time)==='12'){
          const {end}=reportWindow(new Date(time));
          s.audit={end,started:now,due:now+1000,attempt:0};
          if(this.templates.restaurants)this.scheduleMenu(s,now);
        }
      }else if(trigger==='webhook'){
        // Only a bounded list of hashes survives. Replayed events outside the
        // window are harmless too: the snapshot is always recomputed, never added.
        const seen=(await tx.get('recentEvents')||[]).filter(e=>e.at>now-4*86400000);
        if(seen.some(e=>e.digest===digest))return {running:!!s.direct};
        await tx.put('recentEvents',[{digest,at:now},...seen].slice(0,512));
        s.revision=(s.revision||0)+1;
      }else{
        if(s.direct)return {running:true};
        if(now-s.lastManual<minute)return {failure:'WAIT'};
        s.lastManual=now;
      }
      if(!s.direct||now-s.direct.started>12*minute)enqueue(s,trigger);
      await save(tx,s);
      return {running:true};
    });
  }
  async step(){
    const s=await this.db.get('state');
    if(!s)return;
    if(s.job&&!s.direct)return this.start('manual');
    const now=Date.now();
    if(s.direct?.due<=now)return this.read(s);
    if(s.audit?.due<=now)return this.check(s.audit);
    if(s.menu?.due<=now)return this.updateMenu(s.menu);
    // Early or redelivered alarm. Never restore an obsolete schedule.
    await this.db.transaction(async tx=>save(tx,await tx.get('state')||{}));
  }
  async read(s){
    const job=s.direct;
    if(s.syncedAt && this.templates.restaurants)await recordForecast(this.db,{monthlyOnly:true});
    let next,failure,affectedDay,facts,orders;
    try{
      const collector=this.templates.restaurants?new RestaurantCollector():undefined;
      if(collector)orders=new OrdersCollector();
      next=await this.api.directReport(this.env.STRIPE_DIRECT_KEY,Date.now(),fetch,collector?{
        add(charge,day,hour){
          collector.add(charge,day,hour);
          try{orders?.add(charge,day)}catch{orders=null}
        }
      }:undefined);
      readyToPublish(await this.db.get('snapshot'),next);
      if(collector)facts=await collector.finish(next);
    }catch(error){
      next=null;
      if(error.affectedDay)affectedDay=error.affectedDay;
      failure=error.message==='ACCESS'?'STRIPE_ACCESS':
        ['RETRY','INCOMPLETE','STALE','QUERY_FAILED'].includes(error.message)?error.message:'FAILED';
    }
    const published=await this.db.transaction(async tx=>{
      const current=await tx.get('state');
      if(current?.direct?.started!==job.started)return;
      if(['RETRY','INCOMPLETE','STALE'].includes(failure)&&job.attempt<3){
        current.direct.due=Date.now()+[5000,15000,60000][job.attempt];
        current.direct.attempt++;
        return save(tx,current);
      }
      const entry={trigger:job.trigger,started:new Date(job.started).toISOString(),
        ended:next?.syncedAt||new Date().toISOString(),refreshed:next?.refreshed||null,
        failure:failure==='RETRY'?'FAILED':failure||null};
      if(affectedDay)entry.affectedDay=affectedDay;
      if(job.attempt)entry.retried=true;
      if(next){
        await tx.put('snapshot',next);
        current.end=next.end;
        current.syncedAt=next.syncedAt;
        if(facts){
          await tx.put('restaurantFacts',facts);
          const first=!current.restaurantVersion;
          const eligible=Date.now()-(current.menuStarted||0)>=60*minute;
          if(!current.menu && eligible && (first||job.trigger==='manual'||!current.customerBook)){
            const book=await tx.get('restaurantBook');
            const names=new Set(book?.rows.map(r=>r.rid));
            const pending=first || !current.customerBook || current.restaurantError || facts.rows.some(r=>!names.has(r.rid)) ||
              restaurantReport(facts,book).rows.some(r=>r.missing||r.unverified);
            if(pending)this.scheduleMenu(current,Date.now());
          }
        }
      }
      current.history=[entry,...(current.history||[])].slice(0,20);
      current.failure=entry.failure;
      delete current.direct;
      if(current.revision!==s.revision)enqueue(current,'webhook');
      await save(tx,current);
      return !!facts&&!!next;
    });
    if(published){
      this.orderFeed=orders?{syncedAt:next.syncedAt,refreshed:next.refreshed,collector:orders}:null;
      await recordForecast(this.db);
    }
  }
  scheduleMenu(s,now){
    if(s.menu&&now-s.menu.started<12*minute)return;
    s.menuStarted=now;
    s.menu={started:now,due:now+500,attempt:0};
  }
  async updateMenu(menu){
    let delay=0,book;
    try{
      if(Date.now()-menu.started>=12*minute)throw Error('TIMEOUT');
      const secret=this.env.STRIPE_READ_KEY;
      if(!menu.id){
        const {until}=reportWindow(new Date(menu.started));
        menu.id=await this.api.startRestaurants(secret,this.templates.restaurants.replaceAll('{{END_UTC}}',until));
        delay=4000;
      }else{
        const result=await this.api.pollRestaurants(secret,menu.id);
        if(result?.done===false)delay=Math.min(20000,5000*++menu.attempt);
        else if(result?.done && Date.parse(result.asOf)<=Date.now())
          book={asOf:result.asOf,rows:result.rows};
      }
    }catch(error){
      if(error.message==='RETRY'&&menu.id&&++menu.attempt<=3)delay=15000;
    }
    const reconciled=await this.db.transaction(async tx=>{
      const current=await tx.get('state');
      if(current?.menu?.started!==menu.started)return;
      if(delay)current.menu={...menu,due:Date.now()+delay};
      else{
        delete current.menu;
        if(keepBook(await tx.get('restaurantBook'),book)){
          await tx.put('restaurantBook',book);
          current.customerBook=true;
          current.restaurantVersion=book.asOf;
          delete current.restaurantError;
        }else current.restaurantError=true;
      }
      await save(tx,current);
      return !!book && current.restaurantVersion===book.asOf && !current.restaurantError;
    });
    if(reconciled)await recordForecast(this.db);
  }
  // SQL checks closed days only. A slower analytics result can never overwrite
  // today's transactions or roll back a refund already visible on the API.
  async check(audit){
    let ok=false,delay=0;
    try{
      const window=reportWindow(new Date(audit.started),audit.end);
      if(Date.now()-audit.started>=12*minute)throw Error('TIMEOUT');
      if(!audit.ids){
        const sql=k=>this.templates[k].replaceAll('{{END_UTC}}',window.until);
        audit.ids=await this.api.startQueries(this.env.STRIPE_READ_KEY,{days:sql('days'),contacts:sql('contacts')});
        delay=4000;
      }else{
        const result=await this.api.pollQueries(this.env.STRIPE_READ_KEY,audit.ids);
        if(result?.done===false)delay=Math.min(20000,5000*++audit.attempt);
        else ok=result?.done===true && Date.parse(result.refreshed)>=Date.parse(window.boundary) &&
          matchesHistory(await this.db.get('snapshot'),result,audit.end);
      }
    }catch(error){
      if(error.message==='RETRY'&&audit.ids&&++audit.attempt<=3)delay=15000;
    }
    await this.db.transaction(async tx=>{
      const s=await tx.get('state');
      if(s?.audit?.started!==audit.started)return;
      if(delay)s.audit={...audit,due:Date.now()+delay};
      else{
        delete s.audit;
        s.reconciliation={at:new Date().toISOString(),ok};
      }
      await save(tx,s);
    });
  }
}
