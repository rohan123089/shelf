'use strict';

const admin = require('firebase-admin');

if (!admin.apps.length) {
  admin.initializeApp();
}

/** FCM topic for a Shelf channel. Channel names are secrets (ntfy-style). */
function topicName(channel) {
  const raw = String(channel || '').trim().toLowerCase();
  const safe = raw.replace(/[^a-z0-9\-_.~%]/g, '_').replace(/_+/g, '_').slice(0, 80);
  if (!safe) throw new Error('channel is required');
  return 'shelf_' + safe;
}

function asData(envelope) {
  const data = {};
  const src = envelope && typeof envelope === 'object' ? envelope : {};
  for (const [k, v] of Object.entries(src)) {
    if (v == null) continue;
    data[String(k)] = String(v).slice(0, 900);
  }
  return data;
}

/**
 * Send to every device subscribed to this channel's FCM topic.
 * All Cloud Functions should call this — do not re-implement FCM elsewhere.
 *
 * @param {string} channel
 * @param {object} envelope  { channel, kind, title, body, app, ... }
 */
async function pushToChannel(channel, envelope) {
  const topic = topicName(channel);
  const data = asData(Object.assign({}, envelope, { channel: String(channel) }));
  const title = data.title || '';
  const body = data.body || '';

  const message = {
    topic,
    data,
    android: { priority: 'high' },
  };

  if (title) {
    message.notification = {
      title: title.slice(0, 100),
      body: body.slice(0, 240),
    };
  }

  const id = await admin.messaging().send(message);
  return { id, topic, channel: String(channel) };
}

async function setTopicMembership(token, channel, op) {
  if (!token || typeof token !== 'string') throw new Error('token is required');
  const topic = topicName(channel);
  if (op === 'unsubscribe') {
    const r = await admin.messaging().unsubscribeFromTopic([token], topic);
    return { topic, channel: String(channel), op: 'unsubscribe', result: r };
  }
  const r = await admin.messaging().subscribeToTopic([token], topic);
  return { topic, channel: String(channel), op: 'subscribe', result: r };
}

module.exports = { topicName, pushToChannel, setTopicMembership, asData };
