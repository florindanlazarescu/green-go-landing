// Loopback only. No dashboard files, arbitrary queries, account parameters or credentials accepted.
import {createServer} from 'node:http';
import {timingSafeEqual} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {current,localId} from './build.mjs';
import {sync,locked} from './sync.mjs';
import {watchFile,unwatchFile} from 'node:fs';
import {mirror} from './mirror.mjs';

export const port=47831;
export function makeServer({refresh=sync,id=localId(),snapshot=current,busy=locked}={}){
  const key=Buffer.from(id);
  let running=false, failure=null, lastStart=0;
  const server=createServer({requestTimeout:10000,headersTimeout:5000},(req,res)=>{
    const send=(code,body={})=>{
      res.writeHead(code,{'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
      res.end(code===204?'':JSON.stringify(body));
    };
    if(req.headers.host!=='127.0.0.1:'+server.address().port||req.headers.origin!=='null'||
       !['/refresh','/status','/stop'].includes(req.url))return send(403);
    res.setHeader('Access-Control-Allow-Origin','null');
    res.setHeader('Vary','Origin');
    if(req.method==='OPTIONS'){
      res.setHeader('Access-Control-Allow-Methods','POST');
      res.setHeader('Access-Control-Allow-Headers','X-Green-Go');
      res.setHeader('Access-Control-Max-Age','600');
      return send(204);
    }
    const proof=Buffer.from(req.headers['x-green-go']||'');
    if(req.method!=='POST'||proof.length!==key.length||!timingSafeEqual(key,proof)||
       req.headers['transfer-encoding']||Number(req.headers['content-length']||0)!==0)return send(403);
    try {
      if(req.url==='/stop'){
        if(running||busy())return send(409);
        send(200,{stopped:true});server.close();return;
      }
      if(req.url==='/refresh'&&!running&&!busy()){
        if(Date.now()-lastStart<15000)return send(429,{failure:'WAIT'});
        running=true;failure=null;lastStart=Date.now();
        Promise.resolve().then(refresh).catch(e=>{
          failure=['STALE','INCOMPLETE','BUSY','CODEX_MISSING','TIMEOUT','QUERY_FAILED'].includes(e.message)?e.message:
            /STRIPE|ACCOUNT|APPROVAL|RPC_|CODEX/.test(e.message)?'ACCESS':'VALIDATION';
        }).finally(()=>{running=false});
      }
      const {syncedAt,end}=snapshot()||{};
      send(200,{running:running||busy(),failure,syncedAt:syncedAt||null,end});
    }catch{send(500,{failure:'LOCAL'})}
  });
  return server;
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  const server=makeServer();
  server.on('error',()=>{process.exitCode=1});
  const file=new URL('data/Green-Go-PC.json',import.meta.url);
  const receive=()=>mirror('--once').catch(e=>{
    if(e.code==='BUSY'&&server.listening)setTimeout(receive,15000).unref();
  });
  server.listen(port,'127.0.0.1',()=>{
    watchFile(file,{interval:5000,persistent:false},receive);
    receive();
  });
  server.once('close',()=>unwatchFile(file,receive));
}
