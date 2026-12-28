'use strict';

try {
  // Load backend/.env when present; real environment variables win.
  require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
} catch { /* dotenv is a declared dependency; ignore if unavailable in tests */ }

/** Central, validated view of environment configuration. */

function int(value, fallback) {
  const n = Number.parseInt(value, 10);
  return Number.isFinite(n) ? n : fallback;
}
function bool(value, fallback = false) {
  if (value === undefined) return fallback;
  return ['1', 'true', 'yes', 'on'].includes(String(value).toLowerCase());
}
function list(value, fallback) {
  if (!value) return fallback;
  return String(value).split(',').map((s) => s.trim()).filter(Boolean);
}

const config = {
  env: process.env.NODE_ENV || 'development',
  isProd: process.env.NODE_ENV === 'production',
  port: int(process.env.PORT, 4000),
  host: process.env.HOST || '0.0.0.0',
  trustProxy: int(process.env.TRUST_PROXY, 0),
  databaseUrl: process.env.DATABASE_URL || '',
  databaseSsl: bool(process.env.DATABASE_SSL),
  pg: {
    max: int(process.env.PG_POOL_MAX, 20),
    idleTimeoutMillis: int(process.env.PG_IDLE_TIMEOUT_MS, 30000),
    connectionTimeoutMillis: int(process.env.PG_CONNECTION_TIMEOUT_MS, 5000),
  },
  jwtSecret: process.env.JWT_SECRET || '',
  jwtRefreshSecret: process.env.JWT_REFRESH_SECRET || process.env.JWT_SECRET || '',
  accessTokenTtl: process.env.ACCESS_TOKEN_TTL || '15m',
  refreshTokenTtlDays: int(process.env.REFRESH_TOKEN_TTL_DAYS, 30),
  bcryptRounds: int(process.env.BCRYPT_ROUNDS, 12),
  corsOrigins: list(process.env.CORS_ORIGINS, ['http://localhost:4000', 'http://127.0.0.1:4000']),
  bodyLimit: process.env.BODY_LIMIT || '1mb',
  rateLimit: {
    windowMs: int(process.env.RATE_LIMIT_WINDOW_MS, 60000),
    max: int(process.env.RATE_LIMIT_MAX, 300),
    authMax: int(process.env.AUTH_RATE_LIMIT_MAX, 20),
    webhookMax: int(process.env.WEBHOOK_RATE_LIMIT_MAX, 600),
  },
  queueDriver: process.env.QUEUE_DRIVER || 'memory',
  redisUrl: process.env.REDIS_URL || '',
  queueConcurrency: int(process.env.QUEUE_CONCURRENCY, 5),
  slaSweepIntervalMs: int(process.env.SLA_SWEEP_INTERVAL_MS, 300000),
  webhooks: {
    defaultOrgId: process.env.WEBHOOK_DEFAULT_ORG_ID || '',
    metaAppSecret: process.env.META_APP_SECRET || '',
    whatsappVerifyToken: process.env.WHATSAPP_VERIFY_TOKEN || '',
    messengerVerifyToken: process.env.MESSENGER_VERIFY_TOKEN || '',
    telegramSecret: process.env.TELEGRAM_WEBHOOK_SECRET || '',
    emailSecret: process.env.EMAIL_WEBHOOK_SECRET || '',
    allowUnsigned: bool(process.env.WEBHOOK_ALLOW_UNSIGNED),
  },
  chatbot: {
    enabled: bool(process.env.CHATBOT_ENABLED, true),
    handoffThreshold: Number(process.env.CHATBOT_HANDOFF_THRESHOLD) || 0.45,
  },
};

/** Fail fast in production on missing secrets; warn in development. */
function assertConfig(log = console) {
  const problems = [];
  if (!config.databaseUrl) problems.push('DATABASE_URL is not set');
  if (!config.jwtSecret || config.jwtSecret.startsWith('change-me')) problems.push('JWT_SECRET is not set to a real secret');
  if (!config.jwtRefreshSecret || config.jwtRefreshSecret.startsWith('change-me')) problems.push('JWT_REFRESH_SECRET is not set to a real secret');
  if (config.jwtSecret && config.jwtSecret === config.jwtRefreshSecret) problems.push('JWT_SECRET and JWT_REFRESH_SECRET should differ');
  if (problems.length && config.isProd) throw new Error('Invalid configuration: ' + problems.join('; '));
  problems.forEach((p) => log.warn('[config] ' + p));
  return problems;
}

module.exports = { config, assertConfig };
