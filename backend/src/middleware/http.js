'use strict';

const crypto = require('crypto');
const { isUuid } = require('../lib/validation');

/** Attach a request id (honours an inbound X-Request-Id) for log correlation. */
function requestId(req, res, next) {
  req.id = req.headers['x-request-id'] || crypto.randomUUID();
  res.setHeader('X-Request-Id', req.id);
  next();
}

function requestLogger(req, res, next) {
  const started = Date.now();
  res.on('finish', () => {
    if (process.env.NODE_ENV === 'test') return;
    console.log(JSON.stringify({
      ts: new Date().toISOString(), req_id: req.id, method: req.method,
      path: req.originalUrl, status: res.statusCode, ms: Date.now() - started,
      org_id: req.user?.org_id || null, user_id: req.user?.id || null,
    }));
  });
  next();
}

/** 400 when a :id path param is not a UUID (avoids noisy PG cast errors). */
function requireUuidParam(name = 'id') {
  return function guard(req, res, next) {
    if (!isUuid(req.params[name])) return res.status(400).json({ error: 'Invalid id.' });
    return next();
  };
}

/** Wrap an async handler so rejections reach the error middleware. */
function asyncHandler(fn) {
  return function wrapped(req, res, next) {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

class HttpError extends Error {
  constructor(status, message, details) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, next) {
  if (err && err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Request body must be valid JSON.' });
  }
  if (err && err.type === 'entity.too.large') {
    return res.status(413).json({ error: 'Request body is too large.' });
  }
  if (err instanceof HttpError) {
    return res.status(err.status).json({ error: err.message, details: err.details });
  }
  // PostgreSQL constraint violations mapped to client-meaningful statuses.
  if (err && err.code === '23505') return res.status(409).json({ error: 'That record already exists.' });
  if (err && err.code === '23503') return res.status(400).json({ error: 'A referenced record does not exist in your organisation.' });
  if (err && err.code === '23514') return res.status(400).json({ error: 'A field value is not allowed.' });
  if (err && err.code === '22P02') return res.status(400).json({ error: 'Invalid identifier format.' });
  console.error('[error]', req.id || '', err);
  return res.status(500).json({ error: 'Something went wrong on the server.' });
}

function notFound(req, res) {
  res.status(404).json({ error: 'Route not found.' });
}

module.exports = { requestId, requestLogger, requireUuidParam, asyncHandler, HttpError, errorHandler, notFound };
