import {reportWindow, readyToPublish, partialCoverage} from '../report.mjs';
import {startQueries,pollQueries} from './stripe.mjs';

// Cloudflare cron runs on UTC. Only the local top-of-hour slots may query Stripe.
const clock=new Intl.DateTimeFormat('en-GB',{
  timeZone:'Europe/Bucharest',hour:'2-digit',minute:'2-digit',hourCycle:'h23'
});
export const isSyncHour=time=>Number.isFinite(time)&&/^(1[2-9]|2[0-2]):00$/.test(clock.format(time));
const maxDuration=12*60000, retryDelay=30000;

// Keep only completed runs, newest first. Never persist raw exceptions or Stripe
// responses in the log. Old in-flight jobs may predate the trigger field.
function completed(s,failure,refreshed,ended){
  const trigger=s.job.trigger || (s.scheduledHour===Math.floor(s.started/3600000)?'hourly':'manual');
  const entry={started:new Date(s.started).toISOString(),ended,trigger,failure,refreshed};
  if(failure==='INCOMPLETE'&&s.job.affectedDay)entry.affectedDay=s.job.affectedDay;
  if(s.job.requeried)entry.retried=true;
  return [entry,...(s.history||[])].slice(0,20);
}

export function available(env){
  return !!(env.ACCESS_TEAM_DOMAIN && env.ACCESS_AUD &&
    typeof env.STRIPE_READ_KEY==='string' && env.STRIPE_READ_KEY.startsWith('rk_live_'));
}

export class Jobs {
  constructor(storage,env,templates,api={startQueries,pollQueries}){
    this.db=storage;
    this.env=env;
    this.templates=templates;
    this.api=api;
  }
  async status(admin=false){
    const s=await this.db.get('state')||{};
    const status={running:!!s.job,failure:s.failure||null,end:s.end||null,syncedAt:s.syncedAt||null};
    if(admin===true)status.history=s.history||[];
    return status;
  }
  async start(trigger='manual',time=Date.now()){
    if(!available(this.env))return {failure:'DISABLED'};
    const hourly=trigger==='hourly';
    const slot=Math.floor(time/3600000);
    if(trigger!=='manual'&&(!hourly||!isSyncHour(time)||slot!==Math.floor(Date.now()/3600000)))return {running:false};
    const {end}=reportWindow(new Date(time));
    return this.db.transaction(async tx=>{
      const s=await tx.get('state')||{};
      if(s.job && Date.now()-s.started<15*60000)return {running:true};
      if(hourly && s.scheduledHour>=slot)return {running:false,end};
      if(!hourly && s.started && Date.now()-s.started<60000)return {failure:'WAIT'};
      const started=Date.now();
      if(s.job)s.history=completed(s,'TIMEOUT',null,new Date(started).toISOString());
      await tx.put('state',{...s,started,scheduledHour:hourly?slot:s.scheduledHour??null,
        failure:null,job:{end,trigger,attempt:0}});
      await tx.setAlarm(started+200);
      return {running:true};
    });
  }
  async later(s,delay){
    await this.db.transaction(async tx=>{
      const current=await tx.get('state');
      if(!current?.job||current.started!==s.started)return;
      await tx.put('state',{...current,job:s.job});
      await tx.setAlarm(Date.now()+delay);
    });
  }
  async finish(s,failure,refreshed,next=null){
    await this.db.transaction(async tx=>{
      // An old alarm must not overwrite a newer sync after a long network wait.
      const current=await tx.get('state');
      if(!current?.job||current.started!==s.started)return;
      const ended=next?.syncedAt||new Date().toISOString();
      if(next)await tx.put('snapshot',next);
      await tx.put('state',{
        started:s.started,scheduledHour:s.scheduledHour??null,failure,
        syncedAt:next?.syncedAt||s.syncedAt||null,end:next?.end||s.end||null,
        history:completed(s,failure,refreshed,ended)
      });
    });
  }
  async step(){
    const s=await this.db.get('state');
    if(!s?.job)return;
    const job=s.job;
    const secret=this.env.STRIPE_READ_KEY;
    let refreshed=null;
    try{
      if(!available(this.env))throw Error('DISABLED');
      if(Date.now()-s.started>=maxDuration)throw Error('TIMEOUT');
      const window=reportWindow(new Date(s.started));
      if(window.end!==job.end)throw Error('STALE');
      if(!job.ids){
        const sql=k=>this.templates[k].replaceAll('{{END_UTC}}',window.until);
        job.ids=await this.api.startQueries(secret,{days:sql('days'),contacts:sql('contacts')});
        return this.later(s,4000);
      }
      const result=await this.api.pollQueries(secret,job.ids);
      if(Date.now()-s.started>=maxDuration)throw Error('TIMEOUT');
      if(result?.done===false){
        job.attempt++;
        return this.later(s,Math.min(20000,5000*job.attempt));
      }
      if(result?.done!==true||typeof result.refreshed!=='string'||!Number.isFinite(Date.parse(result.refreshed)))throw Error('INCOMPLETE');
      refreshed=new Date(result.refreshed).toISOString();
      if(Date.parse(refreshed)<Date.parse(window.boundary))throw Error('STALE');
      const syncedAt=new Date().toISOString();
      const next={end:job.end,...partialCoverage(window,result.refreshed),refreshed:result.refreshed,
        days:result.days,contacts:result.contacts,syncedAt};
      const previous=await this.db.get('snapshot');
      try{readyToPublish(previous,next)}
      catch(error){
        if(error.affectedDay)job.affectedDay=error.affectedDay;
        throw Error(error.message==='STALE'?'STALE':'INCOMPLETE');
      }
      await this.finish(s,null,refreshed,next);
    }catch(error){
      if(error.message==='RETRY' && job.ids && (job.retry||0)<3){
        job.retry=(job.retry||0)+1;
        return this.later(s,15000*job.retry);
      }
      // A partial result can affect either series. Retry the pair only once,
      // using the original cutoff and deadline. Never replay an ambiguous POST.
      if(error.message==='INCOMPLETE' && job.ids && !job.requeried && Date.now()+retryDelay<s.started+maxDuration){
        job.requeried=true;
        job.attempt=0;
        delete job.ids;
        return this.later(s,retryDelay);
      }
      const failure=error.message==='ACCESS'?'STRIPE_ACCESS':
        ['STALE','TIMEOUT','DISABLED','INCOMPLETE','QUERY_FAILED'].includes(error.message)?error.message:'FAILED';
      await this.finish(s,failure,refreshed);
    }
  }
}
