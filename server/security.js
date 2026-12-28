// Base security with no new dependencies:
// - securityHeaders: minimal headers against MIME-sniffing/clickjacking.
// - rateLimit: in-memory per-IP counter for writing methods
//   (POST/PUT/DELETE) — slows write spam. The app is single-process,
//   so a Map is enough; multi-instance would need a shared store.

export function securityHeaders(req, res, next) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
}

// Limits only writes: GET reads stay free.
export function rateLimit({ windowMs = 60_000, max = 20 } = {}) {
  const hits = new Map(); // ip → recent timestamps
  return (req, res, next) => {
    if (req.method === 'GET' || req.method === 'HEAD') return next();
    const now = Date.now();
    const key = req.ip ?? 'unknown';
    const list = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
    // Lazy eviction: expired entries out; if the Map grows too much
    // (flood from many IPs), purge expired ones — single-process
    // bounded, no timers needed.
    if (hits.size > 5000) {
      for (const [k, ts] of hits) {
        if (!ts.length || now - ts[ts.length - 1] > windowMs) hits.delete(k);
      }
    }
    if (list.length >= max) {
      hits.set(key, list);
      const retryAfter = Math.max(1, Math.ceil((list[0] + windowMs - now) / 1000));
      return res
        .status(429)
        .set('Retry-After', retryAfter)
        .json({ error: 'too many requests — try again in a few seconds' });
    }
    list.push(now);
    hits.set(key, list);
    next();
  };
}

// Validation helper: cuts absurdly long strings before persisting
// (the 2mb JSON limit is not enough for free-form fields).
export const capString = (v, max) =>
  typeof v === 'string' && v.length > max ? v.slice(0, max) : v;
