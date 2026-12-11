/**
 * Lightweight zero-dependency sliding-window rate limiter.
 */
function createRateLimiter({ windowMs = 15 * 60 * 1000, max = 30, message = 'Too many requests. Please try again later.' } = {}) {
  const hits = new Map();

  // Periodic cleanup so memory never grows unbounded
  const timer = setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of hits.entries()) {
      if (entry.resetAt <= now) {
        hits.delete(key);
      }
    }
  }, Math.max(windowMs, 60 * 1000));
  if (typeof timer.unref === 'function') timer.unref();

  return function rateLimit(req, res, next) {
    if (process.env.DISABLE_RATE_LIMIT === 'true') {
      return next();
    }

    const rawIp = req.headers['x-forwarded-for']
      ? String(req.headers['x-forwarded-for']).split(',')[0].trim()
      : (req.socket?.remoteAddress || req.ip || '127.0.0.1');
    const key = `${rawIp.slice(0, 45)}:${req.baseUrl}${req.path}`;
    const now = Date.now();
    const existing = hits.get(key);

    if (!existing || existing.resetAt <= now) {
      hits.set(key, { count: 1, resetAt: now + windowMs });
      return next();
    }

    existing.count += 1;
    if (existing.count > max) {
      const retryAfterSec = Math.ceil((existing.resetAt - now) / 1000);
      res.setHeader('Retry-After', String(retryAfterSec));
      return res.status(429).json({
        success: false,
        status: 'RATE_LIMITED',
        message
      });
    }

    return next();
  };
}

module.exports = { createRateLimiter };
