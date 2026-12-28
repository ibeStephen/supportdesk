'use strict';

/**
 * Fixed-window in-memory rate limiter (per IP + bucket). Correct for a
 * single instance; behind multiple instances put the same limits in nginx
 * (see deploy/nginx.conf.example) or back this with Redis.
 */
function createRateLimiter({ windowMs = 60000, max = 300, keyGenerator } = {}) {
  const buckets = new Map();
  const timer = setInterval(() => {
    const cutoff = Date.now() - windowMs;
    for (const [key, bucket] of buckets) if (bucket.resetAt <= cutoff) buckets.delete(key);
  }, windowMs);
  if (timer.unref) timer.unref();

  return function rateLimiter(req, res, next) {
    const key = keyGenerator ? keyGenerator(req) : (req.ip || req.socket?.remoteAddress || 'unknown');
    const now = Date.now();
    let bucket = buckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      bucket = { count: 0, resetAt: now + windowMs };
      buckets.set(key, bucket);
    }
    bucket.count += 1;
    const remaining = Math.max(0, max - bucket.count);
    res.setHeader('X-RateLimit-Limit', String(max));
    res.setHeader('X-RateLimit-Remaining', String(remaining));
    res.setHeader('X-RateLimit-Reset', String(Math.ceil(bucket.resetAt / 1000)));
    if (bucket.count > max) {
      res.setHeader('Retry-After', String(Math.max(1, Math.ceil((bucket.resetAt - now) / 1000))));
      return res.status(429).json({ error: 'Too many requests. Please slow down and retry.' });
    }
    return next();
  };
}

module.exports = { createRateLimiter };
