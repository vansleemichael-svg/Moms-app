// Web Push with built-in crypto only: message encryption (RFC 8291) and sender
// identification, called VAPID (RFC 8292).

const encoder = new TextEncoder();
const EC = { name: 'ECDH', namedCurve: 'P-256' };
const SIGN = { name: 'ECDSA', namedCurve: 'P-256' };

export const encode = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes)))
  .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export const decode = (text) => Uint8Array.from(
  atob(text.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

function concat(...parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

async function hkdf(salt, input, info, length) {
  const key = await crypto.subtle.importKey('raw', input, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, length * 8));
}

// `fixed` supplies a known key pair and salt for tests.
export async function encrypt(text, p256dh, auth, fixed = {}) {
  const theirs = decode(p256dh);
  const pair = fixed.pair ?? await crypto.subtle.generateKey(EC, true, ['deriveBits']);
  const salt = fixed.salt ?? crypto.getRandomValues(new Uint8Array(16));
  const ours = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  const theirKey = await crypto.subtle.importKey('raw', theirs, EC, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: theirKey }, pair.privateKey, 256));

  const input = await hkdf(decode(auth), shared, concat(encoder.encode('WebPush: info\0'), theirs, ours), 32);
  const contentKey = await hkdf(salt, input, encoder.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, input, encoder.encode('Content-Encoding: nonce\0'), 12);

  const aes = await crypto.subtle.importKey('raw', contentKey, 'AES-GCM', false, ['encrypt']);
  const padded = concat(encoder.encode(text), new Uint8Array([2]));
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, aes, padded));
  const recordSize = new Uint8Array([0, 0, 16, 0]);
  return concat(salt, recordSize, new Uint8Array([ours.length]), ours, sealed);
}

export async function generateVapidKeys() {
  const pair = await crypto.subtle.generateKey(SIGN, true, ['sign', 'verify']);
  return {
    publicKey: encode(await crypto.subtle.exportKey('raw', pair.publicKey)),
    privateJwk: await crypto.subtle.exportKey('jwk', pair.privateKey),
  };
}

export async function vapidHeader(endpoint, keys, contact, now = Date.now()) {
  const part = (value) => encode(encoder.encode(JSON.stringify(value)));
  const claims = { aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: contact };
  const unsigned = `${part({ typ: 'JWT', alg: 'ES256' })}.${part(claims)}`;
  const { d, x, y } = keys.privateJwk;
  const key = await crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', d, x, y }, SIGN, false, ['sign']);
  const signature = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, encoder.encode(unsigned));
  return `vapid t=${unsigned}.${encode(signature)}, k=${keys.publicKey}`;
}

// Only real browser push services, so the function can't be pointed elsewhere.
export function allowedEndpoint(endpoint) {
  let url;
  try {
    url = new URL(endpoint);
  } catch {
    return false;
  }
  return url.protocol === 'https:' && !url.port && (
    url.hostname === 'fcm.googleapis.com'
    || url.hostname.endsWith('.push.services.mozilla.com')
    || url.hostname.endsWith('.push.apple.com')
    || url.hostname.endsWith('.notify.windows.com'));
}

// 'ok' | 'gone' | 'failed'
export async function sendPush(sub, message, keys, contact) {
  if (!allowedEndpoint(sub.endpoint)) return 'gone';
  try {
    const response = await fetch(sub.endpoint, {
      method: 'POST',
      redirect: 'manual',
      signal: AbortSignal.timeout(10000),
      headers: {
        Authorization: await vapidHeader(sub.endpoint, keys, contact),
        'Content-Encoding': 'aes128gcm',
        'Content-Type': 'application/octet-stream',
        TTL: '43200',
        Urgency: 'high',
      },
      body: await encrypt(JSON.stringify(message), sub.p256dh, sub.auth),
    });
    if (response.ok) return 'ok';
    console.error('Push service answered', response.status, await response.text());
    return response.status === 404 || response.status === 410 ? 'gone' : 'failed';
  } catch (error) {
    console.error('Push failed', error);
    return 'failed';
  }
}
