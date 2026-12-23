import {strict as assert} from 'node:assert';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
const require=createRequire(import.meta.url);
const {Miniflare,convertV4MiniflareOptions=options=>options}=require(process.env.MINIFLARE_PATH||'miniflare');
const base='https://dashboard.example.invalid';
const domain='test-team.cloudflareaccess.com';
const aud='a'.repeat(64),kid='c'.repeat(64);
const alg={name:'RSASSA-PKCS1-v1_5',hash:'SHA-256',modulusLength:2048,publicExponent:Uint8Array.of(1,0,1)};
const {privateKey,publicKey}=await crypto.subtle.generateKey(alg,true,['sign','verify']);
const {n,e,kty}=await crypto.subtle.exportKey('jwk',publicKey);
const certs={keys:[{alg:'RS256',use:'sig',kid,n,e,kty}]};
const b64=obj=>Buffer.from(JSON.stringify(obj)).toString('base64url');
async function sign(changes={}){
  const iat=Math.floor(Date.now()/1000)-10;
  const claims={email:'owner@example.invalid',iss:'https://'+domain,aud:[aud],
    type:'app',sub:'test-subject',nbf:iat,iat,exp:iat+3600,...changes};
  const data=b64({alg:'RS256',kid,typ:'JWT'})+'.'+b64(claims);
  const sig=await crypto.subtle.sign(alg,privateKey,Buffer.from(data));
  return data+'.'+Buffer.from(sig).toString('base64url');
}
const path=fileURLToPath(new URL('../cloud/access.mjs',import.meta.url));
const access=readFileSync(path,'utf8');
const worker=`
  export default {
    async fetch(req,env){
      // Miniflare forwards the test dispatch over loopback. Simulate the edge Host.
      req=new Request(req);
      req.headers.set('Host',new URL(req.url).host);
      return Response.json({allowed:await authorize(req,env)});
    }
  };
`;
let calls=0;
const server=new Miniflare(convertV4MiniflareOptions({
  compatibilityDate:'2026-06-16',
  bindings:{DASHBOARD_ORIGIN:base,OWNER_EMAIL:'owner@example.invalid',ACCESS_TEAM_DOMAIN:domain,ACCESS_AUD:aud,PARTNER_EMAILS:'partner@example.invalid'},
  modules:[{type:'ESModule',path,contents:access+worker}],
  outboundService:async req=>{
    ++calls;
    assert.equal(req.url,'https://'+domain+'/cdn-cgi/access/certs');
    return Response.json(certs);
  }
}));
try{
  for(const [changes,expected] of [[{},'admin'],[{email:'partner@example.invalid'},'partner'],[{email:'other@example.invalid'},false],[{exp:1},false],[{aud:['wrong']},false]]){
    const token=await sign(changes);
    for(const url of [base+'/',base+'/api/orders','https://stripe-events.example.invalid/api/orders']){
      const response=await server.dispatchFetch(url,{headers:{'Cf-Access-Jwt-Assertion':token}});
      const text=await response.text();
      assert.equal(response.status,200,text.slice(0,200));
      const info=JSON.parse(text);
      assert.equal(info.allowed,new URL(url).origin===base?expected:false,url);
    }
  }
  assert.equal(calls,1);
  console.log('OK · Access in workerd, admin and partner roles, signature, time and audience checks');
}finally{await server.dispose()}
