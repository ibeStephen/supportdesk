'use strict';

const express = require('express');
const { query, withTransaction } = require('../db');
const { config } = require('../config');
const { asyncHandler, HttpError } = require('../middleware/http');
const { isUuid } = require('../lib/validation');
const { verifyWebhookSignature, idempotencyKey, extractEventId, normaliseWebhook } = require('../lib/webhook');
const { slaDeadlines } = require('../lib/sla');
const chatbot = require('../lib/chatbot');
const { runAutomations } = require('../services/automationRunner');
const { writeAudit } = require('../lib/audit');

const router = express.Router();
const PROVIDERS = ['whatsapp', 'messenger', 'telegram', 'email'];

function secretFor(provider) {
  switch (provider) {
    case 'whatsapp':
    case 'messenger': return config.webhooks.metaAppSecret;
    case 'telegram': return config.webhooks.telegramSecret;
    case 'email': return config.webhooks.emailSecret;
    default: return '';
  }
}

// GET /api/webhooks/:provider -- Meta subscription verification handshake.
router.get('/:provider', (req, res) => {
  const { provider } = req.params;
  if (!PROVIDERS.includes(provider)) return res.status(404).json({ error: 'Unknown provider.' });
  const expected = provider === 'whatsapp'
    ? config.webhooks.whatsappVerifyToken
    : config.webhooks.messengerVerifyToken;
  const mode = req.query['hub.mode'];
  const token = req.query['hub.verify_token'];
  const challenge = req.query['hub.challenge'];
  if (mode === 'subscribe' && expected && token === expected) {
    return res.status(200).send(String(challenge || ''));
  }
  return res.status(403).json({ error: 'Verification failed.' });
});

/** Work out which organisation an inbound event belongs to. */
async function resolveOrgId(req, provider, payload) {
  const hinted = req.headers['x-org-id'] || req.query.org_id;
  if (isUuid(hinted)) return hinted;
  // Provider account id -> channels.external_id -> org.
  let externalId = null;
  if (provider === 'whatsapp') {
    externalId = payload?.entry?.[0]?.changes?.[0]?.value?.metadata?.phone_number_id || null;
  } else if (provider === 'messenger') {
    externalId = payload?.entry?.[0]?.id || null;
  } else if (provider === 'email') {
    externalId = payload?.to || payload?.recipient || null;
  }
  if (externalId) {
    const channel = await query(
      'SELECT org_id FROM channels WHERE type = $1 AND external_id = $2 AND is_active LIMIT 1',
      [provider, String(externalId)]
    );
    if (channel.rows[0]) return channel.rows[0].org_id;
  }
  return isUuid(config.webhooks.defaultOrgId) ? config.webhooks.defaultOrgId : null;
}

async function ingestMessage(deps, orgId, provider, normalised) {
  const { queue, realtime } = deps;
  const result = await withTransaction(async (client) => {
    const channel = await client.query(
      'SELECT * FROM channels WHERE org_id = $1 AND type = $2 AND is_active ORDER BY created_at ASC LIMIT 1',
      [orgId, provider]
    );
    const channelRow = channel.rows[0] || null;

    let customerId;
    if (normalised.customer.externalId) {
      const customer = await client.query(
        `INSERT INTO customers (org_id, name, email, phone, external_id, source_channel)
         VALUES ($1,$2,$3,$4,$5,$6)
         ON CONFLICT (org_id, source_channel, external_id)
         DO UPDATE SET name = COALESCE(EXCLUDED.name, customers.name),
                       email = COALESCE(EXCLUDED.email, customers.email),
                       phone = COALESCE(EXCLUDED.phone, customers.phone)
         RETURNING id`,
        [orgId, normalised.customer.name || null, normalised.customer.email || null,
         normalised.customer.phone || null, String(normalised.customer.externalId), provider]
      );
      customerId = customer.rows[0].id;
    } else {
      const customer = await client.query(
        'INSERT INTO customers (org_id, name, email, phone, source_channel) VALUES ($1,$2,$3,$4,$5) RETURNING id',
        [orgId, normalised.customer.name || null, normalised.customer.email || null,
         normalised.customer.phone || null, provider]
      );
      customerId = customer.rows[0].id;
    }

    const deadlines = slaDeadlines(new Date(), 'medium');
    const conversation = await client.query(
      `INSERT INTO conversations
         (org_id, customer_id, channel_id, channel_type, external_thread_id, subject, team_id,
          first_response_due_at, resolution_due_at, last_message_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9, now())
       ON CONFLICT (org_id, channel_type, external_thread_id)
       DO UPDATE SET last_message_at = now(),
                     status = CASE WHEN conversations.status IN ('resolved','closed') THEN 'open' ELSE conversations.status END,
                     resolved_at = CASE WHEN conversations.status IN ('resolved','closed') THEN NULL ELSE conversations.resolved_at END
       RETURNING *, (xmax = 0) AS is_new`,
      [orgId, customerId, channelRow?.id || null, provider,
       normalised.externalThreadId ? String(normalised.externalThreadId) : null,
       normalised.subject ? String(normalised.subject).slice(0, 300) : null,
       channelRow?.team_id || null, deadlines.firstResponseDueAt, deadlines.resolutionDueAt]
    );
    const conv = conversation.rows[0];

    const message = await client.query(
      `INSERT INTO messages
         (org_id, conversation_id, sender_type, customer_id, direction, kind, body, external_id, metadata)
       VALUES ($1,$2,'customer',$3,'inbound',$4,$5,$6,$7::jsonb)
       ON CONFLICT (org_id, external_id) DO NOTHING
       RETURNING *`,
      [orgId, conv.id, customerId, normalised.kind || 'text',
       String(normalised.body || '').slice(0, 10000),
       normalised.externalMessageId ? String(normalised.externalMessageId) : null,
       JSON.stringify({ provider })]
    );
    return { conversation: conv, message: message.rows[0] || null, channel: channelRow };
  });

  if (!result.message) return { duplicate: true, conversationId: result.conversation.id };

  realtime?.broadcast(orgId, 'message.created', { message: result.message }, { conversationId: result.conversation.id });
  realtime?.broadcast(orgId, result.conversation.is_new ? 'conversation.created' : 'conversation.updated',
    { conversation: result.conversation });

  const context = { ...result.conversation, body: normalised.body, channel_type: provider };
  if (result.conversation.is_new) {
    await runAutomations(deps, { orgId, triggerType: 'conversation_created', context });
  }
  await runAutomations(deps, { orgId, triggerType: 'message_received', context });

  // Chatbot first response, when enabled for the channel.
  const chatbotEnabled = config.chatbot.enabled
    && result.channel?.settings?.chatbot_enabled !== false
    && !result.conversation.assignee_id;
  if (chatbotEnabled) {
    const reply = chatbot.respond(normalised.body, { threshold: config.chatbot.handoffThreshold });
    if (reply.action === 'reply' && reply.reply) {
      const botMessage = await query(
        `INSERT INTO messages (org_id, conversation_id, sender_type, direction, body, delivery_status, metadata)
         VALUES ($1,$2,'bot','outbound',$3,'queued',$4::jsonb) RETURNING *`,
        [orgId, result.conversation.id, reply.reply, JSON.stringify({ intent: reply.intent, confidence: reply.confidence })]
      );
      await query(
        'UPDATE conversations SET first_responded_at = COALESCE(first_responded_at, now()), last_message_at = now() WHERE org_id = $1 AND id = $2',
        [orgId, result.conversation.id]
      );
      realtime?.broadcast(orgId, 'message.created', { message: botMessage.rows[0] }, { conversationId: result.conversation.id });
      await queue?.enqueue('outbound_message', {
        orgId, conversationId: result.conversation.id, body: reply.reply, source: 'chatbot',
      }).catch((err) => console.error('[queue] chatbot outbound failed:', err.message));
    } else if (reply.action === 'handoff') {
      realtime?.broadcast(orgId, 'handoff_requested', { conversation_id: result.conversation.id, intent: reply.intent });
    }
  }
  return { duplicate: false, conversationId: result.conversation.id, messageId: result.message.id };
}

// POST /api/webhooks/:provider -- signed, idempotent inbound events.
router.post('/:provider', asyncHandler(async (req, res) => {
  const { provider } = req.params;
  if (!PROVIDERS.includes(provider)) throw new HttpError(404, 'Unknown provider.');
  const payload = req.body && typeof req.body === 'object' ? req.body : {};
  const rawBody = req.rawBody || Buffer.from(JSON.stringify(payload));
  const secret = secretFor(provider);

  let signatureValid = false;
  if (secret) {
    signatureValid = verifyWebhookSignature(provider, { secret, rawBody, headers: req.headers }).valid;
  } else if (config.webhooks.allowUnsigned && !config.isProd) {
    signatureValid = false; // accepted for local testing, recorded as unsigned
  } else {
    throw new HttpError(503, 'Webhook secret is not configured for ' + provider + '.');
  }

  const key = idempotencyKey(provider, payload, rawBody);
  const orgId = await resolveOrgId(req, provider, payload).catch(() => null);

  // Claim the event first: the unique constraint makes redelivery a no-op.
  const claimed = await query(
    `INSERT INTO webhook_events (org_id, provider, event_id, idempotency_key, signature_valid, status, payload)
     VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb)
     ON CONFLICT (provider, idempotency_key) DO NOTHING
     RETURNING id`,
    [orgId, provider, extractEventId(provider, payload), key, signatureValid,
     signatureValid || !secret ? 'received' : 'failed', JSON.stringify(payload)]
  );
  let eventRowId = claimed.rows[0]?.id;
  if (!eventRowId) {
    // Redelivery. A previously rejected (bad-signature) event may still be
    // legitimately delivered later, so let a now-valid signature reprocess;
    // anything else is a true duplicate. Bad signatures always get a 401.
    if (secret && !signatureValid) throw new HttpError(401, 'Invalid webhook signature.');
    const existing = await query(
      'SELECT id, status FROM webhook_events WHERE provider = $1 AND idempotency_key = $2',
      [provider, key]
    );
    if (existing.rows[0]?.status === 'failed' && signatureValid) {
      eventRowId = existing.rows[0].id;
      await query(
        "UPDATE webhook_events SET status = 'received', signature_valid = TRUE, org_id = $2, error = NULL WHERE id = $1",
        [eventRowId, orgId]
      );
    } else {
      return res.status(200).json({ ok: true, duplicate: true });
    }
  }

  if (secret && !signatureValid) {
    await writeAudit(query, { orgId, actorType: 'webhook', action: 'webhook.bad_signature', entityType: 'webhook_event', entityId: eventRowId, metadata: { provider }, ip: req.ip });
    throw new HttpError(401, 'Invalid webhook signature.');
  }
  if (!orgId) {
    await query("UPDATE webhook_events SET status = 'ignored', error = 'No organisation resolved', processed_at = now() WHERE id = $1", [eventRowId]);
    console.warn('[webhook] no org resolved for', provider, 'event', key);
    return res.status(200).json({ ok: true, ignored: true, reason: 'no_organisation' });
  }

  const deps = { query, queue: req.app.locals.queue, realtime: req.app.locals.realtime };
  try {
    const messages = normaliseWebhook(provider, payload);
    const results = [];
    for (const normalised of messages) {
      results.push(await ingestMessage(deps, orgId, provider, normalised));
    }
    await query(
      "UPDATE webhook_events SET status = $2, processed_at = now() WHERE id = $1",
      [eventRowId, messages.length ? 'processed' : 'ignored']
    );
    return res.status(200).json({ ok: true, processed: results.length, results });
  } catch (err) {
    await query(
      "UPDATE webhook_events SET status = 'failed', error = $2, processed_at = now() WHERE id = $1",
      [eventRowId, String(err.message || err).slice(0, 500)]
    ).catch(() => {});
    throw err;
  }
}));

module.exports = router;
