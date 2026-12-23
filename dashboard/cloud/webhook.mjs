// Only the ID crosses into the queue. Re-read Stripe for the authoritative
// amounts: retries and out-of-order webhooks must never add money twice.
export const EVENT_TYPES = Object.freeze([
  'charge.succeeded', 'charge.updated', 'charge.captured', 'charge.failed',
  'charge.refunded', 'charge.dispute.created', 'charge.dispute.closed',
  'charge.dispute.updated', 'refund.updated', 'refund.failed', 'refund.created'
]);
const maxBytes = 256 * 1024;
const encoder = new TextEncoder();

function requireValid(condition) {
  if (!condition) throw Error('INVALID_WEBHOOK');
}

// Keep the signed bytes intact, including whitespace, and bound streamed bodies
// even if Content-Length is missing or incorrect.
async function signedBytes(request, timestamp) {
  const length = request.headers.get('Content-Length');
  requireValid(length === null || (/^\d+$/.test(length) && Number(length) <= maxBytes));
  const prefix = encoder.encode(timestamp + '.');
  const bytes = new Uint8Array(prefix.length + (length === null ? maxBytes : Number(length)));
  bytes.set(prefix);
  let end = prefix.length;
  const reader = request.body.getReader();
  try {
    for (;;) {
      const {done, value} = await reader.read();
      if (done) break;
      if (end + value.byteLength > bytes.length) {
        await reader.cancel();
        throw Error('INVALID_WEBHOOK');
      }
      bytes.set(value, end);
      end += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }
  requireValid(end > prefix.length && (length === null || end === bytes.length));
  return {signed: bytes.subarray(0, end), body: bytes.subarray(prefix.length, end)};
}

export async function verifyWebhook(request, secret, now = Date.now()) {
  try {
    requireValid(request.method === 'POST' && request.body && Number.isFinite(now) &&
      typeof secret === 'string' && /^whsec_[A-Za-z0-9_-]{1,256}$/.test(secret));
    const header = request.headers.get('Stripe-Signature');
    requireValid(header && header.length <= 2048);
    const fields = header.split(',').map(field => field.trim());
    const times = fields.filter(field => field.startsWith('t='));
    const signatures = fields.filter(field => /^v1=[0-9a-fA-F]{64}$/.test(field));
    requireValid(times.length === 1 && /^t=\d{1,12}$/.test(times[0]) &&
      signatures.length >= 1 && signatures.length <= 8);
    const timestamp = times[0].slice(2);
    requireValid(Math.abs(Math.floor(now / 1000) - Number(timestamp)) <= 300);
    const {signed, body} = await signedBytes(request, timestamp);
    const key = await crypto.subtle.importKey('raw', encoder.encode(secret),
      {name: 'HMAC', hash: 'SHA-256'}, false, ['verify']);
    // Stripe may include several v1 signatures during secret rotation.
    let verified = false;
    for (const field of signatures) {
      const mac = Uint8Array.from(field.slice(3).match(/../g), byte => parseInt(byte, 16));
      if (await crypto.subtle.verify('HMAC', key, mac, signed)) {
        verified = true;
        break;
      }
    }
    requireValid(verified);
    const event = JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(body));
    requireValid(event?.object === 'event' && event.livemode === true &&
      event.account == null && event.context == null &&
      typeof event.id === 'string' && /^evt_[A-Za-z0-9_]{1,251}$/.test(event.id) &&
      typeof event.type === 'string' && event.type.length > 0);
    return EVENT_TYPES.includes(event.type) ? event.id : null;
  } catch {
    // Parser and stream errors may contain sensitive payload fragments.
    throw Error('INVALID_WEBHOOK');
  }
}
