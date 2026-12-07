/**
 * Cloudflare Worker entry point.
 *
 * 1) Serves static assets from the repo root (via the ASSETS binding) and
 *    replaces every occurrence of the production backend origin with the
 *    environment-specific APP_BASE_URL before returning HTML or JS responses.
 *
 *    Production  → APP_BASE_URL = https://app.green-go.ro
 *    Staging     → APP_BASE_URL = https://delivery-staging.green-go.ro
 *
 * 2) Waitlist for the launch teaser page (/lansare):
 *    POST /api/waitlist              – stores signups and notifies info@green-go.ro
 *    GET  /api/waitlist/subscribers – protected, paginated campaign list
 *    GET  /api/waitlist/export      – protected CSV export
 *
 *    Uses APP_BASE_URL for the same /api/email endpoint as the main contact form.
 *      D1 binding        DB              (required signup storage)
 *      secret            EXPORT_KEY      (administration and CSV export)
 *    Optional subscriber confirmation:
 *      secret            RESEND_API_KEY  (auto-reply via Resend)
 *      var               MAIL_FROM       e.g. "GreenGO <salut@green-go.ro>"
 *      var               MAIL_REPLY_TO   e.g. "info@green-go.ro"
 */

const JSON_HEADERS = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' };

function json(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: JSON_HEADERS });
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function cleanPhone(value) {
  const raw = String(value || '').replace(/[^\d+]/g, '');
  if (!raw) return '';
  const digits = raw.replace(/\D/g, '');
  if (digits.length < 8 || digits.length > 15) return null;
  return raw.slice(0, 20);
}

async function ensureTable(db) {
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS waitlist (
         id INTEGER PRIMARY KEY AUTOINCREMENT,
         email TEXT NOT NULL UNIQUE,
         phone TEXT,
         consent_at TEXT NOT NULL,
         source TEXT,
         country TEXT,
         created_at TEXT NOT NULL DEFAULT (datetime('now'))
       )`
    )
    .run();
}

function welcomeEmail() {
  const whatsapp = 'https://chat.whatsapp.com/EdRMVjhPgU95lKDiJLzgzs';
  const share = 'https://www.green-go.ro/lansare/?utm_source=email&utm_medium=welcome&utm_campaign=prelansare';
  const html = `<!doctype html><html lang="ro"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Ești pe lista GreenGO</title></head>
<body style="margin:0;padding:0;background:#f3f8f3;font-family:Arial,Helvetica,sans-serif;color:#34463c;">
<div style="display:none;max-height:0;overflow:hidden;">Te anunțăm prin e-mail imediat ce aplicația devine disponibilă. Livrare gratuită la orice comandă până la finalul anului.</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f8f3;padding:32px 12px;"><tr><td align="center">
<table role="presentation" width="560" cellpadding="0" cellspacing="0" style="width:100%;max-width:560px;background:#ffffff;border:1px solid #e2ebe4;border-radius:18px;">
<tr><td style="padding:28px 32px 0;"><img src="https://www.green-go.ro/poze/optimized/greengo-logo-mark.png" width="66" height="60" alt="GreenGO" style="display:block;border:0;"></td></tr>
<tr><td style="padding:22px 32px 0;font-size:28px;line-height:1.2;font-weight:800;color:#10221a;">Ești pe lista GreenGO! 💚</td></tr>
<tr><td style="padding:14px 32px 0;font-size:16px;line-height:1.6;">Îți mulțumim pentru înscriere!</td></tr>
<tr><td style="padding:10px 32px 0;font-size:16px;line-height:1.6;">Te vom anunța prin e-mail imediat ce aplicația devine disponibilă, pentru a putea instala GreenGO și plasa prima comandă de la restaurantele din Greenfield.</td></tr>
<tr><td style="padding:22px 32px 0;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#0c2b18;border-radius:14px;"><tr><td style="padding:18px 20px;">
    <div style="font-size:11px;font-weight:700;letter-spacing:2px;text-transform:uppercase;color:#9be8a6;">Oferta de lansare</div>
    <div style="font-size:22px;font-weight:800;color:#ffffff;margin-top:4px;">Livrare GRATUITĂ</div>
    <div style="font-size:14px;line-height:1.5;color:#d3e6d8;margin-top:4px;">La orice comandă, de la lansarea oficială până la 31 decembrie 2026, inclusiv.</div>
  </td></tr></table>
</td></tr>
<tr><td style="padding:24px 32px 0;font-size:16px;line-height:1.6;font-weight:700;color:#10221a;">Până atunci, rămâi aproape de noi și pe WhatsApp.</td></tr>
<tr><td style="padding:6px 32px 0;font-size:15px;line-height:1.6;">În comunitatea oficială GreenGO afli noutățile, ofertele și restaurantele noi, și ne poți scrie direct sugestiile tale.</td></tr>
<tr><td style="padding:16px 32px 0;"><a href="${whatsapp}" style="display:inline-block;background:#25d366;color:#0b3d23;font-weight:700;text-decoration:none;padding:14px 24px;border-radius:12px;font-size:16px;">Alătură-te comunității GreenGO</a></td></tr>
<tr><td style="padding:22px 32px 0;font-size:15px;line-height:1.6;">Știi pe cineva din Greenfield căruia i-ar plăcea? <a href="${share}" style="color:#157020;font-weight:700;">Spune-i și unui vecin</a>.</td></tr>
<tr><td style="padding:28px 32px 0;"><div style="border-top:1px solid #e2ebe4;"></div></td></tr>
<tr><td style="padding:16px 32px 0;font-size:14px;line-height:1.5;font-weight:700;color:#10221a;">Comanzi din cartier. Primești acasă.<br><span style="color:#157020;">Din cartier, pentru cartier.</span></td></tr>
<tr><td style="padding:14px 32px 0;font-size:13px;line-height:1.6;"><a href="https://www.facebook.com/greengoromania" style="color:#157020;text-decoration:none;">Facebook</a> &nbsp;·&nbsp; <a href="https://www.instagram.com/greengoromania" style="color:#157020;text-decoration:none;">Instagram</a> &nbsp;·&nbsp; <a href="https://www.tiktok.com/@greengoromania" style="color:#157020;text-decoration:none;">TikTok</a> &nbsp;·&nbsp; @greengoromania</td></tr>
<tr><td style="padding:16px 32px 28px;font-size:12px;line-height:1.5;color:#5d6f64;">Ai primit acest mesaj pentru că te-ai înscris pe lista de prelansare GreenGO, pe green-go.ro. Dacă nu ai fost tu sau nu mai vrei să primești e-mailul de lansare, răspunde la acest mesaj și te ștergem din listă. Detalii în <a href="https://www.green-go.ro/Legal/Politica%20de%20Confidentialitate%20Green%20GO%20Delivery.html" style="color:#5d6f64;">Politica de confidențialitate</a>.</td></tr>
</table></td></tr></table></body></html>`;
  const text =
    'Ești pe lista GreenGO! 💚\n\n' +
    'Îți mulțumim pentru înscriere!\n\n' +
    'Te vom anunța prin e-mail imediat ce aplicația devine disponibilă, pentru a putea instala GreenGO și plasa prima comandă de la restaurantele din Greenfield.\n\n' +
    'OFERTA DE LANSARE: livrare GRATUITĂ la orice comandă, de la lansarea oficială până la 31 decembrie 2026, inclusiv.\n\n' +
    `Până atunci, rămâi aproape de noi și pe WhatsApp: ${whatsapp}\n\n` +
    `Spune-i și unui vecin: ${share}\n\n` +
    'Comanzi din cartier. Primești acasă. Din cartier, pentru cartier.\n' +
    'Facebook, Instagram și TikTok: @greengoromania\n\n' +
    'Ai primit acest mesaj pentru că te-ai înscris pe lista de prelansare GreenGO. Dacă nu ai fost tu sau nu mai vrei să primești e-mailul de lansare, răspunde la acest mesaj și te ștergem din listă.';
  return { subject: 'Ești pe lista GreenGO 💚', html, text };
}

async function sendWelcome(env, to) {
  if (!env.RESEND_API_KEY || !env.MAIL_FROM) return false;
  const { subject, html, text } = welcomeEmail();
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      from: env.MAIL_FROM,
      to: [to],
      subject,
      html,
      text,
      ...(env.MAIL_REPLY_TO ? { reply_to: env.MAIL_REPLY_TO } : {}),
    }),
  });
  return res.ok;
}

async function notifyLaunchSignup(env, email, phone, source) {
  const url = new URL('/api/email', env.APP_BASE_URL);
  url.search = new URLSearchParams({
    subject: 'Înscriere lansare GreenGO',
    company: 'Vizitator pagină lansare',
    email,
    phone: phone || 'Nespecificat',
    city: 'Greenfield',
    message: [
      'Doresc să fiu anunțat la lansarea GreenGO în Greenfield.',
      'Am acceptat să fiu contactat prin email și, dacă am completat telefonul, prin mesaj.',
      `Sursă: /lansare/${source ? `?${source}` : ''}`,
    ].join('\n'),
  }).toString();

  const response = await fetch(url, {
    method: 'GET',
    cache: 'no-store',
    // Workers support manual/follow; response.ok below also rejects redirects.
    redirect: 'manual',
    signal: AbortSignal.timeout(15000),
  });
  return response.ok;
}

async function handleSignup(request, env, ctx) {
  // Accept only same-origin browser requests.
  const origin = request.headers.get('origin');
  if (origin && new URL(origin).host !== new URL(request.url).host) {
    return json({ ok: false, error: 'origin' }, 403);
  }

  let data;
  try {
    data = await request.json();
  } catch {
    return json({ ok: false, error: 'bad_request' }, 400);
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return json({ ok: false, error: 'bad_request' }, 400);
  }
  if (data.website) return json({ ok: true, emailed: false });

  const email = String(data.email || '').trim().toLowerCase().slice(0, 254);
  if (!EMAIL_RE.test(email)) return json({ ok: false, error: 'email' }, 400);
  const phone = cleanPhone(data.phone);
  if (phone === null) return json({ ok: false, error: 'phone' }, 400);
  if (data.consent !== true) return json({ ok: false, error: 'consent' }, 400);

  const source = String(data.source || '').slice(0, 200);
  const country = request.cf && request.cf.country ? String(request.cf.country) : '';

  if (!env.APP_BASE_URL || !env.DB) return json({ ok: false, error: 'unavailable' }, 503);
  let inserted;
  try {
    await ensureTable(env.DB);
    const result = await env.DB
      .prepare('INSERT OR IGNORE INTO waitlist (email, phone, consent_at, source, country) VALUES (?1, ?2, ?3, ?4, ?5)')
      .bind(email, phone || null, new Date().toISOString(), source, country)
      .run();
    inserted = (result.meta && result.meta.changes) > 0;
  } catch {
    console.error('Could not save launch signup to the waitlist database.');
    return json({ ok: false, error: 'storage' }, 503);
  }

  try {
    const notified = await notifyLaunchSignup(env, email, phone, source);
    if (!notified) return json({ ok: false, error: 'notification' }, 502);
  } catch {
    return json({ ok: false, error: 'notification' }, 502);
  }

  let emailed = false;
  if (inserted && env.RESEND_API_KEY && env.MAIL_FROM) {
    // Reply is sent in the background; the visitor does not wait for it.
    ctx.waitUntil(sendWelcome(env, email).catch(() => false));
    emailed = true;
  }
  return json({ ok: true, emailed, duplicate: !inserted });
}

function csvCell(value) {
  let s = String(value ?? '');
  if (/^[=@\t\r]/.test(s) || (/^[+-]/.test(s) && !/^\+?\d[\d ]*$/.test(s))) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}

async function waitlistAccessError(request, env) {
  if (!env.DB || !env.EXPORT_KEY) return json({ ok: false, error: 'unavailable' }, 503);
  const authorization = request.headers.get('authorization') || '';
  const bearer = authorization.match(/^Bearer (.+)$/i);
  const key = bearer ? bearer[1] : new URL(request.url).searchParams.get('key') || '';
  if (!key || key.length > 4096) return json({ ok: false, error: 'unauthorized' }, 401);
  const enc = new TextEncoder();
  const [a, b] = await Promise.all([
    crypto.subtle.digest('SHA-256', enc.encode(key)),
    crypto.subtle.digest('SHA-256', enc.encode(env.EXPORT_KEY)),
  ]);
  const x = new Uint8Array(a);
  const y = new Uint8Array(b);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff !== 0 ? json({ ok: false, error: 'unauthorized' }, 401) : null;
}

function waitlistSearch(url) {
  const query = (url.searchParams.get('q') || '').trim().toLowerCase().slice(0, 200);
  return {
    where: query
      ? " WHERE instr(lower(email), ?1) > 0 OR instr(COALESCE(phone, ''), ?1) > 0 OR instr(lower(COALESCE(source, '')), ?1) > 0"
      : '',
    args: query ? [query] : [],
  };
}

async function handleSubscribers(request, env) {
  const accessError = await waitlistAccessError(request, env);
  if (accessError) return accessError;
  const url = new URL(request.url);
  const requestedPage = Number(url.searchParams.get('page') || 1);
  if (!Number.isSafeInteger(requestedPage) || requestedPage < 1) {
    return json({ ok: false, error: 'page' }, 400);
  }
  const pageSize = 50;
  const { where, args } = waitlistSearch(url);
  try {
    await ensureTable(env.DB);
    const { total } = await env.DB.prepare(`SELECT COUNT(*) AS total FROM waitlist${where}`).bind(...args).first();
    const page = Math.min(requestedPage, Math.max(1, Math.ceil(total / pageSize)));
    const { results } = await env.DB
      .prepare(`SELECT email, phone, created_at, consent_at, source, country FROM waitlist${where} ORDER BY id DESC LIMIT ?${args.length + 1} OFFSET ?${args.length + 2}`)
      .bind(...args, pageSize, (page - 1) * pageSize)
      .all();
    return json({ ok: true, items: results, total, page, pageSize });
  } catch {
    return json({ ok: false, error: 'storage' }, 503);
  }
}

async function handleExport(request, env) {
  const accessError = await waitlistAccessError(request, env);
  if (accessError) return accessError;
  const { where, args } = waitlistSearch(new URL(request.url));

  let results;
  try {
    await ensureTable(env.DB);
    ({ results } = await env.DB
      .prepare(`SELECT email, phone, created_at, consent_at, source, country FROM waitlist${where} ORDER BY id`)
      .bind(...args)
      .all());
  } catch {
    return json({ ok: false, error: 'storage' }, 503);
  }
  const lines = ['email,telefon,data_inscrierii,data_acord,sursa,tara'];
  for (const r of results) {
    lines.push([r.email, r.phone, r.created_at, r.consent_at, r.source, r.country].map(csvCell).join(','));
  }
  return new Response('﻿' + lines.join('\r\n') + '\r\n', {
    headers: {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': 'attachment; filename="greengo-lista-lansare.csv"',
      'cache-control': 'no-store',
      'x-robots-tag': 'noindex',
    },
  });
}

/**
 * Până la lansarea oficială, pagina principală trimite vizitatorii pe /lansare/.
 * LAUNCH_AT (în wrangler.toml) este momentul lansării; după el, redirectul se oprește singur.
 * Redirect temporar (302), ca Google să păstreze pagina principală.
 * Parametrii (UTM) se păstrează. Echipa poate vedea pagina principală cu ?preview.
 */
function launchRedirect(request, env, url) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return null;
  if (url.pathname !== '/' && url.pathname !== '/index.html') return null;
  if (url.searchParams.has('preview')) return null;
  const launchAt = Date.parse(env.LAUNCH_AT || '');
  if (!Number.isFinite(launchAt) || Date.now() >= launchAt) return null;
  const target = new URL('/lansare/', url);
  target.search = url.search;
  return new Response(null, {
    status: 302,
    headers: { location: target.toString(), 'cache-control': 'no-store' },
  });
}

/**
 * ── Linkuri QR GreenGO ────────────────────────────────────────────────────────
 * Linkul scurt de pe codul QR: green-go.ro/qr/<slug>  → redirect 302 către destinație.
 * Destinația se poate schimba oricând din panou (green-go.ro/qr-admin/), fără să reprinți codurile.
 * Slugul nu se mai schimbă după creare. Fiecare scanare e numărată în D1 (qr_scans).
 *
 * API (cheia = EXPORT_KEY, ca la waitlist; header "Authorization: Bearer <cheie>"):
 *   GET   /api/qr/links                lista + scanări (total, 24h, 7 zile, ultima)
 *   POST  /api/qr/links                {name, slug, destination, active}
 *   PATCH /api/qr/links/<slug>         {name?, destination?, active?}
 *   GET   /api/qr/links/<slug>/daily   scanări pe zile, ultimele 30 de zile
 */
const QR_DEFAULT_DESTINATION = 'https://www.green-go.ro/#download';
const QR_SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/;
const QR_BOT_RE = /bot|crawl|spider|preview|facebookexternalhit|whatsapp|slack|telegram|discord|curl|wget|headless/i;
let qrSchemaReady = false;

async function ensureQrTables(db) {
  if (qrSchemaReady) return;
  await db.batch([
    db.prepare(
      `CREATE TABLE IF NOT EXISTS qr_links (
         slug TEXT PRIMARY KEY,
         name TEXT NOT NULL,
         destination TEXT NOT NULL,
         active INTEGER NOT NULL DEFAULT 1,
         created_at TEXT NOT NULL DEFAULT (datetime('now'))
       )`
    ),
    db.prepare(
      `CREATE TABLE IF NOT EXISTS qr_scans (
         id INTEGER PRIMARY KEY AUTOINCREMENT,
         slug TEXT NOT NULL,
         country TEXT,
         created_at TEXT NOT NULL DEFAULT (datetime('now'))
       )`
    ),
    db.prepare('CREATE INDEX IF NOT EXISTS qr_scans_slug_time ON qr_scans (slug, created_at)'),
  ]);
  qrSchemaReady = true;
}

function qrCleanDestination(value) {
  const raw = String(value || '').trim();
  if (!raw || raw.length > 2000) return null;
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString() : null;
  } catch {
    return null;
  }
}

function qrTarget(destination, slug) {
  const u = new URL(destination);
  if (u.hostname === 'green-go.ro' || u.hostname.endsWith('.green-go.ro')) {
    if (!u.searchParams.has('utm_source')) u.searchParams.set('utm_source', 'qr');
    if (!u.searchParams.has('utm_medium')) u.searchParams.set('utm_medium', slug);
    if (!u.searchParams.has('utm_campaign')) u.searchParams.set('utm_campaign', 'lansare');
  }
  return u.toString();
}

/** green-go.ro/qr/<slug> — returnează null dacă slugul nu există (cade pe 404 normal). */
async function handleQrRedirect(request, env, ctx, url) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return null;
  if (!env.DB) return null;
  const slug = url.pathname.slice('/qr/'.length).replace(/\/+$/, '').toLowerCase();
  if (!QR_SLUG_RE.test(slug)) return null;
  try {
    await ensureQrTables(env.DB);
    const link = await env.DB.prepare('SELECT destination, active FROM qr_links WHERE slug = ?').bind(slug).first();
    if (!link) return null;
    // Link dezactivat: ducem vizitatorul pe pagina principală, la download.
    const destination = link.active ? link.destination : QR_DEFAULT_DESTINATION;
    if (link.active && request.method === 'GET' && !QR_BOT_RE.test(request.headers.get('user-agent') || '')) {
      ctx.waitUntil(
        env.DB.prepare('INSERT INTO qr_scans (slug, country) VALUES (?, ?)')
          .bind(slug, request.headers.get('cf-ipcountry') || '')
          .run()
          .catch((e) => console.error('qr_scans', e))
      );
    }
    return new Response(null, {
      status: 302,
      headers: { location: qrTarget(destination, slug), 'cache-control': 'no-store' },
    });
  } catch (e) {
    console.error('qr redirect', e);
    return Response.redirect(QR_DEFAULT_DESTINATION, 302);
  }
}

async function readJson(request) {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

async function handleQrApi(request, env, url) {
  const denied = await waitlistAccessError(request, env);
  if (denied) return denied;
  const db = env.DB;
  try {
    await ensureQrTables(db);
    const path = url.pathname.slice('/api/qr/links'.length).replace(/^\/|\/$/g, '');
    const [slugPart, sub] = path.split('/');

    if (!slugPart && request.method === 'GET') {
      const { results } = await db
        .prepare(
          `SELECT l.slug, l.name, l.destination, l.active, l.created_at,
                  COUNT(s.id) AS total,
                  COALESCE(SUM(CASE WHEN s.created_at >= datetime('now', '-1 day') THEN 1 ELSE 0 END), 0) AS day1,
                  COALESCE(SUM(CASE WHEN s.created_at >= datetime('now', '-7 days') THEN 1 ELSE 0 END), 0) AS week,
                  MAX(s.created_at) AS last_scan
           FROM qr_links l LEFT JOIN qr_scans s ON s.slug = l.slug
           GROUP BY l.slug ORDER BY l.created_at DESC, l.slug`
        )
        .all();
      return json({ ok: true, results });
    }

    if (!slugPart && request.method === 'POST') {
      const body = await readJson(request);
      if (!body) return json({ ok: false, error: 'invalid' }, 400);
      const slug = String(body.slug || '').trim().toLowerCase();
      const name = String(body.name || '').trim().slice(0, 80);
      const destination = qrCleanDestination(body.destination || QR_DEFAULT_DESTINATION);
      if (!QR_SLUG_RE.test(slug)) return json({ ok: false, error: 'slug' }, 400);
      if (!name) return json({ ok: false, error: 'name' }, 400);
      if (!destination) return json({ ok: false, error: 'destination' }, 400);
      const exists = await db.prepare('SELECT 1 AS x FROM qr_links WHERE slug = ?').bind(slug).first();
      if (exists) return json({ ok: false, error: 'exists' }, 409);
      await db
        .prepare('INSERT INTO qr_links (slug, name, destination, active) VALUES (?, ?, ?, ?)')
        .bind(slug, name, destination, body.active === false ? 0 : 1)
        .run();
      return json({ ok: true, slug }, 201);
    }

    if (slugPart && !sub && request.method === 'PATCH') {
      const slug = slugPart.toLowerCase();
      const body = await readJson(request);
      if (!body) return json({ ok: false, error: 'invalid' }, 400);
      const current = await db.prepare('SELECT name, destination, active FROM qr_links WHERE slug = ?').bind(slug).first();
      if (!current) return json({ ok: false, error: 'not_found' }, 404);
      const name = body.name === undefined ? current.name : String(body.name).trim().slice(0, 80);
      const destination = body.destination === undefined ? current.destination : qrCleanDestination(body.destination);
      const active = body.active === undefined ? current.active : body.active ? 1 : 0;
      if (!name) return json({ ok: false, error: 'name' }, 400);
      if (!destination) return json({ ok: false, error: 'destination' }, 400);
      await db
        .prepare('UPDATE qr_links SET name = ?, destination = ?, active = ? WHERE slug = ?')
        .bind(name, destination, active, slug)
        .run();
      return json({ ok: true });
    }

    if (slugPart && sub === 'daily' && request.method === 'GET') {
      const { results } = await db
        .prepare(
          `SELECT date(created_at, '+2 hours') AS day, COUNT(*) AS scans
           FROM qr_scans WHERE slug = ? AND created_at >= datetime('now', '-30 days')
           GROUP BY day ORDER BY day`
        )
        .bind(slugPart.toLowerCase())
        .all();
      return json({ ok: true, results });
    }

    return json({ ok: false, error: 'method' }, 405);
  } catch (e) {
    console.error('qr api', e);
    return json({ ok: false, error: 'db' }, 500);
  }
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (url.pathname === '/api/waitlist') {
      if (request.method === 'POST') return handleSignup(request, env, ctx);
      return json({ ok: false, error: 'method' }, 405);
    }
    if (url.pathname === '/api/waitlist/export' && request.method === 'GET') {
      return handleExport(request, env);
    }
    if (url.pathname === '/api/waitlist/subscribers' && request.method === 'GET') {
      return handleSubscribers(request, env);
    }

    if (url.pathname === '/api/qr/links' || url.pathname.startsWith('/api/qr/links/')) {
      return handleQrApi(request, env, url);
    }
    if (url.pathname.startsWith('/qr/')) {
      const qr = await handleQrRedirect(request, env, ctx, url);
      if (qr) return qr;
    }

    const redirect = launchRedirect(request, env, url);
    if (redirect) return redirect;

    const response = await env.ASSETS.fetch(request);

    const contentType = response.headers.get('content-type') ?? '';
    const needsTransform =
      contentType.includes('text/html') || contentType.includes('javascript');

    if (!needsTransform) {
      return response;
    }

    const original = await response.text();
    const transformed = original.replaceAll(
      'https://app.green-go.ro',
      env.APP_BASE_URL
    );

    const headers = new Headers(response.headers);
    // Remove content-length — it may have changed after text replacement
    headers.delete('content-length');
    // Prevent the browser and Cloudflare's edge from caching transformed HTML/JS.
    // Without this, a browser may serve a stale cached page that still contains
    // the original "https://app.green-go.ro" URLs instead of the substituted ones.
    headers.set('cache-control', 'no-store');

    return new Response(transformed, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  },
};
