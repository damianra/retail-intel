// Auth endpoint limiters on top of the in-house per-IP counter
// (security.js counts non-GET methods only). The per-account lockout
// stops targeted brute force; these cap distributed spraying.
import { rateLimit } from '../security.js';

export const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
});

export const refreshLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 120,
});
