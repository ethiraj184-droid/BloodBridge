/**
 * Fixed-window IP rate limiter for the local API server.
 */
export function createRateLimiter({
  windowMs = 60_000,
  maxRequests = 300,
  authMaxRequests = 120,
} = {}) {
  const buckets = new Map();

  function sweepExpired(now) {
    if (buckets.size < 1000) return;
    for (const [key, entry] of buckets.entries()) {
      if (entry.resetAt <= now) buckets.delete(key);
    }
  }

  return function checkLimit({ clientIp, path }) {
    const now = Date.now();
    sweepExpired(now);

    const isAuthRoute = path.startsWith('/auth/');
    const limit = isAuthRoute ? authMaxRequests : maxRequests;
    const scope = isAuthRoute ? 'auth' : 'general';
    const key = `${clientIp || 'unknown'}:${scope}`;

    let bucket = buckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      bucket = { count: 0, resetAt: now + windowMs };
      buckets.set(key, bucket);
    }

    bucket.count += 1;
    const remaining = Math.max(0, limit - bucket.count);
    const retryAfterSeconds = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));

    return {
      allowed: bucket.count <= limit,
      limit,
      remaining,
      retryAfterSeconds,
    };
  };
}
