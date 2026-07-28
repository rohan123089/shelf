'use strict';

/**
 * Shared invoke auth for HTTPS functions.
 * Set SHELF_FN_KEY in the function environment (Firebase secrets / params).
 */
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
  if (!got || got !== want) {
    res.status(401).json({ error: 'Unauthorized. Send X-Shelf-Fn-Key.' });
    return false;
  }
  return true;
}

module.exports = { assertKey, expectedKey, readKey };
