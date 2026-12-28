'use strict';

/**
 * Outbound channel sender stub. Jobs of type 'outbound_message' land here;
 * wire each channel to its provider API using the credentials in .env
 * (WHATSAPP_ACCESS_TOKEN, MESSENGER_PAGE_ACCESS_TOKEN, TELEGRAM_BOT_TOKEN,
 * SMTP_URL). Until then messages are recorded as queued in the DB and the
 * stub logs what it would send, so nothing is silently lost.
 */
async function sendOutboundMessage({ query }, { orgId, conversationId, body, source }) {
  const result = await query(
    `SELECT c.id, c.channel_type, c.external_thread_id, cu.external_id AS customer_external_id
       FROM conversations c LEFT JOIN customers cu ON cu.id = c.customer_id
      WHERE c.org_id = $1 AND c.id = $2`,
    [orgId, conversationId]
  );
  const conversation = result.rows[0];
  if (!conversation) throw new Error('Conversation not found for outbound message');
  // TODO(provider): POST to WhatsApp Cloud API / Messenger Send API /
  // Telegram sendMessage / SMTP here, then mark the message row delivered.
  console.log(JSON.stringify({
    ts: new Date().toISOString(), event: 'outbound_stub', org_id: orgId,
    channel: conversation.channel_type, thread: conversation.external_thread_id,
    source: source || 'agent', body_preview: String(body || '').slice(0, 80),
  }));
  return { queued: true, channel: conversation.channel_type };
}

function registerJobHandlers(queue, deps) {
  queue.process('outbound_message', (payload) => sendOutboundMessage(deps, payload));
  queue.process('notify', async (payload) => {
    console.log(JSON.stringify({ ts: new Date().toISOString(), event: 'notify_stub', ...payload }));
  });
  queue.process('create_ticket_from_conversation', async ({ orgId, conversationId }) => {
    const { query } = deps;
    const conv = await query(
      `SELECT c.*, cu.name AS customer_name FROM conversations c
         LEFT JOIN customers cu ON cu.id = c.customer_id
        WHERE c.org_id = $1 AND c.id = $2`, [orgId, conversationId]);
    const row = conv.rows[0];
    if (!row) return;
    await query(
      `INSERT INTO tickets (org_id, conversation_id, customer_id, title, description, category, priority, assignee_id, team_id, first_response_due_at, resolution_due_at)
       VALUES ($1,$2,$3,$4,$5,'general',$6,$7,$8,$9,$10)`,
      [orgId, conversationId, row.customer_id,
       (row.subject || 'Support request from ' + (row.customer_name || row.channel_type)).slice(0, 200),
       'Created automatically from a ' + row.channel_type + ' conversation.',
       row.priority, row.assignee_id, row.team_id, row.first_response_due_at, row.resolution_due_at]);
  });
}

module.exports = { sendOutboundMessage, registerJobHandlers };
