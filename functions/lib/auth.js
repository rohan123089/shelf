'use strict';

/**
 * Shared invoke auth for HTTPS functions.
 * Set SHELF_FN_KEY in the function environment (Firebase secrets / params).
 */
const crypto = require('crypto');
const { failures, clientId } = require('./guard');

/** Constant-time compare of two secrets (hashed first so lengths do not leak). */
function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !a || !b) return false;
  const ha = crypto.createHash('sha256').update(a).digest();
  const hb = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(ha, hb);
}

function expectedKey() {
  return process.env.SHELF_FN_KEY || '';
}

function readKey(req) {
  const h = req.get('x-shelf-fn-key') || req.get('X-Shelf-Fn-Key') || '';
  if (h) return String(h).trim();
  const auth = req.get('authorization') || '';
  const m = /^Bearer\s+(.+)$/i.exec(auth);
  return m ? m[1].trim() : '';
}

function assertKey(req, res) {
  const want = expectedKey();
  if (!want) {
    res.status(503).json({
      error: 'SHELF_FN_KEY is not set on the function. Deploy with the secret.',
    });
    return false;
  }
  const got = readKey(req);
  const who = clientId(req);
  if (!safeEqual(got, want)) {
    if (!failures.hit(who)) {
      res.status(429).json({ error: 'Too many failed attempts. Try again later.' });
      return false;
    }
    res.status(401).json({ error: 'Unauthorized. Send X-Shelf-Fn-Key.' });
    return false;
  }
  return true;
}

module.exports = { safeEqual, assertKey, expectedKey, readKey };
