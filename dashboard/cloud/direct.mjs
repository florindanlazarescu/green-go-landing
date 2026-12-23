import { reportWindow, validate } from '../report.mjs';

const version = '2026-12-16.endive';
const endpoint = 'https://api.stripe.com/v1/charges';
// Reserve headroom under the Workers Free subrequest limit. Never publish a
// truncated report when the account grows past a single invocation.
const maxPages = 40, pageSize = 100;
const timeZone = 'Europe/Bucharest';
const localDay = new Intl.DateTimeFormat('sv-SE', { timeZone });
const localHour = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', hourCycle: 'h23' });
const natural = n => Number.isSafeInteger(n) && n >= 0;
const check = ok => { if (!ok) throw Error('INCOMPLETE') };

async function page(secret, cutoff, after, fetcher) {
  const params = new URLSearchParams({ limit: String(pageSize), 'created[lte]': String(cutoff) });
  params.append('expand[]', 'data.customer');
  params.append('expand[]', 'data.balance_transaction');
  if (after) params.set('starting_after', after);
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), 15000);
  let response, body;
  try {
    response = await fetcher(endpoint + '?' + params, {
      method: 'GET', redirect: 'manual', signal: abort.signal,
      headers: { Authorization: 'Bearer ' + secret, 'Stripe-Version': version }
    });
    if (response.status === 200 && !response.redirected) body = await response.json();
    else await response.body?.cancel();
  } catch {
    throw Error('RETRY');
  } finally {
    clearTimeout(timer);
  }
  if ([401, 403].includes(response.status)) throw Error('ACCESS');
  if (response.status === 429 || response.status >= 500) throw Error('RETRY');
  if (response.status !== 200 || response.redirected) throw Error('QUERY_FAILED');
  check(body?.object === 'list' && body.url === '/v1/charges' &&
    typeof body.has_more === 'boolean' && Array.isArray(body.data) &&
    body.data.length > 0 && body.data.length <= pageSize);
  return body;
}

function dayRow(d) {
  return {
    d, currency: 'ron', n: 0, gross: 0, refunds: 0, ref_n: 0, fees: 0, missing: 0,
    identified_n: 0, disputed_n: 0, failed: 0, other_n: 0, s1: 0, s2: 0, s3: 0, s4: 0,
    hours: new Map()
  };
}

// Match plati.sql. In particular, refunds and disputes belong to the original
// charge day. An uncaptured authorization is not a successful payment.
function accumulate(days, visits, c) {
  const { amount, amount_refunded: refunds, customer, balance_transaction: tx } = c;
  check(c.currency === 'ron' && natural(amount) && natural(refunds) && refunds <= amount &&
    ['succeeded', 'failed', 'pending'].includes(c.status) &&
    typeof c.captured === 'boolean' && typeof c.disputed === 'boolean');
  const d = localDay.format(c.created * 1000);
  if (!days.has(d)) days.set(d, dayRow(d));
  const row = days.get(d);
  if (c.status !== 'succeeded' || !c.captured) {
    row[c.status === 'failed' ? 'failed' : 'other_n']++;
    return;
  }
  check(amount > 0);
  row.n++;
  row.gross += amount;
  row.refunds += refunds;
  if (refunds) row.ref_n++;
  if (c.disputed) row.disputed_n++;
  row[amount < 5000 ? 's1' : amount < 10000 ? 's2' : amount < 15000 ? 's3' : 's4']++;
  // An unexpanded ID or omitted field is not a legitimately pending fee.
  check(tx === null || (tx?.object === 'balance_transaction' && natural(tx.amount) &&
    typeof tx.currency === 'string' && /^[a-z]{3}$/.test(tx.currency) && natural(tx.fee)));
  if (tx && tx.currency === c.currency && tx.amount === amount) row.fees += tx.fee;
  else row.missing++;

  const h = Number(localHour.format(c.created * 1000));
  if (!row.hours.has(h)) row.hours.set(h, new Map());
  const prices = row.hours.get(h);
  prices.set(amount, (prices.get(amount) || 0) + 1);

  if (customer === null) return;
  check(customer?.object === 'customer');
  row.identified_n++;
  if (customer.deleted === true) return;
  check(customer.livemode === true && (customer.email === null || typeof customer.email === 'string'));
  const email = customer.email?.trim().toLowerCase();
  if (!email) return;
  if (!visits.has(email)) visits.set(email, []);
  visits.get(email).push({ d, amount });
}

function finishDay(row) {
  const hours = [], amounts = [];
  const ascending = ([a], [b]) => a - b;
  for (const [h, prices] of [...row.hours].sort(ascending)) {
    let n = 0, gross = 0;
    for (const [price, count] of [...prices].sort(ascending)) {
      n += count;
      gross += price * count;
      amounts.push([h, price, count].join(':'));
    }
    hours.push([h, n, gross].join(':'));
  }
  return { ...row, hours: hours.join(',') || null, amounts: amounts.join(',') || null };
}

// Match clienti.sql: look ahead four *payments* from a day's first payment,
// but link prev_d and next_d to distinct days. Discard all identity keys.
function groupContacts(visits) {
  const groups = new Map();
  for (const payments of visits.values()) {
    payments.reverse(); // Stripe sends newest first. Same-second ties share a local day.
    const date = i => payments[i]?.d ?? null;
    for (let i = 0; i < payments.length;) {
      const start = i, d = date(i);
      let gross = 0;
      while (date(i) === d) gross += payments[i++].amount;
      const dates = [d, date(start - 1), date(start + 1), date(i),
        date(start + 2), date(start + 3), date(start + 4)];
      const key = dates.map(v => v ?? '~').join('|');
      if (!groups.has(key)) {
        const [, prev_d, second_d, next_d, third_d, fourth_d, fifth_d] = dates;
        groups.set(key, { d, currency: 'ron', prev_d, second_d, next_d, third_d, fourth_d,
          fifth_d, contacts: 0, payments: 0, known_gross: 0 });
      }
      const group = groups.get(key);
      group.contacts++;
      group.payments += i - start;
      group.known_gross += gross;
    }
  }
  return [...groups.keys()].sort().map(key => groups.get(key));
}

// Each run rebuilds from authoritative current charge state, so retries,
// reversed webhook order and late refunds cannot double-count a payment.
// Only aggregate rows cross the function boundary. No raw payload is stored.
export async function directReport(secret, now = Date.now(), fetcher = fetch, restaurants) {
  if (typeof secret !== 'string' || !/^rk_live_[a-zA-Z0-9_]+$/.test(secret)) throw Error('ACCESS');
  check(natural(now) && Number.isFinite(new Date(now).getTime()));
  const cutoff = Math.floor(now / 1000);
  const days = new Map(), visits = new Map(), ids = new Set();
  let after, last = cutoff;
  for (let index = 0; ; index++) {
    check(index < maxPages);
    const { data, has_more } = await page(secret, cutoff, after, fetcher);
    for (const c of data) {
      check(c?.object === 'charge' && c.livemode === true &&
        typeof c.id === 'string' && /^(ch|py)_[a-zA-Z0-9_]+$/.test(c.id) && !ids.has(c.id) &&
        natural(c.created) && c.created > 0 && c.created <= last);
      ids.add(c.id);
      last = c.created;
      after = c.id;
      accumulate(days, visits, c);
      if(restaurants && c.status==='succeeded' && c.captured)
        restaurants.add(c,localDay.format(c.created*1000),Number(localHour.format(c.created*1000)));
    }
    if (!has_more) break;
  }
  const { end, partialDay } = reportWindow(new Date(now));
  const snapshot = {
    end, partialDay, refreshed: new Date(now).toISOString(),
    days: [...days.values()].reverse().map(finishDay), contacts: groupContacts(visits),
    syncedAt: new Date(Math.max(now, Date.now())).toISOString()
  };
  try { validate(snapshot) } catch { throw Error('INCOMPLETE') }
  return snapshot;
}
