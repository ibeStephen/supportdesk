'use strict';

const crypto = require('crypto');

/**
 * Webhook signature verification, idempotency keys and payload normalisation
 * for WhatsApp / Messenger (Meta), Telegram and email providers.
 * Pure logic (crypto only) so it is unit-testable without a server.
 *
 * Signature schemes:
 *  - Meta:      X-Hub-Signature-256: sha256=<HMAC-SHA256(appSecret, rawBody)>
 *  - Email:     X-Webhook-Signature: <HMAC-SHA256(secret, rawBody) hex>
 *  - Telegram:  X-Telegram-Bot-Api-Secret-Token: <shared secret> (not HMAC)
 */

function hmacSha256Hex(secret, rawBody) {
  const body = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(String(rawBody ?? ''), 'utf8');
  return crypto.createHmac('sha256', String(secret)).update(body).digest('hex');
}

function timingSafeEqual(a, b) {
  const ba = Buffer.from(String(a ?? ''), 'utf8');
  const bb = Buffer.from(String(b ?? ''), 'utf8');
  if (ba.length !== bb.length || ba.length === 0) return false;
  return crypto.timingSafeEqual(ba, bb);
}

/** Verify an HMAC signature header. Accepts `sha256=<hex>` or bare hex. */
function verifyHmacSignature(secret, rawBody, signatureHeader) {
  if (!secret || !signatureHeader) return false;
  const provided = String(signatureHeader).trim().replace(/^sha256=/i, '');
  if (!/^[0-9a-f]{64}$/i.test(provided)) return false;
  return timingSafeEqual(hmacSha256Hex(secret, rawBody).toLowerCase(), provided.toLowerCase());
}

function verifySharedSecret(expected, provided) {
  if (!expected || !provided) return false;
  return timingSafeEqual(expected, provided);
}

/**
 * Verify a provider webhook. Returns { valid, reason }.
 * `headers` keys are expected lower-cased (as Node/Express provides).
 */
function verifyWebhookSignature(provider, { secret, rawBody, headers = {} } = {}) {
  if (!secret) return { valid: false, reason: 'no_secret_configured' };
  if (provider === 'whatsapp' || provider === 'messenger') {
    const sig = headers['x-hub-signature-256'] || headers['x-hub-signature'];
    return verifyHmacSignature(secret, rawBody, sig)
      ? { valid: true } : { valid: false, reason: 'bad_signature' };
  }
  if (provider === 'telegram') {
    return verifySharedSecret(secret, headers['x-telegram-bot-api-secret-token'])
      ? { valid: true } : { valid: false, reason: 'bad_secret_token' };
  }
  if (provider === 'email') {
    const sig = headers['x-webhook-signature'] || headers['x-signature'];
    return verifyHmacSignature(secret, rawBody, sig)
      ? { valid: true } : { valid: false, reason: 'bad_signature' };
  }
  return { valid: false, reason: 'unknown_provider' };
}

/**
 * Stable idempotency key for an event. Providers resend webhooks; the same
 * event must produce the same key so the DB unique constraint can dedupe.
 * Falls back to a hash of the raw body when the payload has no event id.
 */
function idempotencyKey(provider, payload, rawBody) {
  const eventId = extractEventId(provider, payload);
  if (eventId) return provider + ':' + eventId;
  const hash = crypto.createHash('sha256')
    .update(Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(JSON.stringify(payload ?? {})))
    .digest('hex');
  return provider + ':sha256:' + hash;
}

function extractEventId(provider, payload) {
  if (!payload || typeof payload !== 'object') return null;
  if (provider === 'telegram') return payload.update_id !== undefined ? String(payload.update_id) : null;
  if (provider === 'email') return payload.message_id || payload.messageId || payload['Message-Id'] || null;
  // Meta payloads: first message id / mid found in the entry tree.
  const entries = Array.isArray(payload.entry) ? payload.entry : [];
  for (const entry of entries) {
    for (const change of entry.changes || []) {
      const msg = change.value && Array.isArray(change.value.messages) && change.value.messages[0];
      if (msg && msg.id) return String(msg.id);
      const status = change.value && Array.isArray(change.value.statuses) && change.value.statuses[0];
      if (status && status.id) return 'status:' + status.id + ':' + (status.status || '');
    }
    for (const event of entry.messaging || []) {
      if (event.message && event.message.mid) return String(event.message.mid);
      if (event.postback && event.postback.mid) return String(event.postback.mid);
    }
  }
  return payload.id ? String(payload.id) : null;
}

/**
 * Normalise a provider payload into zero or more inbound messages:
 * { channelType, externalThreadId, externalMessageId, customer: {externalId,
 * name, email, phone}, body, kind, timestamp, raw }
 */
function normaliseWebhook(provider, payload) {
  if (!payload || typeof payload !== 'object') return [];
  if (provider === 'whatsapp') return normaliseWhatsApp(payload);
  if (provider === 'messenger') return normaliseMessenger(payload);
  if (provider === 'telegram') return normaliseTelegram(payload);
  if (provider === 'email') return normaliseEmail(payload);
  return [];
}

function normaliseWhatsApp(payload) {
  const out = [];
  for (const entry of payload.entry || []) {
    for (const change of entry.changes || []) {
      const value = change.value || {};
      const contacts = value.contacts || [];
      for (const msg of value.messages || []) {
        const contact = contacts.find((c) => c.wa_id === msg.from) || contacts[0] || {};
        out.push({
          channelType: 'whatsapp',
          externalThreadId: msg.from,
          externalMessageId: msg.id || null,
          customer: { externalId: msg.from, name: contact.profile && contact.profile.name, phone: msg.from },
          body: (msg.text && msg.text.body) || msg.caption || '[' + (msg.type || 'message') + ']',
          kind: msg.type === 'text' || !msg.type ? 'text' : 'file',
          timestamp: msg.timestamp ? new Date(Number(msg.timestamp) * 1000) : null,
          raw: msg,
        });
      }
    }
  }
  return out;
}

function normaliseMessenger(payload) {
  const out = [];
  for (const entry of payload.entry || []) {
    for (const event of entry.messaging || []) {
      if (!event.message || event.message.is_echo) continue;
      const senderId = event.sender && event.sender.id;
      out.push({
        channelType: 'messenger',
        externalThreadId: senderId,
        externalMessageId: event.message.mid || null,
        customer: { externalId: senderId, name: null },
        body: event.message.text || '[attachment]',
        kind: event.message.text ? 'text' : 'file',
        timestamp: event.timestamp ? new Date(event.timestamp) : null,
        raw: event,
      });
    }
  }
  return out;
}

function normaliseTelegram(payload) {
  const msg = payload.message || payload.edited_message;
  if (!msg || !msg.chat) return [];
  const from = msg.from || {};
  const name = [from.first_name, from.last_name].filter(Boolean).join(' ') || from.username || null;
  return [{
    channelType: 'telegram',
    externalThreadId: String(msg.chat.id),
    externalMessageId: msg.message_id !== undefined ? String(msg.chat.id) + ':' + msg.message_id : null,
    customer: { externalId: from.id !== undefined ? String(from.id) : String(msg.chat.id), name },
    body: msg.text || msg.caption || '[attachment]',
    kind: msg.text ? 'text' : 'file',
    timestamp: msg.date ? new Date(msg.date * 1000) : null,
    raw: msg,
  }];
}

function normaliseEmail(payload) {
  const from = payload.from || payload.sender || payload.From || '';
  const emailMatch = String(from).match(/<([^>]+)>/);
  const email = (emailMatch ? emailMatch[1] : String(from)).trim().toLowerCase() || null;
  const name = emailMatch ? String(from).replace(/<[^>]+>/, '').trim().replace(/^"|"$/g, '') : null;
  const body = payload.text || payload.body || payload['body-plain'] || payload.html || '';
  if (!email && !body) return [];
  return [{
    channelType: 'email',
    externalThreadId: payload.thread_id || payload['In-Reply-To'] || email,
    externalMessageId: extractEventId('email', payload),
    customer: { externalId: email, name, email },
    subject: payload.subject || payload.Subject || null,
    body: String(body).slice(0, 10000),
    kind: 'text',
    timestamp: payload.date ? new Date(payload.date) : null,
    raw: payload,
  }];
}

/**
 * In-memory idempotency store (single instance / tests). The database
 * webhook_events unique constraint is the source of truth in production;
 * this mirrors its semantics: first sight wins, repeats are duplicates.
 */
class IdempotencyStore {
  constructor({ ttlMs = 24 * 60 * 60 * 1000, now = () => Date.now() } = {}) {
    this.ttlMs = ttlMs;
    this.now = now;
    this.seen = new Map();
  }
  /** Returns true when the key is new (process it), false for a duplicate. */
  claim(key) {
    this.prune();
    if (this.seen.has(key)) return false;
    this.seen.set(key, this.now());
    return true;
  }
  has(key) { this.prune(); return this.seen.has(key); }
  prune() {
    const cutoff = this.now() - this.ttlMs;
    for (const [key, at] of this.seen) if (at < cutoff) this.seen.delete(key);
  }
  get size() { return this.seen.size; }
}

module.exports = {
  hmacSha256Hex, timingSafeEqual, verifyHmacSignature, verifySharedSecret,
  verifyWebhookSignature, idempotencyKey, extractEventId,
  normaliseWebhook, IdempotencyStore,
};
