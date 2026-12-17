// Read the local export from the authenticated dashboard. Never start a Stripe query.
import {readFileSync} from 'node:fs';
import {setTimeout as wait} from 'node:timers/promises';
import {pathToFileURL} from 'node:url';
import {current,publish} from './build.mjs';
import {readyToPublish,reportWindow,validate} from './report.mjs';
import {exclusive} from './sync.mjs';

const source=new URL('./data/Green-Go-PC.json',import.meta.url);
const hour=new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Bucharest',hour:'2-digit',hourCycle:'h23'});
const messages={
  USAGE:'Folosește --once, --scheduled sau --import.',
  ABSENT:'Lipsește data/Green-Go-PC.json. Autentifică-te în Chrome și salvează exportul dashboardului în acest fișier.',
  READ:'Nu pot citi data/Green-Go-PC.json. Verifică permisiunile fișierului.',
  INVALID:'Exportul nu a trecut validarea. Salvează din nou fișierul din dashboard.',
  STALE:'Exportul este prea vechi. Verifică în Chrome dacă dashboardul este actualizat și salvează din nou exportul.',
  BUSY:'O altă actualizare este în curs.',
  LOCAL:'Nu am putut actualiza fișierele locale.',
  INCOMPLETE:'Copia nu conține tot istoricul local.'
};
class MirrorError extends Error {
  constructor(code){super(messages[code]);this.code=code}
}

export async function mirror(mode,{
  now=Date.now,sleep=wait,read=readFileSync,stdin=()=>readFileSync(0,'utf8'),
  locked=exclusive,local=current,save=publish
}={}) {
  if(!['--scheduled','--once','--import'].includes(mode)) throw new MirrorError('USAGE');
  const scheduled=mode==='--scheduled', start=now(), h=Number(hour.format(start));
  if(scheduled && (h<12 || h>22))return {status:'SKIPPED'};
  const slot=Math.floor(start/3600000)*3600000;
  const deadline=Math.min(start+10*60000,slot+3600000);
  const {end}=reportWindow(new Date(start));

  async function attempt() {
    let copy,text;
    try {
      text=mode==='--import'?stdin():read(source,'utf8');
    } catch (e) {throw new MirrorError(e?.code==='ENOENT'?'ABSENT':'READ')}
    try {
      copy=JSON.parse(text.trim());
      validate(copy);
      if(!copy.syncedAt)throw Error();
    } catch {throw new MirrorError('INVALID')}
    const synced=Date.parse(copy.syncedAt);
    if(synced>now()+60000)throw new MirrorError('INVALID');
    // Stripe's own refresh may lag. Match the synchronization time to
    // the requested clock slot, independently of Stripe's source timestamp.
    if(scheduled && (copy.end!==end || synced<slot || synced>=slot+3600000))
      throw new MirrorError('STALE');
    try {
      return await locked(()=>{
        const old=local();
        if(old&&synced<Date.parse(old.syncedAt||old.refreshed))throw new MirrorError('STALE');
        readyToPublish(old,copy);
        const unchanged=old?.syncedAt===copy.syncedAt;
        if(!unchanged)save(copy);
        return {status:unchanged?'CURRENT':'UPDATED',syncedAt:copy.syncedAt};
      });
    } catch (e) {
      if(e instanceof MirrorError)throw e;
      throw new MirrorError(['BUSY','STALE','INCOMPLETE'].includes(e?.message)?e.message:'LOCAL');
    }
  }
  for(;;) {
    try{return await attempt()}
    catch(e){
      if(!scheduled || !['STALE','BUSY'].includes(e.code) || now()+30000>deadline)throw e;
      await sleep(30000);
      if(now()>deadline || now()>=slot+3600000)throw e;
    }
  }
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  try {
    if(process.argv.length!==3)throw new MirrorError('USAGE');
    console.log(JSON.stringify(await mirror(process.argv[2])));
  } catch(e) {
    console.error(e instanceof MirrorError?messages[e.code]:messages.LOCAL);
    process.exitCode=1;
  }
}
