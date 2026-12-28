'use strict';

const http = require('http');
const { config, assertConfig } = require('./config');
const { pool, query } = require('./db');
const { createApp } = require('./app');
const { createRealtime, nullRealtime } = require('./realtime');
const { createQueue } = require('./lib/queue');
const { startSlaSweep } = require('./jobs/slaSweep');

function start() {
  assertConfig();
  const queue = createQueue(config);
  // Realtime needs the HTTP server, which needs the app: create the app with
  // a placeholder, then swap in the real broadcaster before listening.
  const app = createApp({ queue, realtime: nullRealtime });
  const server = http.createServer(app);
  const realtime = createRealtime(server, { path: '/ws' });
  app.locals.realtime = realtime;

  const sweepTimer = startSlaSweep({ query, queue, realtime }, config.slaSweepIntervalMs);

  server.listen(config.port, config.host, () => {
    console.log(`SupportDesk Pro API listening on http://${config.host}:${config.port} (${config.env})`);
    console.log('WebSocket endpoint: /ws?token=<access-token>');
  });

  let shuttingDown = false;
  async function shutdown(signal) {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[server] ${signal} received, shutting down gracefully`);
    if (sweepTimer) clearInterval(sweepTimer);
    server.close(async () => {
      try {
        await realtime.close();
        await queue.close();
        await pool.end();
      } finally {
        process.exit(0);
      }
    });
    setTimeout(() => process.exit(1), 10000).unref();
  }
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
  return { app, server, realtime, queue };
}

if (require.main === module) start();

module.exports = { start };
