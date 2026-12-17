// Cloudflare Access is the outer login gate. Validate the signed identity again
// before serving any part of the private Worker, including its static assets.
const teamHost = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.cloudflareaccess\.com$/;
const algorithm = {name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256'};
const utf8 = new TextDecoder('utf-8', {fatal: true});

// Only the signed identity can select a role. No domain, wildcard or alias expansion.
function roleFor(email,partners,owner) {
  if(typeof email!=='string' || !/^[^\s,*@]+@[^\s,*@]+$/.test(email))return false;
  if(email===owner)return 'admin';
  if(typeof partners!=='string')return false;
  return partners.split(',').some(address=>address.trim().toLowerCase()===email.toLowerCase())?'partner':false;
}

function decode(segment) {
  const raw = atob(segment.replaceAll('-', '+').replaceAll('_', '/'));
  const encoded = btoa(raw).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
  if (encoded !== segment) throw Error('Invalid JWT encoding');
  return Uint8Array.from(raw, ch => ch.charCodeAt(0));
}

// Retain only public signing keys. No requests, JWTs or user sessions are cached.
let jwks;
async function signingKey(issuer, kid) {
  const now = Date.now();
  const cached = jwks?.issuer === issuer ? jwks : null;
  const age = cached ? now - cached.fetchedAt : Infinity;
  let key = cached?.keys.find(k => k.kid === kid);
  if (age >= 300_000 || (!key && age >= 15_000)) {
    const response = await fetch(issuer + '/cdn-cgi/access/certs', {
      redirect: 'manual', signal: AbortSignal.timeout(5000)
    });
    if (!response.ok || response.redirected) return null;
    const {keys} = await response.json();
    if (!Array.isArray(keys) || !keys.length) return null;
    key = keys.find(k => k.kid === kid);
    jwks = {issuer, keys, fetchedAt: now};
  }
  if (key?.kty !== 'RSA' || key.alg !== 'RS256' || key.use !== 'sig') return null;
  const publicKey = await crypto.subtle.importKey('jwk', key, algorithm, false, ['verify']);
  return publicKey.algorithm.modulusLength >= 2048 ? publicKey : null;
}

export async function authorize(request, env) {
  try {
    const url = new URL(request.url);
    const origin=env.DASHBOARD_ORIGIN;
    if(url.protocol!=='https:'||typeof env.OWNER_EMAIL!=='string'||!/^[^\s,*@]+@[^\s,*@]+$/.test(env.OWNER_EMAIL))return false;
    if (url.origin !== origin || url.username || url.password) return false;
    const host = request.headers.get('Host');
    if (host !== null && host.toLowerCase() !== url.host) return false;
    const {ACCESS_TEAM_DOMAIN: team, ACCESS_AUD: aud} = env;
    if (typeof team !== 'string' || !teamHost.test(team) ||
        typeof aud !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(aud)) return false;
    const issuer = 'https://' + team;
    const token = request.headers.get('Cf-Access-Jwt-Assertion');
    if (!token || token.length > 16384) return false;
    const parts = token.split('.');
    if (parts.length !== 3 || parts.some(p => !/^[A-Za-z0-9_-]+$/.test(p))) return false;
    const [header, payload, signature] = parts;
    const h = JSON.parse(utf8.decode(decode(header)));
    if (h.alg !== 'RS256' || (h.typ !== undefined && h.typ !== 'JWT') ||
        h.crit !== undefined || h.b64 !== undefined ||
        typeof h.kid !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(h.kid)) return false;
    const key = await signingKey(issuer, h.kid);
    if (!key || !await crypto.subtle.verify(algorithm, key, decode(signature),
      new TextEncoder().encode(header + '.' + payload))) return false;

    const p = JSON.parse(utf8.decode(decode(payload)));
    const audiences = Array.isArray(p.aud) ? p.aud : [p.aud];
    const now = Math.floor(Date.now() / 1000);
    const valid = p.iss === issuer && p.type === 'app' &&
      typeof p.sub === 'string' && p.sub.length > 0 &&
      audiences.every(a => typeof a === 'string') && audiences.includes(aud) &&
      Number.isSafeInteger(p.exp) && p.exp > now &&
      Number.isSafeInteger(p.nbf) && p.nbf <= now &&
      Number.isSafeInteger(p.iat) && p.iat <= now;
    return valid && roleFor(p.email,env.PARTNER_EMAILS,env.OWNER_EMAIL);
  } catch {
    // Missing configuration, bad tokens and certificate failures all deny access.
    return false;
  }
}
