import {strict as assert} from 'node:assert';
import {test} from 'node:test';
import {authorize} from '../cloud/access.mjs';

const env = {PARTNER_EMAILS:'owner@example.invalid',ACCESS_TEAM_DOMAIN: 'sample-tenant.cloudflareaccess.com', ACCESS_AUD: 'a'.repeat(64)};
const issuer = 'https://' + env.ACCESS_TEAM_DOMAIN;
const dashboard = 'https://dashboard.example.invalid';
const email = 'owner@example.invalid';
const now = 1_800_000_000;
const algorithm = {name:'RSASSA-PKCS1-v1_5', hash:'SHA-256', modulusLength:2048, publicExponent:Uint8Array.of(1,0,1)};
const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
async function keypair(kid) {
  const pair = await crypto.subtle.generateKey(algorithm, true, ['sign','verify']);
  const jwk = {...await crypto.subtle.exportKey('jwk', pair.publicKey), kid, use:'sig'};
  async function sign(changes={}, header={}) {
    const data = encode({alg:'RS256',typ:'JWT',kid,...header}) + '.' + encode({
      iss:issuer, aud:[env.ACCESS_AUD], exp:now+3600, iat:now-5, nbf:now-5,
      email, type:'app', sub:'test-user', ...changes
    });
    const signature = await crypto.subtle.sign(algorithm, pair.privateKey, Buffer.from(data));
    return data + '.' + Buffer.from(signature).toString('base64url');
  }
  return {jwk,sign};
}

function request(token, url=dashboard, headers={}) {
  const h = new Headers(headers);
  if(token) h.set('Cf-Access-Jwt-Assertion',token);
  return new Request(url, {headers:h});
}

test('Cloudflare Access roles, offline', async t=>{
  const current = await keypair('current'), next = await keypair('next');
  let published = [current.jwk], unavailable = false, calls = 0, clock = now;
  t.mock.method(Date,'now',()=>clock*1000);
  t.mock.method(globalThis,'fetch',async (url,options)=>{
    calls++;
    assert.equal(url,issuer+'/cdn-cgi/access/certs');
    assert.equal(options.redirect,'manual');
    if(unavailable)throw Error('offline');
    return Response.json({keys:published});
  });
  const token = await current.sign();
  const allowed = (jwt,config=env)=>authorize(request(jwt),config);
  await t.test('reject insecure URLs, missing settings, malformed or unsigned input without a key lookup',async ()=>{
    for (const url of [dashboard.replace('https','http'),'http://preview.workers.dev']) {
      assert.equal(await authorize(request(token,url),env),false);
    }
    assert.equal(await authorize(request(token,dashboard,{Host:'untrusted.invalid'}),env),false);
    assert.equal(await authorize(request(null,dashboard,{
      Cookie:'CF_Authorization='+token, 'Cf-Access-Authenticated-User-Email':email
    }),env),false);
    for (const setting of [{},{ACCESS_AUD:'x'}, {...env,ACCESS_AUD:''},
      {...env,ACCESS_TEAM_DOMAIN:env.ACCESS_TEAM_DOMAIN+'.invalid'}, {...env,ACCESS_TEAM_DOMAIN:'https://'+env.ACCESS_TEAM_DOMAIN},
      {...env,ACCESS_TEAM_DOMAIN:'not-allowed@'+env.ACCESS_TEAM_DOMAIN}]) {
      assert.equal(await allowed(token,setting),false);
    }
    for (const input of ['', 'nonsense', 'a.b.c', token+', '+token, token+'.more', 'Z'.repeat(16385),
      await current.sign({},{alg:'none'}), await current.sign({},{alg:'HS256'}),
      await current.sign({},{kid:undefined}),await current.sign({},{crit:['unknown']})]) {
      assert.equal(await allowed(input),false);
    }
    assert.equal(calls,0);
  });
  await t.test('a listed address gets admin access on any HTTPS host',async ()=>{
    assert.equal(await allowed(token),'admin');
    assert.equal(await allowed(token,{...env,PARTNER_EMAILS:undefined}),false);
    assert.equal(await authorize(request(token,'https://greengo-dashboard.example.workers.dev'),env),'admin');
    assert.equal(await allowed(await current.sign({aud:env.ACCESS_AUD})),'admin');
    assert.equal(await allowed(await current.sign({aud:['another',env.ACCESS_AUD]})),'admin');
    for (const claim of [{iss:'https://another.cloudflareaccess.com'}, {iss:issuer+'/'}, {type:'org'},
      {email:'other@example.com'}, {email:email+'.invalid'}, {email:undefined}, {sub:''}, {sub:undefined},
      {aud:'another'}, {aud:undefined}, {aud:[42,env.ACCESS_AUD]}, {exp:now}, {exp:undefined},
      {exp:String(now+5)}, {nbf:now+1}, {nbf:undefined}, {iat:now+1}]) {
      assert.equal(await allowed(await current.sign(claim)),false,JSON.stringify(claim));
    }
    assert.equal(calls,1);
  });
  await t.test('admin access needs an explicit signed address and is revocable',async ()=>{
    const address='partner@example.invalid';
    const config={...env,PARTNER_EMAILS:'first@example.invalid, '+address};
    const partner=await current.sign({email:address,role:'admin'});
    assert.equal(await allowed(partner),false);
    assert.equal(await allowed(partner,config),'admin');
    assert.equal(await allowed(await current.sign({email:'Partner@example.invalid'}),config),'admin');
    assert.equal(await allowed(partner,{...env,PARTNER_EMAILS:'Partner@example.invalid'}),'admin');
    assert.equal(await allowed(token,config),false);
    assert.equal(await allowed(token,{...config,PARTNER_EMAILS:config.PARTNER_EMAILS+', '+email}),'admin');
    assert.equal(await allowed(partner,{...env,PARTNER_EMAILS:''}),false);
    assert.equal(await allowed(partner,{...env,PARTNER_EMAILS:'*@example.invalid'}),false);
    assert.equal(await allowed(await current.sign({email:address+'.other'}),config),false);
    assert.equal(await allowed(await current.sign({email:address,exp:now-1}),config),false);
    assert.equal(await allowed(await current.sign({email:address,aud:'wrong'}),config),false);
  });
  await t.test('verify signatures and handle signing key rotation',async ()=>{
    const tampered = token.split('.');
    tampered[1]=encode({...JSON.parse(Buffer.from(tampered[1],'base64url')),exp:now+7200});
    assert.equal(await allowed(tampered.join('.')),false);
    assert.equal(await allowed(await next.sign({},{kid:current.jwk.kid})),false);
    assert.equal(await allowed(await next.sign()),false);
    clock+=20;
    published=[current.jwk,next.jwk];
    assert.equal(await allowed(await next.sign()),'admin');
    assert.equal(await allowed(token),'admin');
    clock+=301;
    published=[next.jwk];
    assert.equal(await allowed(token),false);
    assert.equal(await allowed(await next.sign()),'admin');
    clock+=301;
    unavailable=true;
    assert.equal(await allowed(await next.sign()),false);
    assert.equal(calls,4);
  });
});
