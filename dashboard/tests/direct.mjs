import assert from 'node:assert/strict';
import test from 'node:test';
import { directReport } from '../cloud/direct.mjs';
import { readyToPublish } from '../report.mjs';

const key = ['rk', 'live', 'mock'].join('_');
const now = Date.parse('2026-12-18T19:02:17.202Z');
const customer = (email = 'example@invalid.test') =>
  ({ object: 'customer', id: 'cus_private', livemode: true, email });
const balance = amount => ({ object: 'balance_transaction', currency: 'ron', amount, fee: 100 });
const charge = (seq, created, amount = 4000, overrides = {}) => ({
  object: 'charge', id: 'ch_' + seq, currency: 'ron', livemode: true, status: 'succeeded',
  created: Date.parse(created) / 1000, amount, amount_refunded: 0, disputed: false,
  captured: true, customer: customer(), balance_transaction: balance(amount),
  billing_details: { email: 'private@invalid.test' }, ...overrides
});
const list = (data, has_more = false) => ({ object: 'list', url: '/v1/charges', has_more, data });
const report = data => directReport(key, now, async () => Response.json(list(data)));
const today = '2026-12-18', yesterday = '2026-12-17';
const time = '2026-12-18T19:02:17Z';
const base = charge(1, time);

test('Read-only paginated report matches local days, fees, histogram and recurrence schema, excluding all identities', async () => {
  const pages = [
    list([charge(6, time, 15000, { amount_refunded: 500, disputed: true }),
      charge(5, time, 10000, { customer: null, balance_transaction: null }),
      charge(4, '2026-12-18T19:00:00Z', 5000, { customer: customer(null),
        balance_transaction: { ...balance(5000), currency: 'eur' } })], true),
    list([charge(3, '2026-12-18T19:00:00Z', 5000, { customer: customer('  EXAMPLE@Invalid.test ') }),
      charge(2, '2026-12-17T22:00:00Z', 4000, { balance_transaction: balance(2000) }),
      charge(1, '2026-12-17T21:59:59Z')])
  ];
  const calls = [];
  const snapshot = await directReport(key, now, async (url, opts) => {
    calls.push([new URL(url), opts]);
    return Response.json(pages.shift());
  });
  assert.equal(calls.length, 2);
  for (const [i, [url, opts]] of calls.entries()) {
    assert.equal(url.origin + url.pathname, 'https://api.stripe.com/v1/charges');
    assert.equal(url.searchParams.get('limit'), '100');
    assert.equal(url.searchParams.get('starting_after'), i ? 'ch_4' : null);
    assert.equal(url.searchParams.get('created[lte]'), String(Math.floor(now / 1000)));
    assert.deepEqual(url.searchParams.getAll('expand[]'), ['data.customer', 'data.balance_transaction']);
    assert.equal(opts.redirect, 'manual');
    assert.equal(opts.method, 'GET');
    assert.equal(opts.headers.Authorization, 'Bearer ' + key);
    assert.equal(opts.headers['Stripe-Version'], '2026-12-16.endive');
  }
  assert.equal(snapshot.end, yesterday);
  assert.equal(snapshot.partialDay, today);
  assert.equal(snapshot.refreshed, new Date(now).toISOString());
  assert.ok(Date.parse(snapshot.syncedAt) >= now);
  assert.equal(snapshot.days[0].hours, '23:1:4000');
  assert.deepEqual(snapshot.days[1], {
    d: today, currency: 'ron', n: 5, gross: 39000, refunds: 500, ref_n: 1, fees: 200, missing: 3,
    identified_n: 4, disputed_n: 1, failed: 0, other_n: 0, s1: 1, s2: 2, s3: 1, s4: 1,
    hours: '0:1:4000,21:4:35000', amounts: '0:4000:1,21:5000:2,21:10000:1,21:15000:1'
  });
  assert.deepEqual(snapshot.contacts, [
    { d: yesterday, currency: 'ron', prev_d: null, second_d: today, next_d: today,
      third_d: today, fourth_d: today, fifth_d: null, contacts: 1, payments: 1, known_gross: 4000 },
    { d: today, currency: 'ron', prev_d: yesterday, second_d: today, next_d: null,
      third_d: today, fourth_d: null, fifth_d: null, contacts: 1, payments: 3, known_gross: 24000 }
  ]);
  assert.doesNotMatch(JSON.stringify(snapshot), /@|ch_|cus_|private|mock|billing|balance_transaction/i);
  readyToPublish(null, snapshot);
});

test('Failed attempts, pending payments and uncaptured authorizations are excluded from captured amounts', async () => {
  const snapshot = await report([
    charge(3, time, 4000, { status: 'failed' }),
    charge(2, time, 4000, { captured: false }),
    charge(1, time, 4000, { status: 'pending', captured: false })
  ]);
  assert.deepEqual(snapshot.days[0], {
    d: today, currency: 'ron', n: 0, gross: 0, refunds: 0, ref_n: 0, fees: 0, missing: 0,
    identified_n: 0, disputed_n: 0, failed: 1, other_n: 2, s1: 0, s2: 0, s3: 0, s4: 0,
    hours: null, amounts: null
  });
  assert.deepEqual(snapshot.contacts, []);
});

test('Customer grouping follows unique contact days and next four payments, including 5+ per day', async () => {
  const data = [
    charge(10, time, 5000, { customer: customer('a@invalid.test') }),
    charge(9, time, 8000, { customer: customer('b@invalid.test') }),
    charge(8, time, 6000, { customer: { object: 'customer', deleted: true } }),
    charge(7, time), ...Array.from({ length: 6 }, (_, i) => charge(i, '2026-12-17T20:00:00Z'))
  ];
  const snapshot = await report(data);
  assert.equal(snapshot.contacts.length, 3);
  assert.equal(snapshot.contacts[0].payments, 6);
  assert.equal(snapshot.contacts[0].fifth_d, yesterday);
  assert.equal(snapshot.contacts[0].next_d, today);
  assert.equal(snapshot.contacts[1].prev_d, yesterday);
  assert.equal(snapshot.contacts[2].contacts, 2);
  assert.equal(snapshot.contacts[2].known_gross, 13000);
  assert.equal(snapshot.days[1].identified_n, 4);
});

test('A later refund updates the original day without changing gross or duplicating a charge', async () => {
  const data = [base, charge(2, '2026-03-29T01:00:00Z'), charge(3, '2026-03-29T00:59:59Z')];
  const before = await report(data);
  const after = await report([base, { ...data[1], amount_refunded: 4000 }, data[2]]);
  readyToPublish(before, after);
  assert.deepEqual(after.days[0], { ...before.days[0], refunds: 4000, ref_n: 1 });
  assert.equal(after.days[0].hours, '2:1:4000,4:1:4000');
  assert.deepEqual(before.contacts, after.contacts);
  const partial = await report([base]);
  assert.throws(() => readyToPublish(before, partial), { message: 'INCOMPLETE' });
});

test('Reject mixed modes, malformed amounts, invalid expansions, impossible creation times, duplicates and page loops', async () => {
  for (const patch of [
    { livemode: false }, { id: 'ch_bad?foo' }, { object: 'payment_intent' }, { currency: 'usd' },
    { amount: null }, { amount_refunded: 4001 }, { amount: 0.1 }, { status: 'partial' },
    { disputed: null }, { captured: null }, { customer: 'cus_private' },
    { customer: { ...customer(), livemode: false } }, { customer: undefined },
    { balance_transaction: 'txn_private' }, { balance_transaction: undefined },
    { balance_transaction: { ...balance(4000), fee: -2 } }, { created: base.created + 1 }
  ]) await assert.rejects(report([{ ...base, ...patch }]), { message: 'INCOMPLETE' });
  for (const data of [[], [base, base], [charge(2, '2026-12-17T00:00:00Z'), base]]) {
    await assert.rejects(report(data), { message: 'INCOMPLETE' });
  }
  for (const payload of [list([], true), { ...list([base]), url: 'https://other.invalid' },
    { ...list([base]), has_more: null }, list([base], true)]) {
    let calls = 0;
    await assert.rejects(directReport(key, now, async () => {
      calls++;
      return Response.json(payload);
    }), { message: 'INCOMPLETE' });
    assert.ok(calls <= 2);
  }
});

test('No secret, Stripe error payload or raw exception crosses the boundary', async () => {
  let called = false;
  for (const bad of [null, 'secret', 'test', key + '\n']) {
    await assert.rejects(directReport(bad, now, async () => { called = true }), { message: 'ACCESS' });
  }
  assert.equal(called, false);
  for (const [status, message] of [[401, 'ACCESS'], [403, 'ACCESS'], [429, 'RETRY'], [500, 'RETRY'],
    [302, 'QUERY_FAILED'], [400, 'QUERY_FAILED']]) {
    await assert.rejects(directReport(key, now, async () => new Response(key, { status })), { message });
  }
  await assert.rejects(directReport(key, now, async () => { throw Error(key) }), { message: 'RETRY' });
  await assert.rejects(directReport(key, now, async () => new Response('private')), { message: 'RETRY' });
});
