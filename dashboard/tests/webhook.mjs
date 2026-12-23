import {strict as assert} from 'node:assert';
import {createHmac} from 'node:crypto';
import {test} from 'node:test';
import {verifyWebhook, EVENT_TYPES} from '../cloud/webhook.mjs';

const secret = 'whsec_synthetic';
const time = 1_800_000_000;
const event = {
  id: 'evt_Test123', object: 'event', type: 'charge.succeeded', livemode: true,
  created: time - 86400, data: {object: {description: 'Plată în lei'}}
};
const raw = JSON.stringify(event, null, 2) + '\n';
const invalid = {message: 'INVALID_WEBHOOK'};
function sign(body, ts = time) {
  return 't=' + ts + ',v1=' + createHmac('sha256', secret).update(ts + '.').update(body).digest('hex');
}
function request(body = raw, signature = sign(body), headers = {}) {
  return new Request('https://example.invalid/stripe', {
    method: 'POST', body, duplex: 'half',
    headers: {'Content-Type':'application/json', 'Stripe-Signature':signature, ...headers}
  });
}
const verify = (req, key = secret) => verifyWebhook(req, key, time * 1000);

test('only signed live charge, dispute and refund snapshots enqueue an ID', async () => {
  for (const type of EVENT_TYPES) {
    assert.equal(await verify(request(JSON.stringify({...event, type}))), event.id);
  }
  assert.equal(await verify(request(JSON.stringify({...event, type: 'customer.created'}))), null);
  for (const changes of [{account:'acct_other'}, {context:'acct_other'}, {livemode:false},
      {livemode:'true'}, {id:'ch_abc'}, {id:'evt_one/other'}, {id:undefined}, {type:null},
      {object:'v2.core.event'}, {object:undefined}]) {
    await assert.rejects(verify(request(JSON.stringify({...event, ...changes}))), invalid);
  }
});

test('authenticates exact raw bytes and handles rotating secrets and debug fields', async () => {
  const signature = sign(raw);
  const other = 'v1=' + '0'.repeat(64);
  const bytes = Buffer.from(raw);
  const stream = new ReadableStream({start(controller) {
    for (const byte of bytes) controller.enqueue(Uint8Array.of(byte));
    controller.close();
  }});
  const header = [other, 'v0=ignored', signature, 'payload=ignored', 'secret=ignored'].join(', ');
  assert.equal(await verify(request(stream, header, {'Content-Length':String(bytes.length)})), event.id);
  await assert.rejects(verify(request(raw.trim(), signature)), invalid);
  await assert.rejects(verify(request(raw, signature), 'whsec_other'), invalid);
  await assert.rejects(verify(request(raw, signature), ''), invalid);
  await assert.rejects(verify(request(raw, signature), 'rk_bad'), invalid);
  await assert.rejects(verify(new Request('https://example.invalid/stripe')), invalid);
  for (const bad of ['', other, signature.replace('v1=', 'v0='), signature.slice(0, -1),
      signature + ',t=' + time, signature + ',x=' + 'x'.repeat(2048), 't=' + time + ',' + other]) {
    await assert.rejects(verify(request(raw, bad)), invalid);
  }
});

test('five-minute tolerance applies to the signed delivery, in either direction', async () => {
  for (const signum of [-1, 1]) {
    assert.equal(await verify(request(raw, sign(raw, time + signum * 300))), event.id);
    await assert.rejects(verify(request(raw, sign(raw, time + signum * 301))), invalid);
  }
});

test('rejects invalid JSON and oversized bodies without leaking payloads', async () => {
  const large = raw + ' '.repeat(256 * 1024);
  for (const malformed of [large, '', 'do not reveal', Buffer.from([255]), 'null']) {
    await assert.rejects(verify(request(malformed)), invalid);
  }
  for (const length of ['1', '999', '999999', 'bad']) {
    await assert.rejects(verify(request(raw, sign(raw), {'Content-Length':length})), invalid);
  }
});
