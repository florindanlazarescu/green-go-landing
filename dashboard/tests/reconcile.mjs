import assert from 'node:assert/strict';
import test from 'node:test';
import { directReport } from '../cloud/direct.mjs';
import { matchesHistory } from '../cloud/reconcile.mjs';

const end = '2026-12-17';
const key = ['rk', 'live', 'mock'].join('_');
const now = Date.parse('2026-12-18T12:00:00Z');

// Two customers share a payment pattern through the 17th. Only one returns
// on the 18th. A third customer has five payments on the 17th and also returns.
const rows = [
  [18, 'a'], [18, 'a'], [18, 'a'], [18, 'a'], [18, 'c'],
  [17, 'a'], [17, 'b'], [17, 'c'], [17, 'c'], [17, 'c'], [17, 'c'], [17, 'c'],
  [16, 'a'], [16, 'b']
].map(([day, user], i) => ({
  id: 'ch_' + i, object: 'charge', livemode: true, currency: 'ron',
  amount: 3000 + i, amount_refunded: i === 6 ? 1500 : 0, disputed: i === 7,
  captured: true, status: 'succeeded', created: Date.UTC(2026, 11, day, 9) / 1000,
  customer: { object: 'customer', email: user + '@invalid.test', livemode: true },
  balance_transaction: { object: 'balance_transaction', amount: 3000 + i, currency: 'ron', fee: 100 }
}));
const make = data => directReport(key, now, async () =>
  Response.json({ object: 'list', url: '/v1/charges', has_more: false, data }));
const snapshot = await make(rows);
const { days, contacts } = await make(rows.slice(5));
const sql = { days, contacts };

test('Projects every forward date and merges groups through cutoff without changing either report', () => {
  const before = structuredClone([snapshot, sql]);
  assert.equal(contacts.length, 3);
  assert.equal(contacts.filter(row => row.contacts === 2).length, 2);
  assert.equal(snapshot.contacts.filter(row => row.d <= end).length, 5);
  assert.equal(matchesHistory(snapshot, sql, end), true);
  assert.deepEqual([snapshot, sql], before);
  const reverseFields = row => Object.fromEntries(Object.entries(row).reverse());
  assert.equal(matchesHistory(snapshot, {
    days: days.map(reverseFields).reverse(), contacts: contacts.map(reverseFields).reverse()
  }, end), true);
});

test('Detects every changed daily measure and every changed contact field', () => {
  for (const [section, list] of Object.entries(sql)) {
    for (const k of Object.keys(list[0])) {
      const copy = structuredClone(sql);
      const value = copy[section][0][k];
      copy[section][0][k] = typeof value === 'number' ? value + 1 : value === null ? end : null;
      assert.equal(matchesHistory(snapshot, copy, end), false, section + '.' + k);
    }
  }
});

test('Fails closed on missing coverage, duplicate SQL groups, malformed dates and SQL extending into today', () => {
  for (const candidate of [
    null, {}, { days, contacts: [] }, { days: days.slice(1), contacts },
    { days: [days[0], days[0]], contacts }, { days, contacts: [...contacts, contacts[0]] },
    { days, contacts: [{ ...contacts[0], next_d: snapshot.partialDay }, ...contacts.slice(1)] },
    { days, contacts: snapshot.contacts }, { days: snapshot.days, contacts }
  ]) assert.equal(matchesHistory(snapshot, candidate, end), false);
  assert.equal(matchesHistory({ ...snapshot, end: '2026-12-16' }, sql, end), false);
  assert.equal(matchesHistory(snapshot, sql, '2026-02-31'), false);
  const legacy = structuredClone(snapshot);
  delete legacy.contacts[0].fifth_d;
  assert.equal(matchesHistory(legacy, sql, end), false);
});

test('Prior complete days with no payments can reconcile', () => {
  assert.equal(matchesHistory(snapshot, { days: [], contacts: [] }, '2026-12-15'), true);
});
