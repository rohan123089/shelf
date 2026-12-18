/* ============================================================
   bus.js — cross-tool topics with last-value retain.
   Classic script. Exposes window.Bus. Load after store.js + audit.js.

   Tools declare bus.publish / bus.consume in application/shelf-manifest.
   Without a grant, publish/on fail closed (except the shell's shelf/* activity
   stream, which is shared unless a tool sets "private": true). An empty bus degrades:
   listeners simply get nothing until a value appears.

   Last value per topic is kept under the shell-owned `_shared:` prefix
   (`_shared:__bus:<topic>`) so a tool opened later still sees current state.
   Payload objects include `v` (version int). Audit logs sizes only.
   ============================================================ */
(function () {
  'use strict';

  // Captured at load: ToolAPI.lockParent later swaps window.Store for a sealed
  // facade that has no __sharedDb / __callerApp / __assertBusGrant.
  const Store = window.Store;
  const BUS_PREFIX = '__bus:';
  const topicListeners = []; // { pattern, fn, app }

  function sharedDb() {
    if (!Store || !Store.__sharedDb) {
      throw new Error('Bus needs Store (load store.js first).');
    }
    return Store.__sharedDb();
  }

  function busKey(topic) {
    return BUS_PREFIX + String(topic);
  }

  function checkTopic(topic) {
    const t = String(topic || '').trim();
    if (!t) throw new Error('Bus topic must be a non-empty string.');
    if (t.indexOf(':') >= 0) {
      throw new Error('Bus topics cannot contain a colon (use Store.publish for ns:key).');
    }
    return t;
  }

  function withVersion(payload) {
    if (payload != null && typeof payload === 'object' && !Array.isArray(payload)) {
      if (payload.v == null) return Object.assign({}, payload, { v: 1 });
      return payload;
    }
    return { value: payload, v: 1 };
  }

  function matches(pattern, topic) {
    if (Store && Store.__busPatternMatches) {
      return Store.__busPatternMatches(pattern, topic);
    }
    if (pattern === '*' || pattern === topic) return true;
    if (String(pattern).endsWith('/*')) {
      const prefix = String(pattern).slice(0, -1);
      return topic === String(pattern).slice(0, -2) || topic.indexOf(prefix) === 0;
    }
    return false;
  }

  function auditBus(action, target, size, ok, note) {
    const audit = window.__ShelfAudit;
    if (!audit || typeof audit.write !== 'function') return;
    try {
      audit.write({
        kind: 'bus',
        action,
        target: String(target || ''),
        dir: 'local',
        out: action === 'publish' ? (size || 0) : 0,
        in: action === 'read' || action === 'deliver' ? (size || 0) : 0,
        ok: ok !== false,
        note: note || '',
      });
    } catch (_) {}
  }

  /** Store, notify listeners, optionally wake opted-in tools. No grant check. */
  async function deliver(t, body, app, wake) {
    await sharedDb().set(busKey(t), body);
    const size = window.__ShelfAudit && window.__ShelfAudit.bytes
      ? window.__ShelfAudit.bytes(body) : 0;
    auditBus('publish', t, size, true);

    for (const sub of topicListeners.slice()) {
      if (!matches(sub.pattern, t)) continue;
      try {
        sub.fn(t, body, { from: app });
        auditBus('deliver', t, size, true, sub.app || '');
      } catch (_) {}
    }
    if (wake !== false && window.Jobs && Jobs.wakeConsumers) {
      try {
        await Jobs.wakeConsumers({ type: 'bus', topic: t, from: app });
      } catch (_) {}
    }
    return body;
  }

  /**
   * Publish to a topic. Retains last value. Requires bus.publish grant.
   * `shelf/*` is reserved for the shell's passive activity stream.
   */
  async function publish(topic, payload) {
    const t = checkTopic(topic);
    if (t === 'shelf' || t.indexOf('shelf/') === 0) {
      throw new Error('Bus topics under shelf/ are written by the shell only.');
    }
    if (Store.__assertBusGrant) await Store.__assertBusGrant('publish', t);
    const app = Store.__callerApp ? Store.__callerApp() : '';
    return deliver(t, withVersion(payload), app, true);
  }

  /* ---------- passive activity stream (shell-only) ----------
     Shared unless private: every My files tool emits these without doing
     anything. A tool opts out with "private": true in application/shelf-manifest.
       shelf/activity/<tool>  { app, state: opened|active|closed, openedAt, at, durationMs? }
       shelf/progress/<tool>  { app, value, label, hint, at }   (from db.report)
     Consuming needs no grant. Waking on them still needs bus.wake: ["shelf/*"]. */

  function toolSlug(app) {
    return String(app || '').replace(/^file:/, '').replace(/\.html?$/i, '')
      .replace(/[:\/*\s]+/g, '-').slice(0, 60);
  }

  async function isPrivate(app) {
    if (!app || !Store.grants) return false;
    try {
      const g = (await Store.grants())[app];
      return !!(g && g.private);
    } catch (_) { return false; }
  }

  /** Shell-only. Not on the sealed tool facade — capture before lockParent. */
  async function emitActivity(app, state, extra, opts) {
    const slug = toolSlug(app);
    if (!slug || await isPrivate(app)) return null;
    const body = Object.assign(
      { app: slug, state, at: Date.now(), v: 1 }, extra || {});
    return deliver('shelf/activity/' + slug, body, app,
      !(opts && opts.wake === false));
  }

  // db.report() → shelf/progress/<tool>, from the window that owns the tool.
  if (Store && typeof Store.on === 'function') {
    Store.on(async (msg) => {
      if (!msg || msg.type !== 'summary') return;
      const app = Store.__callerApp ? Store.__callerApp() : '';
      const slug = toolSlug(app);
      if (!slug || await isPrivate(app)) return;
      const sum = msg.summary;
      if (!sum) return;
      try {
        await deliver('shelf/progress/' + slug, {
          app: slug, value: sum.value, label: sum.label, hint: sum.hint,
          at: sum.at || Date.now(), v: 1,
        }, app, false);
      } catch (_) {}
    });
  }

  /**
   * Subscribe to a topic or pattern (e.g. 'garden/*'). Requires bus.consume grant.
   * If a last value already exists and matches, fn is called immediately (retain).
   * Returns an unsubscribe function. Empty bus: no immediate call (degrade).
   */
  async function on(pattern, fn) {
    if (typeof fn !== 'function') throw new Error('Bus.on needs a function.');
    const p = checkTopic(pattern);
    if (Store.__assertBusGrant) await Store.__assertBusGrant('consume', p);

    const app = Store.__callerApp ? Store.__callerApp() : '';
    const sub = { pattern: p, fn, app };
    topicListeners.push(sub);

    // Deliver retained last values that match (tool opened later).
    try {
      const db = sharedDb();
      const keys = await db.keys();
      for (const k of keys) {
        if (typeof k !== 'string' || k.indexOf(BUS_PREFIX) !== 0) continue;
        const topic = k.slice(BUS_PREFIX.length);
        if (!matches(p, topic)) continue;
        const body = await db.get(k, null);
        if (body == null) continue;
        const size = window.__ShelfAudit && window.__ShelfAudit.bytes
      ? window.__ShelfAudit.bytes(body) : 0;
        try {
          fn(topic, body, { retained: true });
          auditBus('read', topic, size, true, 'retained');
        } catch (_) {}
      }
    } catch (_) {}

    return () => {
      const i = topicListeners.indexOf(sub);
      if (i >= 0) topicListeners.splice(i, 1);
    };
  }

  /** Read last retained value without subscribing. Still needs consume grant. */
  async function get(topic, fallback = null) {
    const t = checkTopic(topic);
    if (Store.__assertBusGrant) await Store.__assertBusGrant('consume', t);
    const missing = {};
    const body = await sharedDb().get(busKey(t), missing);
    if (body === missing) {
      auditBus('read', t, 0, true, 'empty');
      return fallback;
    }
    const size = window.__ShelfAudit && window.__ShelfAudit.bytes
      ? window.__ShelfAudit.bytes(body) : 0;
    auditBus('read', t, size, true);
    return body;
  }

  window.Bus = { publish, on, get, __emitActivity: emitActivity };
})();
