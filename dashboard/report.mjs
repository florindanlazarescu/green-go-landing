// Shared client/server validation. Keep this module independent of Node and the filesystem.
function assert(condition, message) {
  if (!condition) throw new Error(message);
}
const dayFields = 'n gross refunds ref_n fees missing identified_n disputed_n failed other_n s1 s2 s3 s4'.split(' ');

function fields(row, keys, label) {
  assert(row && typeof row === 'object' && !Array.isArray(row) &&
    Object.keys(row).length === keys.length && keys.every(k => Object.hasOwn(row, k)),
    `Câmpuri lipsă sau suplimentare în ${label}`);
}

function isDay(s) {
  return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) &&
    Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0, 10) === s;
}

function integer(x, label) {
  assert((typeof x === 'number' || (typeof x === 'string' && /^(0|[1-9]\d*)$/.test(x))) &&
    Number.isSafeInteger(Number(x)) && Number(x) >= 0, `Valoare invalidă în ${label}`);
  return Number(x);
}

function normalize(row, numeric, extra, label) {
  fields(row, ['d', 'currency', ...numeric, ...extra], label);
  assert(isDay(row.d) && row.currency === 'ron', `Dată sau monedă invalidă în ${label}`);
  for (const k of numeric) row[k] = integer(row[k], `${label}.${k}`);
}

function checkHours({ hours, d, n, gross }) {
  const message = `Ore incompatibile cu totalul din ${d}`;
  if (hours === null) return assert(n === 0 && gross === 0, message);
  assert(typeof hours === 'string', message);
  const byHour = new Map();
  let last = -1, count = 0, amount = 0;
  for (const part of hours.split(',')) {
    const [h, qty, value, extra] = part.split(':').map(x => integer(x, `${d}.hours`));
    assert(extra === undefined && h > last && h < 24 && qty > 0 && value >= qty, message);
    byHour.set(h,{n:qty,gross:value});
    last = h;
    count += qty;
    amount += value;
  }
  assert(count === n && amount === gross, message);
  return byHour;
}

// Each pair (hour, amount in bani) occurs once; its count represents duplicates.
// Reconcile against each hour and each price band, without expanding the counts.
function checkAmounts({amounts,d,n,s1,s2,s3,s4}, byHour) {
  const message = `Distribuția valorilor plăților este incompatibilă la ${d}`;
  if (!n) return assert(amounts === null, message);
  assert(typeof amounts === 'string', message);
  const bands=[s1,s2,s3,s4];
  let lastHour=-1, lastValue=0;
  for (const part of amounts.split(',')) {
    const [h,value,qty,extra]=part.split(':').map(x=>integer(x,`${d}.amounts`));
    const hour=byHour.get(h);
    assert(extra===undefined && hour && value>0 && qty>0 &&
      (h>lastHour || (h===lastHour && value>lastValue)), message);
    const gross=value*qty;
    assert(Number.isSafeInteger(gross) && hour.n>=qty && hour.gross>=gross, message);
    hour.n-=qty;
    hour.gross-=gross;
    bands[value<5000?0:value<10000?1:value<15000?2:3]-=qty;
    lastHour=h;
    lastValue=value;
  }
  for (const hour of byHour.values()) assert(!hour.n && !hour.gross, message);
  assert(bands.every(n=>n===0),message);
}

// For each contact, the next day must begin with the remaining known payment
// dates from the current row. A day with 5+ payments predicts only the next day.
// Match the longest prefixes first so more specific predictions take precedence.
function checkHistory(row, expected, available) {
  const {d, prev_d, next_d, contacts, payments} = row;
  const dates = [d, row.second_d, row.third_d, row.fourth_d, row.fifth_d];
  const message = `Istoric de plăți incompatibil la ${d}`;
  for (let i=1;i<dates.length;i++) {
    const date=dates[i];
    assert(date === null || (isDay(date) && dates[i-1] !== null &&
      date >= dates[i-1] && available.has(date)), message);
  }
  const same = dates.filter(date=>date===d).length;
  assert(same===5 ? payments>=5*contacts : payments===same*contacts, message);
  assert(next_d === null || (isDay(next_d) && next_d>d && available.has(next_d)), message);
  assert(same===5 || next_d===dates[same], message);
  const key = (from,seq) => from+'|'+seq.join('|');
  if (prev_d !== null) {
    assert(isDay(prev_d) && prev_d<d, message);
    let remaining=contacts;
    for (let length=4;length>=1 && remaining;length--) {
      const k=key(prev_d,dates.slice(0,length));
      const count=expected.get(k) || 0;
      if (!count) continue;
      const matched=Math.min(count,remaining);
      expected.set(k,count-matched);
      remaining-=matched;
    }
    assert(remaining===0,message);
  }
  if (next_d !== null) {
    const k=key(d,same===5?[next_d]:dates.slice(same));
    expected.set(k,(expected.get(k)||0)+contacts);
  }
}

export function validate(snapshot) {
  const keys=['end','refreshed','days','contacts'];
  if(Object.hasOwn(snapshot,'partialDay'))keys.push('partialDay');
  if(Object.hasOwn(snapshot,'syncedAt')){
    keys.push('syncedAt');
    assert(typeof snapshot.syncedAt==='string' && new Date(snapshot.syncedAt).toISOString()===snapshot.syncedAt &&
      Date.parse(snapshot.syncedAt)>=Date.parse(snapshot.refreshed),'Ora sincronizării este invalidă');
  }
  fields(snapshot, keys, 'stripe.json');
  const { end, refreshed, days, contacts } = snapshot;
  assert(isDay(end) && typeof refreshed === 'string' &&
    /^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d:[0-5]\d(\.\d{1,9})?Z$/.test(refreshed) &&
    isDay(refreshed.slice(0, 10)), 'Dată de raportare invalidă');
  const local = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Bucharest' });
  assert(end < local.format(new Date(refreshed)), 'Ultima zi nu era completă la actualizare');
  if(Object.hasOwn(snapshot,'partialDay')){
    assert(isDay(snapshot.partialDay) && Date.parse(snapshot.partialDay)===Date.parse(end)+864e5 &&
      snapshot.partialDay===local.format(new Date(refreshed)), 'Zi parțială incompatibilă cu sursa Stripe');
  }
  const through=snapshot.partialDay||end;
  assert(Array.isArray(days) && days.length && Array.isArray(contacts), 'Lipsesc seriile de date');
  const histogram=Object.hasOwn(days[0]??{},'amounts');
  const detail=histogram?['hours','amounts']:['hours'];
  const available = new Map(), remaining = new Map(), unassigned = new Map();
  let previous = '';
  for (const [i, row] of days.entries()) {
    normalize(row, dayFields, detail, `days[${i}]`);
    const { d, n, gross, refunds, ref_n, missing, identified_n, disputed_n, s1, s2, s3, s4 } = row;
    assert(previous < d && d <= through, `Ordine incorectă a zilelor la ${d}`);
    assert(s1 + s2 + s3 + s4 === n && Math.max(ref_n, missing, identified_n, disputed_n) <= n &&
      refunds <= gross && refunds >= ref_n && (ref_n > 0) === (refunds > 0) &&
      (missing < n || row.fees === 0), `Totaluri incompatibile la ${d}`);
    const byHour=checkHours(row);
    if(histogram) checkAmounts(row,byHour);
    previous = d;
    available.set(d, identified_n);
    unassigned.set(d, {n,gross});
    remaining.set(d, 0);
  }
  for (const k of dayFields) integer(days.reduce((sum, day) => sum + day[k], 0), `total.${k}`);

  // Read both existing snapshot formats, but never mix formats in one export.
  const expected = new Map();
  const legacy = contacts.length && !Object.hasOwn(contacts[0],'second_d');
  const extended = contacts.length && Object.hasOwn(contacts[0],'known_gross');
  const dates = extended ? ['prev_d','second_d','next_d','third_d','fourth_d','fifth_d']
    : legacy ? ['prev_d'] : ['prev_d','second_d'];
  const numeric = extended ? ['contacts','payments','known_gross'] : ['contacts','payments'];
  previous = '';
  for (const [i, row] of contacts.entries()) {
    normalize(row, numeric, dates, `contacts[${i}]`);
    const { d, prev_d, second_d, contacts: active, payments } = row;
    const key = d + dates.map(k=>row[k] ?? '~').join('|');
    assert(previous < key && active > 0 && active <= payments && payments <= available.get(d),
      `Contacte incompatibile cu plățile sau în ordine incorectă la ${d}`);
    previous = key;
    available.set(d, available.get(d) - payments);
    if (extended) {
      checkHistory(row,expected,available);
      const left = unassigned.get(d);
      left.n -= payments;
      left.gross -= row.known_gross;
      assert(row.known_gross>=payments && left.gross>=left.n && (left.n>0 || left.gross===0),
        `Încasări incompatibile pentru clienți la ${d}`);
      continue;
    }
    // Older reports have no next_d. second_d only predicts a later visit on
    // single-payment days, so other links consume the remaining capacity.
    if (prev_d !== null) {
      const pair = prev_d + d;
      const matched = Math.min(expected.get(pair) || 0,active);
      if (matched) expected.set(pair,expected.get(pair)-matched);
      assert(isDay(prev_d) && prev_d < d && active-matched <= remaining.get(prev_d),
        `Zi anterioară incompatibilă la ${d}`);
      remaining.set(prev_d, remaining.get(prev_d) - (active-matched));
    }
    if (legacy || second_d===d) {
      assert(legacy || payments>=2*active, `Plăți insuficiente pentru recurență la ${d}`);
      remaining.set(d, remaining.get(d) + active);
    } else {
      assert(payments===active, `Număr de plăți incompatibil la ${d}`);
      if (second_d!==null) {
        assert(isDay(second_d) && d<second_d && available.has(second_d), `A doua plată invalidă la ${d}`);
        const pair=d+second_d;
        expected.set(pair,(expected.get(pair)||0)+active);
      }
    }
  }
  for (const count of expected.values()) assert(count===0, 'Lipsește activitatea din ziua următoarei plăți');
}

export function reportWindow(now=new Date(),requested){
  const timeZone='Europe/Bucharest';
  const day=new Intl.DateTimeFormat('sv-SE',{timeZone});
  const utcLabel=ms=>new Date(ms).toISOString().slice(0,10);
  const today=day.format(now);
  const end=requested||utcLabel(Date.parse(today)-864e5);
  if (!/^\d{4}-\d\d-\d\d$/.test(end) || !Number.isFinite(Date.parse(end)) || utcLabel(Date.parse(end))!==end || end>=today)
    throw new Error('Alege ultima zi completă în format AAAA-LL-ZZ, după ora României.');
  const nextMidnight=Date.parse(end)+864e5;
  const localTime=new Intl.DateTimeFormat('en-GB',{timeZone,hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
  const [h,m]=localTime.format(new Date(nextMidnight)).split(':').map(Number);
  const boundary=new Date(nextMidnight-(h*60+m)*60000);
  if(day.format(boundary)!==utcLabel(nextMidnight)||localTime.format(boundary)!=='00:00')throw Error('Verifică fusul orar.');
  // Both SQL queries share one exclusive cutoff. A requested historical export
  // always stops at midnight. The normal sync can also return today's data.
  const until=(requested?boundary:now).toISOString().slice(0,19).replace('T',' ');
  return {end,boundary:boundary.toISOString(),until,partialDay:requested?undefined:today};
}
export function partialCoverage(window,refreshed){
  return window.partialDay && Date.parse(refreshed)>Date.parse(window.boundary)
    ? {partialDay:window.partialDay} : {};
}

// Customer groups can split or merge as people return. Compare their payment
// coverage per day, independently of how those payments are grouped.
function knownByDay(contacts) {
  const counts = new Map();
  for (const row of contacts) {
    const item = counts.get(row.d) || {payments:0,gross:0};
    item.payments += Number(row.payments);
    item.gross += Number(row.known_gross ?? 0);
    counts.set(row.d,item);
  }
  return counts;
}

export function readyToPublish(old,candidate){
  validate(candidate);
  if(candidate.contacts.some(c=>!Object.hasOwn(c,'second_d')))throw Error('INCOMPLETE');
  if(!old)return;
  if(candidate.end<old.end || (candidate.partialDay||candidate.end)<(old.partialDay||old.end) ||
     Date.parse(candidate.refreshed)<Date.parse(old.refreshed))throw Error('STALE');
  // A new date must never hide a missing historical day. Later refunds, disputes
  // and fee corrections change net amounts, not the original captured payments.
  const byDay = new Map(candidate.days.map(row => [row.d,row]));
  const previous = knownByDay(old.contacts), current = knownByDay(candidate.contacts);
  for (const before of old.days) {
    const after = byDay.get(before.d);
    const was = previous.get(before.d), now = current.get(before.d);
    if (!after || (Object.hasOwn(before,'amounts') && !Object.hasOwn(after,'amounts')) ||
        after.n < before.n || after.gross < before.gross ||
        after.identified_n < before.identified_n ||
        (was && (!now || now.payments < was.payments || now.gross < was.gross))) {
      throw Object.assign(Error('INCOMPLETE'),{affectedDay:before.d});
    }
  }
}
