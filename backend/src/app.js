'use strict';

const path = require('path');
const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const { config } = require('./config');
const { query, healthCheck } = require('./db');
const { createQueue } = require('./lib/queue');
const { nullRealtime } = require('./realtime');
const { registerJobHandlers } = require('./services/outbound');
const { createRateLimiter } = require('./middleware/rateLimit');
const { requestId, requestLogger, errorHandler, notFound } = require('./middleware/http');

const authRoutes = require('./routes/auth');
const organizationRoutes = require('./routes/organizations');
const userRoutes = require('./routes/users');
const conversationRoutes = require('./routes/conversations');
const ticketRoutes = require('./routes/tickets');
const kbRoutes = require('./routes/kb');
const automationRoutes = require('./routes/automations');
const reportRoutes = require('./routes/reports');
const webhookRoutes = require('./routes/webhooks');
const chatbotRoutes = require('./routes/chatbot');
const { teams, departments, channels, customers, assets } = require('./routes/resources');

const FRONTEND_ROOT = path.resolve(__dirname, '..', '..');
// Paths that live beside index.html but must never be served over HTTP.
const STATIC_DENY = [/^\/backend(\/|$)/, /^\/deploy(\/|$)/, /^\/\.github(\/|$)/,
  /^\/docker-compose\.ya?ml$/, /^\/Dockerfile/, /^\/\.env/, /^\/\.git(\/|$)/];

function createApp({ queue, realtime } = {}) {
  const app = express();
  app.disable('x-powered-by');
  if (config.trustProxy) app.set('trust proxy', config.trustProxy);

  app.locals.queue = queue || createQueue(config);
  app.locals.realtime = realtime || nullRealtime;
  registerJobHandlers(app.locals.queue, { query });

  app.use(requestId);
  app.use(requestLogger);
  app.use(helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        // The bundled frontend is a single self-contained index.html.
        scriptSrc: ["'self'", "'unsafe-inline'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:', 'https:'],
        connectSrc: ["'self'", 'ws:', 'wss:'],
        objectSrc: ["'none'"],
        frameAncestors: ["'none'"],
      },
    },
    crossOriginEmbedderPolicy: false,
  }));
  app.use(cors({
    credentials: true,
    origin(origin, callback) {
      if (!origin) return callback(null, true); // curl / server-to-server / webhooks
      if (config.corsOrigins.includes(origin)) return callback(null, true);
      if (!config.isProd && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) return callback(null, true);
      return callback(new Error('Origin not allowed by CORS'));
    },
  }));

  const captureRawBody = (req, res, buf) => { req.rawBody = Buffer.from(buf); };
  app.use(express.json({ limit: config.bodyLimit, verify: captureRawBody }));
  app.use(express.urlencoded({ extended: false, limit: config.bodyLimit, verify: captureRawBody }));

  const globalLimiter = createRateLimiter({ windowMs: config.rateLimit.windowMs, max: config.rateLimit.max });
  const authLimiter = createRateLimiter({ windowMs: config.rateLimit.windowMs, max: config.rateLimit.authMax });
  const webhookLimiter = createRateLimiter({ windowMs: config.rateLimit.windowMs, max: config.rateLimit.webhookMax });
  app.use('/api', (req, res, next) => (req.path.startsWith('/webhooks') ? next() : globalLimiter(req, res, next)));

  // Liveness (process up) vs readiness (database reachable).
  app.get('/healthz', (req, res) => res.json({ status: 'ok', uptime_s: Math.round(process.uptime()) }));
  app.get('/api/health', async (req, res) => {
    const dbOk = await healthCheck();
    const body = {
      status: dbOk ? 'ok' : 'degraded',
      database: dbOk ? 'connected' : 'unavailable',
      queue: app.locals.queue.stats(),
      websocket_clients: app.locals.realtime.clientCount(),
      version: process.env.npm_package_version || '2.0.0',
      timestamp: new Date().toISOString(),
    };
    return res.status(dbOk ? 200 : 503).json(body);
  });
  app.get('/api', (req, res) => res.json({
    name: 'SupportDesk Pro API', version: '2.0.0',
    resources: ['auth', 'organizations/current', 'users', 'teams', 'departments', 'channels',
      'customers', 'conversations', 'tickets', 'kb', 'automations', 'assets', 'reports',
      'chatbot', 'webhooks/:provider', 'health'],
    websocket: '/ws?token=<access-token>',
  }));

  app.use('/api/auth', authLimiter, authRoutes);
  app.use('/api/organizations', organizationRoutes);
  app.use('/api/users', userRoutes);
  app.use('/api/teams', teams);
  app.use('/api/departments', departments);
  app.use('/api/channels', channels);
  app.use('/api/customers', customers);
  app.use('/api/conversations', conversationRoutes);
  app.use('/api/tickets', ticketRoutes);
  app.use('/api/kb', kbRoutes);
  app.use('/api/automations', automationRoutes);
  app.use('/api/assets', assets);
  app.use('/api/reports', reportRoutes);
  app.use('/api/chatbot', chatbotRoutes);
  app.use('/api/webhooks', webhookLimiter, webhookRoutes);
  app.use('/api', notFound);

  // Frontend: static files from the repo root (index.html), minus the
  // backend/deploy/CI paths that share that directory.
  app.use((req, res, next) => {
    if (STATIC_DENY.some((re) => re.test(req.path))) return res.status(404).json({ error: 'Not found.' });
    return next();
  });
  app.use(express.static(FRONTEND_ROOT, { index: 'index.html', dotfiles: 'ignore', maxAge: config.isProd ? '1h' : 0 }));
  app.get('*', (req, res, next) => {
    if (req.method !== 'GET' || !req.accepts('html')) return next();
    return res.sendFile(path.join(FRONTEND_ROOT, 'index.html'));
  });

  app.use(errorHandler);
  return app;
}

module.exports = { createApp, FRONTEND_ROOT };
