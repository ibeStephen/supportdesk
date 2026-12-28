'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  hmacSha256Hex, verifyHmacSignature, verifyWebhookSignature,
  idempotencyKey, normaliseWebhook, IdempotencyStore,
} = require('../src/lib/webhook');

const SECRET = 'test-secret';
const body = Buffer.from(JSON.stringify({ hello: 'world' }));

test('HMAC signature verifies with and without sha256= prefix', () => {
  const sig = hmacSha256Hex(SECRET, body);
  assert.equal(verifyHmacSignature(SECRET, body, sig), true);
  assert.equal(verifyHmacSignature(SECRET, body, 'sha256=' + sig), true);
});

test('HMAC verification rejects tampered body, wrong secret and garbage', () => {
  const sig = hmacSha256Hex(SECRET, body);
  assert.equal(verifyHmacSignature(SECRET, Buffer.from('{"hello":"mars"}'), sig), false);
  assert.equal(verifyHmacSignature('other-secret', body, sig), false);
  assert.equal(verifyHmacSignature(SECRET, body, 'not-a-signature'), false);
  assert.equal(verifyHmacSignature(SECRET, body, ''), false);
  assert.equal(verifyHmacSignature('', body, sig), false);
});

test('provider signature schemes: meta, telegram, email', () => {
  const sig = hmacSha256Hex(SECRET, body);
  assert.equal(verifyWebhookSignature('whatsapp', { secret: SECRET, rawBody: body, headers: { 'x-hub-signature-256': 'sha256=' + sig } }).valid, true);
  assert.equal(verifyWebhookSignature('messenger', { secret: SECRET, rawBody: body, headers: { 'x-hub-signature-256': 'sha256=' + sig } }).valid, true);
  assert.equal(verifyWebhookSignature('email', { secret: SECRET, rawBody: body, headers: { 'x-webhook-signature': sig } }).valid, true);
  assert.equal(verifyWebhookSignature('telegram', { secret: SECRET, rawBody: body, headers: { 'x-telegram-bot-api-secret-token': SECRET } }).valid, true);
  assert.equal(verifyWebhookSignature('telegram', { secret: SECRET, rawBody: body, headers: { 'x-telegram-bot-api-secret-token': 'wrong' } }).valid, false);
  assert.equal(verifyWebhookSignature('whatsapp', { secret: '', rawBody: body, headers: {} }).reason, 'no_secret_configured');
});

test('idempotency key is stable per provider event id', () => {
  const payload = { update_id: 12345, message: { text: 'hi' } };
  assert.equal(idempotencyKey('telegram', payload), 'telegram:12345');
  assert.equal(idempotencyKey('telegram', payload), idempotencyKey('telegram', { ...payload }));
  const wa = { entry: [{ changes: [{ value: { messages: [{ id: 'wamid.1' }] } }] }] };
  assert.equal(idempotencyKey('whatsapp', wa), 'whatsapp:wamid.1');
});

test('idempotency key falls back to a body hash', () => {
  const a = idempotencyKey('email', {}, Buffer.from('same'));
  const b = idempotencyKey('email', {}, Buffer.from('same'));
  const c = idempotencyKey('email', {}, Buffer.from('different'));
  assert.equal(a, b);
  assert.notEqual(a, c);
  assert.match(a, /^email:sha256:[0-9a-f]{64}$/);
});

test('idempotency store claims once, then reports duplicates', () => {
  let now = 1000;
  const store = new IdempotencyStore({ ttlMs: 5000, now: () => now });
  assert.equal(store.claim('k1'), true);
  assert.equal(store.claim('k1'), false);
  assert.equal(store.claim('k2'), true);
  now += 6000; // past TTL: keys expire
  assert.equal(store.claim('k1'), true);
});

test('normalises a WhatsApp inbound message', () => {
  const payload = { entry: [{ changes: [{ value: {
    contacts: [{ wa_id: '254712345678', profile: { name: 'Grace' } }],
    messages: [{ id: 'wamid.9', from: '254712345678', type: 'text', text: { body: 'Hello' }, timestamp: '1700000000' }],
  } }] }] };
  const [msg] = normaliseWebhook('whatsapp', payload);
  assert.equal(msg.channelType, 'whatsapp');
  assert.equal(msg.externalThreadId, '254712345678');
  assert.equal(msg.externalMessageId, 'wamid.9');
  assert.equal(msg.customer.name, 'Grace');
  assert.equal(msg.body, 'Hello');
});

test('normalises Messenger, Telegram and email payloads; ignores echoes', () => {
  const messenger = { entry: [{ messaging: [
    { sender: { id: 'psid1' }, message: { mid: 'm1', text: 'Hi' }, timestamp: 1700000000000 },
    { sender: { id: 'page' }, message: { mid: 'm2', text: 'echo', is_echo: true } },
  ] }] };
  assert.equal(normaliseWebhook('messenger', messenger).length, 1);

  const [tg] = normaliseWebhook('telegram', {
    update_id: 7,
    message: { message_id: 3, chat: { id: 42 }, from: { id: 9, first_name: 'Brian' }, text: 'Sasa', date: 1700000000 },
  });
  assert.equal(tg.externalThreadId, '42');
  assert.equal(tg.customer.name, 'Brian');

  const [mail] = normaliseWebhook('email', {
    from: 'Grace Mwangi <Grace@Example.com>', subject: 'Printer', text: 'It jams', message_id: '<abc@mail>',
  });
  assert.equal(mail.customer.email, 'grace@example.com');
  assert.equal(mail.customer.name, 'Grace Mwangi');
  assert.equal(mail.subject, 'Printer');

  assert.deepEqual(normaliseWebhook('whatsapp', null), []);
  assert.deepEqual(normaliseWebhook('unknown', {}), []);
});
