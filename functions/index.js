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
const { pushToChannel, setTopicMembership } = require('./lib/push');

const shelfFnKey = defineSecret('SHELF_FN_KEY');

setGlobalOptions({ region: 'us-central1', maxInstances: 20 });

function cors(res) {
  res.set('Access-Control-Allow-Origin', '*');
  res.set('Access-Control-Allow-Headers', 'Content-Type, X-Shelf-Fn-Key, Authorization');
  res.set('Access-Control-Allow-Methods', 'POST, OPTIONS');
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
  cors(res);
  if (req.method === 'OPTIONS') return res.status(204).send('');
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });
  if (!assertKey(req, res)) return;

  try {
    const body = readBody(req);
    const channel = body.channel;
    if (!channel) return res.status(400).json({ error: 'channel is required' });
    const envelope = {
      channel: String(channel),
      kind: body.kind || 'push',
      title: body.title || '',
      body: body.body || '',
      app: body.app || '',
    };
    const out = await pushToChannel(channel, envelope);
    res.json({ ok: true, ...out });
  } catch (err) {
    res.status(500).json({ error: (err && err.message) || String(err) });
  }
});

/** Thin alias for Pi boot pings (kind defaults to ping). */
exports.ping = onRequest(httpsOpts, async (req, res) => {
  cors(res);
  if (req.method === 'OPTIONS') return res.status(204).send('');
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });
  if (!assertKey(req, res)) return;

  try {
    const body = readBody(req);
    const channel = body.channel || 'pi';
    const envelope = {
      channel: String(channel),
      kind: 'ping',
      title: body.title || 'Pi online',
      body: body.body || '',
      app: body.app || 'pi-boot',
    };
    const out = await pushToChannel(channel, envelope);
    res.json({ ok: true, ...out });
  } catch (err) {
    res.status(500).json({ error: (err && err.message) || String(err) });
  }
});

/**
 * Subscribe / unsubscribe a device token to a channel topic.
 * Called by Shelf Inbox.subscribe / unsubscribe (via Net.call).
 */
exports.topic = onRequest(httpsOpts, async (req, res) => {
  cors(res);
  if (req.method === 'OPTIONS') return res.status(204).send('');
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });
  if (!assertKey(req, res)) return;

  try {
    const body = readBody(req);
    const channel = body.channel;
    const token = body.token;
    const op = body.op === 'unsubscribe' ? 'unsubscribe' : 'subscribe';
    if (!channel || !token) {
      return res.status(400).json({ error: 'channel and token are required' });
    }
    const out = await setTopicMembership(token, channel, op);
    res.json({ ok: true, ...out });
  } catch (err) {
    res.status(500).json({ error: (err && err.message) || String(err) });
  }
});
