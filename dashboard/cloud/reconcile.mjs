// Compare the numeric aggregates returned by the direct and SQL clients.
// The SQL cutoff is midnight *after* end in Bucharest. Never roll the live
// snapshot back to that cutoff, even temporarily.
const daily = 'd currency n gross refunds ref_n fees missing identified_n disputed_n failed other_n s1 s2 s3 s4 hours amounts'.split(' ');
const future = ['second_d', 'next_d', 'third_d', 'fourth_d', 'fifth_d'];
const totals = ['contacts', 'payments', 'known_gross'];
const isDay = d => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) &&
  Number.isFinite(Date.parse(d)) && new Date(d).toISOString().slice(0, 10) === d;

function sameDays(rows, sql, end) {
  const expected = new Map();
  for (const row of rows) {
    if (!isDay(row?.d)) return false;
    if (row.d > end) continue;
    if (expected.has(row.d)) return false;
    expected.set(row.d, row);
  }
  for (const row of sql) {
    const live = expected.get(row?.d);
    if (!live || !daily.every(k => Object.hasOwn(row, k) && live[k] === row[k])) return false;
    expected.delete(row.d);
  }
  return expected.size === 0;
}

// A return today can split yesterday's SQL group into several live groups.
// Remove only future links outside the comparison window, then group again
// by exactly the dimensions from clienti.sql, preserving same-day repeats.
function groups(rows, end, live) {
  const result = new Map();
  for (const row of rows) {
    if (!isDay(row?.d)) return null;
    if (row.d > end && live) continue;
    if (row.d > end || row.currency !== 'ron' ||
        (row.prev_d !== null && (!isDay(row.prev_d) || row.prev_d >= row.d))) return null;
    const key = [row.d, row.currency, row.prev_d];
    for (const field of future) {
      const date = row[field];
      if (date !== null && (!isDay(date) || date < row.d || (!live && date > end))) return null;
      key.push(date > end ? null : date);
    }
    const id = key.join('|');
    if (!live && result.has(id)) return null;
    const group = result.get(id) || { contacts: 0, payments: 0, known_gross: 0 };
    for (const field of totals) {
      if (!Number.isSafeInteger(row[field]) || row[field] <= 0) return null;
      group[field] += row[field];
      if (!Number.isSafeInteger(group[field])) return null;
    }
    result.set(id, group);
  }
  return result;
}

export function matchesHistory(snapshot, sqlResult, end) {
  if (!isDay(end) || ![snapshot, sqlResult].every(s => Array.isArray(s?.days) && Array.isArray(s.contacts)) ||
      (snapshot.end !== undefined && (!isDay(snapshot.end) || snapshot.end < end)) ||
      !sameDays(snapshot.days, sqlResult.days, end)) return false;
  const live = groups(snapshot.contacts, end, true);
  const sql = groups(sqlResult.contacts, end, false);
  if (!live || !sql || live.size !== sql.size) return false;
  for (const [key, row] of sql) {
    const expected = live.get(key);
    if (!expected || !totals.every(k => expected[k] === row[k])) return false;
  }
  return true;
}
