import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {setTimeout as wait} from 'node:timers/promises';
import {localId} from './build.mjs';
import {port} from './server.mjs';
const id=localId();
async function request(path){
  const r=await fetch('http://127.0.0.1:'+port+path,{method:'POST',headers:{Origin:'null','X-Green-Go':id},signal:AbortSignal.timeout(2000),redirect:'error'});
  if(!r.ok)throw Error('Serviciul local nu poate procesa cererea ('+r.status+').');
  return r.json();
}
export async function launch(){
  try{return await request('/status')}catch(e){if(e.cause?.code!=='ECONNREFUSED')throw e}
  const child=spawn(process.execPath,[fileURLToPath(new URL('server.mjs',import.meta.url))],{
    cwd:fileURLToPath(new URL('.',import.meta.url)),detached:true,windowsHide:true,stdio:'ignore'
  });
  child.unref();
  for(let i=0;i<30;i++){
    await wait(150);
    try{return await request('/status')}catch{}
  }
  throw Error('Serviciul local Green Go nu a pornit.');
}
try{
  const flag=process.argv[2];
  const result=flag==='--stop'?await request('/stop'):flag==='--status'?await request('/status'):await launch();
  console.log(JSON.stringify(result));
}catch(e){console.error(e.message);process.exitCode=1}
