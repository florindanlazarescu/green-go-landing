// Admin session for the GreenGO backend. The JWT lives only in this Durable
// Object's memory; it is never persisted, logged or returned to the browser.
const loginUrl='https://app.green-go.ro/api/users/login';
const margin=5*60000,backoff=60000;
const jwtShape=/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
const filled=value=>typeof value==='string'&&value.trim()!=='';

export function adminEnabled(env){
  return filled(env?.GREENGO_ADMIN_EMAIL)&&filled(env?.GREENGO_ADMIN_PASSWORD);
}

function payloadExpiry(token){
  try{
    const part=token.split('.')[1].replace(/-/g,'+').replace(/_/g,'/');
    const exp=JSON.parse(atob(part+'='.repeat((4-part.length%4)%4)))?.exp;
    return Number.isSafeInteger(exp)&&exp>0?exp*1000:null;
  }catch{return null}
}

function expiry(data,token){
  const declared=data?.userToken?.expires;
  const times=[Number.isSafeInteger(declared)&&declared>0?declared*1000:null,payloadExpiry(token)]
    .filter(time=>time!==null);
  return times.length?Math.min(...times):null;
}

// Only the reason is logged, never the credentials or the token. Visible in the Worker's real-time logs.
function failed(reason){
  console.warn('GreenGO admin login failed: '+reason);
  return null;
}

export function createBackendAuth(env,options={}){
  const send=(...args)=>(options.fetch??globalThis.fetch)(...args);
  const now=()=>(options.now??Date.now)();
  let jwt=null,refreshAt=0,pending=null,blockedUntil=0;

  async function login(){
    let res;
    try{
      res=await send(loginUrl,{
        method:'POST',redirect:'manual',cache:'no-store',signal:AbortSignal.timeout(5000),
        headers:{Accept:'application/json','Content-Type':'application/json'},
        body:JSON.stringify({email:env.GREENGO_ADMIN_EMAIL,password:env.GREENGO_ADMIN_PASSWORD})
      });
      if(res.status!==200||res.redirected||
        !/^application\/json(?:\s*;|$)/i.test(res.headers.get('content-type')||''))return failed('HTTP '+res.status);
      const data=await res.json();
      res=null;
      // The backend returns the session JWT in userToken.token; the top-level token is empty.
      const token=data?.userToken?.token;
      if(data?.action!=='authenticated'||typeof token!=='string'||!jwtShape.test(token))
        return failed('unexpected response, action '+JSON.stringify(String(data?.action).slice(0,32)));
      const expiresAt=expiry(data,token);
      if(expiresAt===null||expiresAt<=now()+margin)return failed('missing or near expiry');
      jwt=token;
      refreshAt=expiresAt-margin;
      return jwt;
    }catch(error){
      return failed(error?.name||'request error');
    }finally{
      await res?.body?.cancel().catch(()=>{});
      if(!jwt)blockedUntil=now()+backoff;
      pending=null;
    }
  }

  function token(){
    if(!adminEnabled(env))return null;
    if(jwt&&now()<refreshAt)return jwt;
    if(pending)return pending;
    if(now()<blockedUntil)return null;
    jwt=null;
    pending=login();
    return pending;
  }

  async function rejected(res,used){
    await res.body?.cancel().catch(()=>{});
    if(jwt===used)jwt=null;
  }

  // Resolves to null when no admin session can be obtained. Only the feed
  // request's own network errors reject.
  async function authorizedFetch(url,init={}){
    const hadCached=Boolean(jwt)&&now()<refreshAt;
    const attempt=async t=>send(url,{...init,headers:{...init.headers,Authorization:'Bearer '+t}});
    const first=await token();
    if(!first)return null;
    const res=await attempt(first);
    if(res.status!==401)return res;
    await rejected(res,first);
    if(!hadCached){
      blockedUntil=now()+backoff;
      return null;
    }
    const second=await token();
    if(!second)return null;
    const retry=await attempt(second);
    if(retry.status!==401)return retry;
    await rejected(retry,second);
    blockedUntil=now()+backoff;
    return null;
  }

  return {authorizedFetch};
}
