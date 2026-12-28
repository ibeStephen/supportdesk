'use strict';

const { WebSocketServer, WebSocket } = require('ws');
const jwt = require('jsonwebtoken');
const { config } = require('./config');

/**
 * WebSocket realtime layer.
 *
 * Connect:  ws://host/ws?token=<access-token>
 * Client -> { "type": "subscribe", "conversation_id": "..." }
 *           { "type": "unsubscribe", "conversation_id": "..." }
 *           { "type": "ping" }
 * Server -> { "type": "connected" | "message.created" | "conversation.updated"
 *             | "ticket.updated" | "notification" | "handoff_requested" | "pong",
 *             "data": {...}, "ts": "..." }
 *
 * Events are only ever sent to sockets in the same organisation; conversation
 * events additionally require a subscription (or go to all org staff sockets
 * when no conversation scope is given, e.g. inbox refresh signals).
 */
function createRealtime(httpServer, { path = '/ws' } = {}) {
  const wss = new WebSocketServer({ server: httpServer, path, maxPayload: 64 * 1024 });
  const clients = new Set();

  wss.on('connection', (socket, req) => {
    let user = null;
    try {
      const url = new URL(req.url, 'http://localhost');
      const token = url.searchParams.get('token') || '';
      const payload = jwt.verify(token, config.jwtSecret, { algorithms: ['HS256'] });
      user = { id: payload.sub || payload.id, org_id: payload.org_id, role: payload.role };
      if (!user.id || !user.org_id) throw new Error('incomplete token');
    } catch {
      socket.close(4401, 'unauthorized');
      return;
    }
    const client = { socket, user, subscriptions: new Set(), alive: true };
    clients.add(client);
    send(socket, 'connected', { user_id: user.id, org_id: user.org_id });

    socket.on('pong', () => { client.alive = true; });
    socket.on('message', (raw) => {
      let msg;
      try { msg = JSON.parse(raw.toString()); } catch { return; }
      if (msg.type === 'subscribe' && msg.conversation_id) client.subscriptions.add(String(msg.conversation_id));
      else if (msg.type === 'unsubscribe' && msg.conversation_id) client.subscriptions.delete(String(msg.conversation_id));
      else if (msg.type === 'ping') send(socket, 'pong', {});
    });
    socket.on('close', () => clients.delete(client));
    socket.on('error', () => clients.delete(client));
  });

  const heartbeat = setInterval(() => {
    for (const client of clients) {
      if (!client.alive) { client.socket.terminate(); clients.delete(client); continue; }
      client.alive = false;
      try { client.socket.ping(); } catch { clients.delete(client); }
    }
  }, 30000);
  if (heartbeat.unref) heartbeat.unref();

  function send(socket, type, data) {
    if (socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({ type, data, ts: new Date().toISOString() }));
    }
  }

  function broadcast(orgId, type, data = {}, { conversationId } = {}) {
    let delivered = 0;
    for (const client of clients) {
      if (String(client.user.org_id) !== String(orgId)) continue;
      if (conversationId && !client.subscriptions.has(String(conversationId))) continue;
      send(client.socket, type, data);
      delivered += 1;
    }
    return delivered;
  }

  return {
    broadcast,
    clientCount: () => clients.size,
    close: () => new Promise((resolve) => { clearInterval(heartbeat); wss.close(() => resolve()); }),
  };
}

/** No-op realtime used before the HTTP server exists / in tests. */
const nullRealtime = { broadcast: () => 0, clientCount: () => 0, close: async () => {} };

module.exports = { createRealtime, nullRealtime };
