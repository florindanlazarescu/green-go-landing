// Public Codex app-server protocol, over a private stdio pipe only. No chat turn or API key.
import {spawn,execFileSync} from 'node:child_process';
import {createInterface} from 'node:readline';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {join,isAbsolute} from 'node:path';
import {existsSync} from 'node:fs';
const root=fileURLToPath(new URL('.',import.meta.url));
function executable(){
  if(process.platform!=='win32')return 'codex';
  let folder;
  try {
    folder=execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command','(Get-AppxPackage -Name OpenAI.Codex | Select-Object -First 1).InstallLocation'],{windowsHide:true,timeout:15000,encoding:'utf8',stdio:['ignore','pipe','ignore']}).trim();
  } catch {}
  if(folder && isAbsolute(folder)){
    const exe=join(folder,'app','resources','codex.exe');
    if(existsSync(exe))return exe;
  }
  for(const dir of (process.env.PATH||'').split(';')) {
    if(isAbsolute(dir)&&existsSync(join(dir,'codex.exe')))return join(dir,'codex.exe');
  }
  throw Error('CODEX_MISSING');
}
function pipe(){
  const proc=spawn(executable(),['app-server','--stdio'],{cwd:root,stdio:['pipe','pipe','ignore'],windowsHide:true});
  const waiting=new Map();
  let seq=0,stopped=false;
  function end(reason){
    if(stopped)return;
    stopped=true;
    for(const entry of waiting.values()){clearTimeout(entry.timer);entry.reject(Error(reason))}
    waiting.clear();
    proc.stdin.end();
    if(proc.exitCode===null)proc.kill();
  }
  proc.on('error',()=>end('CODEX_MISSING'));
  proc.stdin.on('error',()=>end('CODEX_CLOSED'));
  proc.on('exit',()=>end('CODEX_CLOSED'));
  const send = msg=>proc.stdin.write(JSON.stringify(msg)+'\n');
  createInterface({input:proc.stdout,crlfDelay:Infinity}).on('line',line=>{
    let msg;try{msg=JSON.parse(line)}catch{return}
    if(msg.method){
      // Never answer a permission prompt or OAuth request on behalf of the user.
      if(msg.id!=null)end('APPROVAL_REQUIRED');
      return;
    }
    const p=waiting.get(msg.id);
    if(!p)return;
    waiting.delete(msg.id);clearTimeout(p.timer);
    if(msg.error)p.reject(Error('RPC_'+p.method+'_'+msg.error.code)); else p.resolve(msg.result);
  });
  const call=(method,params)=>new Promise((resolve,reject)=>{
    if(stopped)return reject(Error('CODEX_CLOSED'));
    const id=++seq,timer=setTimeout(()=>end('CODEX_TIMEOUT'),75000);
    waiting.set(id,{resolve,reject,timer,method});send({id,method,params});
  });
  return {call,send,close:()=>end('CODEX_CLOSED')};
}
export async function connect(){
  const rpc=pipe();
  try {
    await rpc.call('initialize',{clientInfo:{name:'green_go_dashboard',title:'Green Go Delivery',version:'1.0.0'}});
    rpc.send({method:'initialized',params:{}});
    const {thread}=await rpc.call('thread/start',{cwd:root,sandbox:'read-only',ephemeral:true});
    const threadId=thread.id;
    const server='codex_apps';
    let tools=[];
    for(let i=0;i<5;i++){
      const res=await rpc.call('mcpServerStatus/list',{threadId,serverName:server,detail:'toolsAndAuthOnly'});
      const reg=res.data.find(s=>s.name===server);
      tools=Object.keys(reg?.tools||{}).filter(k=>k.includes('stripe'));
      if(tools.length)break;
      await new Promise(resolve=>setTimeout(resolve,2000));
    }
    if(process.argv.includes('--list'))console.log(tools);
    const find=name=>tools.find(k=>k==='stripe.'+name||k==='stripe_'+name||k==='stripe__'+name||k==='mcp__codex_apps__stripe_'+name);
    const list=find('list_available_accounts_or_orgs'),query=find('stripe_analytics');
    if(!list||!query)throw Error(tools.length?'TOOL_NAMES':'STRIPE_MISSING');
    async function run(tool,args) {
      const r=await rpc.call('mcpServer/tool/call',{threadId,server,tool,arguments:args});
      if(r.isError)throw Error('STRIPE_ERROR');
      let body=r.structuredContent;
      if(!body){try{body=JSON.parse(r.content.find(c=>c.type==='text').text)}catch{throw Error('STRIPE_RESPONSE')}}
      return body;
    }
    const available=await run(list,{});
    const accounts=available?.accounts?.filter(a=>a.livemode===true&&a.name==='GREEN GO DELIVERY S.R.L.');
    if(accounts?.length!==1)throw Error('ACCOUNT');
    const stripe_context=accounts[0].stripe_context;
    return {
      close:rpc.close,
      async analytics(intent,params) {
        if(!['execute_query_run','retrieve_query_run'].includes(intent))throw Error('INTENT');
        const result=await run(query,{stripe_context,livemode:true,intent,params});
        if(!result?.result?.livemode)throw Error('STRIPE_RESPONSE');
        return result.result;
      }
    };
  } catch(e){rpc.close();throw e}
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  try{const c=await connect();console.log('Stripe Green Go Live OK');c.close()}
  catch(e){console.error(e.message);process.exitCode=1}
}
