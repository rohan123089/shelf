'use strict';

/**
 * Shelf Cloud Functions — shared wake path + HTTPS for Net.call('shelf_fn', …).
 *
 * Add a new capability:
 *   1. Implement logic here (or in lib/).
 *   2. When the phone should wake, call pushToChannel(channel, envelope).
 *   3. Optionally export an onRequest so tools can Net.call('shelf_fn', '/name', …).
 *
 * Auth: X-Shelf-Fn-Key (secret SHELF_FN_KEY). Same key the phone pastes under Connect → Advanced.
 */

const { onRequest } = require('firebase-functions/v2/https');
const { setGlobalOptions } = require('firebase-functions/v2');
const { defineSecret } = require('firebase-functions/params');
const { assertKey } = require('./lib/auth');
const guard = require('./lib/guard');
const { pushToChannel, setTopicMembership } = require('./lib/push');

const shelfFnKey = defineSecret('SHELF_FN_KEY');

setGlobalOptions({ region: 'us-central1', maxInstances: 20 });

function cors(req, res) {
  const h = guard.corsHeaders(req);
  for (const k of Object.keys(h)) res.set(k, h[k]);
}

/** Common front: CORS, method check, rate limit, key. Returns true when the caller may proceed. */
function gate(req, res) {
  cors(req, res);
  if (req.method === 'OPTIONS') { res.status(204).send(''); return false; }
  if (req.method !== 'POST') { res.status(405).json({ error: 'POST only' }); return false; }
  if (!guard.requests.hit(guard.clientId(req))) { res.status(429).json({ error: 'Slow down.' }); return false; }
  return assertKey(req, res);
}

function readBody(req) {
  const b = req.body;
  if (!b) return {};
  if (typeof b === 'string') {
    try { return JSON.parse(b); } catch (_) { return {}; }
  }
  return b;
}

const httpsOpts = { secrets: [shelfFnKey] };

/** Generic wake — any app or function. */
exports.push = onRequest(httpsOpts, async (req, res) => {
  if (!gate(req, res)) return;

  try {
    const body = readBody(req);
    const channel = body.channel;
    if (!guard.validChannel(channel)) return res.status(400).json({ error: 'channel must be 2-64 letters, digits, - or _' });
    const envelope = Object.assign({ channel }, guard.cleanEnvelope(body, { kind: 'push' }));
    const out = await pushToChannel(channel, envelope);
    res.json({ ok: true, ...out });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Internal error' });
  }
});

/** Thin alias for Pi boot pings (kind defaults to ping). */
exports.ping = onRequest(httpsOpts, async (req, res) => {
  if (!gate(req, res)) return;

  try {
    const body = readBody(req);
    const channel = body.channel == null ? 'pi' : body.channel;
    if (!guard.validChannel(channel)) return res.status(400).json({ error: 'channel must be 2-64 letters, digits, - or _' });
    const envelope = Object.assign({ channel }, guard.cleanEnvelope(body, { kind: 'ping', title: 'Pi online', app: 'pi-boot' }), { kind: 'ping' });
    const out = await pushToChannel(channel, envelope);
    res.json({ ok: true, ...out });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Internal error' });
  }
});

/**
 * Subscribe / unsubscribe a device token to a channel topic.
 * Called by Shelf Inbox.subscribe / unsubscribe (via Net.call).
 */
exports.topic = onRequest(httpsOpts, async (req, res) => {
  if (!gate(req, res)) return;

  try {
    const body = readBody(req);
    const channel = body.channel;
    const token = body.token;
    const op = body.op === 'unsubscribe' ? 'unsubscribe' : 'subscribe';
    if (!guard.validChannel(channel) || !guard.validToken(token)) {
      return res.status(400).json({ error: 'valid channel and token are required' });
    }
    const out = await setTopicMembership(token, channel, op);
    res.json({ ok: true, ...out });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Internal error' });
  }
});
