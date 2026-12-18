'use strict';

/**
 * Input checks, CORS and a small rate limiter for the HTTPS functions.
 * Pure (no Firebase imports) so tests can load it directly.
 */

const CHANNEL_RE = /^[A-Za-z0-9_-]{2,64}$/;
const TOKEN_RE = /^[A-Za-z0-9:_\-.]{20,4096}$/;

function validChannel(c) { return typeof c === 'string' && CHANNEL_RE.test(c); }
function validToken(t) { return typeof t === 'string' && TOKEN_RE.test(t); }

function str(v, max) {
  if (v == null) return '';
  if (typeof v === 'object') return '';
  return String(v).slice(0, max);
}

/** Fixed-size, string-only envelope. Unknown keys are dropped. */
function cleanEnvelope(body, defaults) {
  const b = body && typeof body === 'object' ? body : {};
  const d = defaults || {};
  return {
    kind: str(b.kind, 32) || d.kind || 'push',
    title: str(b.title, 100) || d.title || '',
    body: str(b.body, 500) || d.body || '',
    app: str(b.app, 64) || d.app || '',
  };
}

/**
 * CORS is off unless ALLOWED_ORIGINS lists origins (comma separated) or is '*'.
 * Phone calls come from native code, which does not need CORS at all.
 */
function corsHeaders(req) {
  const list = String(process.env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
  const h = {};
  if (!list.length) return h;
  const origin = req.get('origin') || '';
  if (list.includes('*')) h['Access-Control-Allow-Origin'] = '*';
  else if (origin && list.includes(origin)) { h['Access-Control-Allow-Origin'] = origin; h.Vary = 'Origin'; }
  else return h;
  h['Access-Control-Allow-Headers'] = 'Content-Type, X-Shelf-Fn-Key, Authorization';
  h['Access-Control-Allow-Methods'] = 'POST, OPTIONS';
  return h;
}

/** Fixed-window counter per key. Per instance only: a speed bump, not a quota. */
function makeRateLimiter(opts) {
  const limit = (opts && opts.limit) || 30;
  const windowMs = (opts && opts.windowMs) || 60000;
  const maxKeys = 5000;
  let m = new Map();
  return {
    hit(key, now) {
      const t = now == null ? Date.now() : now;
      const e = m.get(key);
      if (!e || t - e.start >= windowMs) {
        if (m.size >= maxKeys) m = new Map();
        m.set(key, { start: t, n: 1 });
        return true;
      }
      e.n++;
      return e.n <= limit;
    },
    reset() { m = new Map(); },
  };
}

const failures = makeRateLimiter({ limit: 20, windowMs: 60000 });
const requests = makeRateLimiter({ limit: 120, windowMs: 60000 });

function clientId(req) { return String(req.ip || req.get('x-forwarded-for') || 'unknown').split(',')[0].trim(); }
function resetLimiters() { failures.reset(); requests.reset(); }

module.exports = {
  validChannel, validToken, cleanEnvelope, corsHeaders, makeRateLimiter,
  failures, requests, clientId, resetLimiters,
};
