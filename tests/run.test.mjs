// Run with: node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { addMonths, buildItems, dueDate, localNow, money } from '../public/dates.js';
import { runReminders } from '../supabase/functions/reminders/core.js';
import { allowedEndpoint, decode, encode, encrypt, generateVapidKeys, vapidHeader } from '../supabase/functions/reminders/webpush.js';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('the app and the function use the same date rules', () => {
  assert.equal(read('../public/dates.js'), read('../supabase/functions/reminders/dates.js'));
});

test('dates', () => {
  assert.equal(dueDate('2027-02', 31), '2027-02-28');
  assert.equal(dueDate('2028-02', 30), '2028-02-29');
  assert.equal(addMonths('2026-12', 1), '2027-01');
  assert.equal(addMonths('2027-01', -1), '2026-12');
  assert.deepEqual(localNow('America/New_York', new Date('2027-01-01T04:30:00Z')), { date: '2026-12-31', hour: 23 });
  assert.equal(localNow('America/New_York', new Date('2027-01-01T05:10:00Z')).hour, 0);
  assert.equal(money(142), '$142');
  assert.equal(money(15.9), '$15.90');
});

test('home screen items', () => {
  const bills = [
    { id: 'a', name: 'Rent', amount: 950, due_day: 2, starts_on: '2026-11-01' },
    { id: 'b', name: 'Water', amount: 48, due_day: 31, starts_on: '2026-12-01' },
  ];
  const show = (items) => items.map((i) => `${i.bill.id} ${i.due} ${i.paid ? 'paid' : 'open'}`);
  assert.deepEqual(show(buildItems(bills, [{ bill_id: 'a', month: '2026-12-01', amount: 900 }], '2026-12-29')),
    ['a 2026-11-02 open', 'a 2026-12-02 paid', 'b 2026-12-31 open', 'a 2027-01-02 open']);
  // An unpaid bill still shows after the month turns over.
  assert.deepEqual(show(buildItems([bills[1]], [], '2027-01-02')), ['b 2026-12-31 open', 'b 2027-01-31 open']);
});

function fakeDb(bills, payments = []) {
  const sent = [];
  const removed = [];
  return {
    sent, removed,
    subscriptions: async () => [{ user_id: 'u', endpoint: 'x', time_zone: 'America/New_York', updated_at: '1' }],
    removeSubscription: async (s) => removed.push(s.endpoint),
    userData: async () => ({ bills, payments, reminders: sent }),
    markSent: async (bill_id, month, kind) => sent.push({ bill_id, month, kind }),
  };
}

test('reminders go out 3 days before and on the day, once each', async () => {
  const db = fakeDb([{ id: 'a', name: 'Electric', amount: 142, due_day: 2, starts_on: '2026-12-01' }]);
  const seen = [];
  const send = async (_s, m) => { seen.push(m.title); return 'ok'; };
  for (let t = Date.parse('2026-12-27T00:05:00Z'); t < Date.parse('2027-01-05T00:00:00Z'); t += 3600000) {
    await runReminders(db, new Date(t), send);
  }
  assert.deepEqual(seen, ['Electric is due Saturday', 'Electric is due today']);
});

test('no reminder for a paid bill or at night, and failures are retried', async () => {
  const bill = { id: 'a', name: 'Electric', amount: 142, due_day: 14, starts_on: '2027-01-01' };
  const noon = new Date('2027-01-14T17:00:00Z');
  assert.equal((await runReminders(fakeDb([bill], [{ bill_id: 'a', month: '2027-01-01' }]), noon, async () => 'ok')).sent, 0);
  assert.equal((await runReminders(fakeDb([bill]), new Date('2027-01-14T08:00:00Z'), async () => 'ok')).sent, 0);
  const db = fakeDb([bill]);
  assert.equal((await runReminders(db, noon, async () => 'failed')).sent, 0);
  assert.equal((await runReminders(db, noon, async () => 'ok')).sent, 1);
  const gone = fakeDb([bill]);
  await runReminders(gone, noon, async () => 'gone');
  assert.deepEqual(gone.removed, ['x']);
});

test('encryption matches the example in RFC 8291', async () => {
  const pub = decode('BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8');
  const jwk = { kty: 'EC', crv: 'P-256', x: encode(pub.slice(1, 33)), y: encode(pub.slice(33)) };
  const ec = { name: 'ECDH', namedCurve: 'P-256' };
  const pair = {
    publicKey: await crypto.subtle.importKey('jwk', jwk, ec, true, []),
    privateKey: await crypto.subtle.importKey('jwk', { ...jwk, d: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw' }, ec, true, ['deriveBits']),
  };
  const out = await encrypt('When I grow up, I want to be a watermelon',
    'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
    'BTBZMqHH6r4Tts7J_aSIgg', { pair, salt: decode('DGv6ra1nlYgDCS1FRnbzlw') });
  assert.equal(encode(out), 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN');
});

test('sender signature verifies', async () => {
  const keys = await generateVapidKeys();
  const header = await vapidHeader('https://fcm.googleapis.com/fcm/send/abc', keys, 'https://example.com');
  const [, jwt, k] = header.match(/^vapid t=(.+), k=(.+)$/);
  const [head, claims, signature] = jwt.split('.');
  const alg = { name: 'ECDSA', namedCurve: 'P-256' };
  const key = await crypto.subtle.importKey('raw', decode(k), alg, false, ['verify']);
  assert.ok(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, decode(signature), new TextEncoder().encode(`${head}.${claims}`)));
  assert.equal(JSON.parse(new TextDecoder().decode(decode(claims))).aud, 'https://fcm.googleapis.com');
});

test('only browser push services are allowed', () => {
  assert.ok(allowedEndpoint('https://fcm.googleapis.com/fcm/send/abc'));
  for (const bad of ['http://fcm.googleapis.com/x', 'https://evil.com/fcm.googleapis.com', 'https://fcm.googleapis.com.evil.com/', 'nope']) {
    assert.equal(allowedEndpoint(bad), false);
  }
});
