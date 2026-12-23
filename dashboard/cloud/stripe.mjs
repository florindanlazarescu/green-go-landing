// https://docs.stripe.com/data/api/queries — account-scoped Data > Queries > Read.
// Only query-run IDs leave the client between calls. No signed CSV URLs are needed.
const ROOT = 'https://api.stripe.com/v2/data/query_runs';
const VERSION = '2026-10-28.preview';
const LIMIT = 1000;
const NUMERIC = {
  restaurants: 'n orders unverified gross refunds ref_n app app_back sent recovered missing'.split(' '),
  days: 'n gross refunds ref_n fees missing identified_n disputed_n failed other_n s1 s2 s3 s4'.split(' '),
  contacts: ['contacts', 'payments']
};
const isId = id => typeof id === 'string' && /^qrun_[a-zA-Z0-9_]+$/.test(id);
function requireValid(condition) {
  if (!condition) throw Error('INCOMPLETE');
}

async function request(secret, fetcher, { sql, id, page }) {
  if (typeof secret !== 'string' || !/^rk_live_[a-zA-Z0-9_]+$/.test(secret)) throw Error('ACCESS');
  const headers = { Authorization: 'Bearer ' + secret, 'Stripe-Version': VERSION };
  const options = { method: 'GET', headers, redirect: 'manual' };
  let url = ROOT;
  if (sql !== undefined) {
    options.method = 'POST';
    headers['Content-Type'] = 'application/json';
    options.body = JSON.stringify({ query: { sql }, dataset: 'analytical', format: 'csv' });
  } else {
    requireValid(isId(id));
    const params = new URLSearchParams({ 'include[0]': 'result.inline', limit: String(LIMIT) });
    if (page) params.set('page', page);
    url += '/' + id + '?' + params;
  }
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), 15000);
  let response, run;
  try {
    response = await fetcher(url, { ...options, signal: abort.signal });
    if (response.ok && !response.redirected) run = await response.json();
    else await response.body?.cancel();
  } catch {
    // Transport errors and raw Stripe payloads must not reach logs or the browser.
    throw Error('RETRY');
  } finally {
    clearTimeout(timer);
  }
  if ([401, 403].includes(response.status)) throw Error('ACCESS');
  if (response.status === 429 || response.status >= 500) throw Error('RETRY');
  if (!response.ok || response.redirected) throw Error('QUERY_FAILED');
  requireValid(run?.object === 'v2.data.query_run' && run.livemode === true &&
    isId(run.id) && (!id || id === run.id) && typeof run.status === 'string');
  if (['failed', 'canceled', 'cancelled'].includes(run.status)) throw Error('QUERY_FAILED');
  return run;
}

// SQL comes from the two bundled templates only. Never accept SQL from an HTTP request.
export async function startQueries(secret, { days, contacts }, fetcher = fetch) {
  for (const sql of [days, contacts]) {
    requireValid(typeof sql === 'string' && sql.trim() && !sql.includes('{{END_UTC}}'));
  }
  const [a, b] = await Promise.all([days, contacts].map(sql => request(secret, fetcher, { sql })));
  requireValid(a.id !== b.id);
  return { days: a.id, contacts: b.id };
}

function integer(value) {
  requireValid((typeof value === 'string' && /^\d+$/.test(value) || typeof value === 'number') &&
    Number.isSafeInteger(Number(value)) && Number(value) >= 0);
  return Number(value);
}

// Decode only the optional, exceptional matches. Keep the compact string in
// the private book and never persist Stripe identifiers or Checkout references.
export function restaurantMatches(row) {
  const {matches}=row;
  if(matches==null || matches==='')return [];
  // Two 32-character digests, six optional safe integers and separators.
  requireValid(typeof matches==='string' && matches.length<=row.n*168);
  const entries=matches.split(',');
  requireValid(entries.length<=row.n);
  const seen=new Set(), totals=[row.gross,row.refunds,row.app,row.app_back,row.sent,row.recovered];
  return entries.map(entry=>{
    const [id,orderKey,...parts]=entry.split(':');
    requireValid(/^[a-f0-9]{32}$/.test(id) && !seen.has(id) &&
      (/^[a-f0-9]{32}$/.test(orderKey) || (orderKey==='' && parts.length===6)) &&
      (parts.length===0 || parts.length===6));
    seen.add(id);
    if(!parts.length)return {id,orderKey};
    const numbers=parts.map(integer);
    const [amount,refund,app,returned,sent,recovered]=numbers;
    requireValid(amount>0 && refund<=amount && app<=amount && returned<=app && recovered<=sent &&
      numbers.every((value,i)=>(totals[i]-=value)>=0));
    return {id,orderKey:orderKey||null,adjustment:{amount,refund,app,returned,sent,recovered}};
  });
}

function aggregate(kind, row) {
  if(kind==='restaurants'){
    const numeric=NUMERIC.restaurants;
    const extended=row && Object.hasOwn(row,'matches');
    requireValid(row && Object.keys(row).length===numeric.length+(extended?5:4) && row.currency==='ron' &&
      typeof row.d==='string' && /^\d{4}-\d{2}-\d{2}$/.test(row.d) &&
      typeof row.rid==='string' && /^(none|[a-f0-9]{32})$/.test(row.rid) && typeof row.brand==='string');
    const item={d:row.d,rid:row.rid,brand:row.brand};
    for(const key of numeric)item[key]=integer(row[key]);
    requireValid(item.n>0 && item.orders+item.unverified<=item.n && item.gross>=item.n &&
      item.refunds<=item.gross && item.ref_n<=item.n && item.app_back<=item.app &&
      item.recovered<=item.sent && item.missing<=item.n);
    if(extended){
      item.matches=row.matches;
      restaurantMatches(item);
    }
    return item;
  }
  // An in-flight query from a previous deployment may still use the basic
  // daily or customer schema. Only accept one complete schema per query.
  const extended = kind === 'contacts' && row && Object.hasOwn(row,'known_gross');
  const daily = row && Object.hasOwn(row,'amounts') ? ['hours','amounts'] : ['hours'];
  const extra = kind === 'days' ? daily : extended
    ? ['prev_d','second_d','next_d','third_d','fourth_d','fifth_d'] : ['prev_d','second_d'];
  const numeric = extended ? [...NUMERIC[kind],'known_gross'] : NUMERIC[kind];
  requireValid(row && Object.keys(row).length === numeric.length + 2 + extra.length &&
    typeof row.d === 'string' && row.currency === 'ron' &&
    extra.every(k=>row[k]===null || typeof row[k]==='string'));
  const result = { d: row.d, currency: row.currency };
  for (const col of extra) result[col] = row[col];
  for (const col of numeric) result[col] = integer(row[col]);
  return result;
}

function cursor(link, id) {
  // Extract only Stripe's opaque cursor. Never fetch the URL in the API response.
  let url;
  try { url = new URL(link, ROOT + '/' + id) } catch { throw Error('INCOMPLETE') }
  requireValid(url.origin === 'https://api.stripe.com' && !url.username && !url.password &&
    url.pathname === '/v2/data/query_runs/' + id && !url.hash);
  const tokens = url.searchParams.getAll('page');
  requireValid(tokens.length === 1 && tokens[0]);
  return tokens[0];
}

async function collect(kind, run, secret, fetcher) {
  const { id, refreshed_at } = run;
  const total = integer(run.result?.row_count);
  const rows = [], seen = new Set();
  for (;;) {
    const inline = run.result?.inline;
    requireValid(run.status === 'succeeded' && run.refreshed_at === refreshed_at &&
      integer(run.result?.row_count) === total && Array.isArray(inline?.rows) &&
      inline.rows.length <= LIMIT && inline.rows.length + rows.length <= total);
    for (const row of inline.rows) rows.push(aggregate(kind, row?.data));
    if (inline.next_page_url == null) break;
    const page = cursor(inline.next_page_url, id);
    // Bound subrequests per invocation, even if a remote page chain is malformed.
    requireValid(inline.rows.length && rows.length < total && !seen.has(page) && seen.size < 19);
    seen.add(page);
    run = await request(secret, fetcher, { id, page });
  }
  requireValid(rows.length === total);
  if(kind==='restaurants'){
    // Inline results may omit a null matches column on days without exceptions.
    // Retain the old schema when the entire query predates customer matching.
    if(rows.some(row=>Object.hasOwn(row,'matches'))){
      for(const row of rows)row.matches??=null;
    }
  }else if(rows.length) {
    const field=kind==='contacts'?'known_gross':'amounts';
    const extended=Object.hasOwn(rows[0],field);
    requireValid(rows.every(row=>Object.hasOwn(row,field)===extended));
  }
  return rows;
}

// Keep this query independent. A delayed or failed Connect report must never
// hold up a webhook refresh or replace the direct payment totals.
export async function startRestaurants(secret,sql,fetcher=fetch){
  requireValid(typeof sql==='string' && sql.trim() && !sql.includes('{{END_UTC}}'));
  return (await request(secret,fetcher,{sql})).id;
}
export async function pollRestaurants(secret,id,fetcher=fetch){
  requireValid(isId(id));
  const run=await request(secret,fetcher,{id});
  if(run.status!=='succeeded')return {done:false};
  const date=Date.parse(run.refreshed_at);
  requireValid(Number.isFinite(date));
  const rows=await collect('restaurants',run,secret,fetcher);
  requireValid(rows.length>0&&new Set(rows.map(r=>r.d+r.rid)).size===rows.length);
  return {done:true,asOf:new Date(date).toISOString(),rows};
}

export async function pollQueries(secret, state, fetcher = fetch) {
  requireValid(isId(state?.days) && isId(state.contacts) && state.days !== state.contacts);
  // Even a cached create response may have only a file, not inline rows.
  const [a, b] = await Promise.all([state.days, state.contacts].map(id => request(secret, fetcher, { id })));
  if (a.status !== 'succeeded' || b.status !== 'succeeded') return { done: false, state };
  const times = [a, b].map(run => Date.parse(run.refreshed_at));
  requireValid(times.every(Number.isFinite));
  const [days, contacts] = await Promise.all([
    collect('days', a, secret, fetcher),
    collect('contacts', b, secret, fetcher)
  ]);
  return { done: true, refreshed: new Date(Math.min(...times)).toISOString(), days, contacts };
}
