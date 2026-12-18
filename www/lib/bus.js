/* ============================================================
   bus.js — cross-tool topics with last-value retain.
   Classic script. Exposes window.Bus. Load after store.js + audit.js.

   Tools declare bus.publish / bus.consume in application/shelf-manifest.
   Without a grant, publish/on fail closed. An empty bus degrades:
   listeners simply get nothing until a value appears.

   Last value per topic is kept under the shell-owned `_shared:` prefix
   (`_shared:__bus:<topic>`) so a tool opened later still sees current state.
   Payload objects include `v` (version int). Audit logs sizes only.
   ============================================================ */
(function () {
  'use strict';

  const BUS_PREFIX = '__bus:';
  const topicListeners = []; // { pattern, fn, app }

  // Capture the shell Store before ToolAPI.lockParent swaps window.Store for the
  // sealed tool copy (which has no __sharedDb / __assertBusGrant). Looking it up
  // at call time made every Bus.* call from a loaded tool throw.
  const realStore = window.Store || null;
  const shell = () => realStore || window.Store;

  function sharedDb() {
    const S = shell();
    if (!S || !S.__sharedDb) {
      throw new Error('Bus needs Store (load store.js first).');
    }
    return S.__sharedDb();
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
    const S = shell();
    if (S && S.__busPatternMatches) {
      return S.__busPatternMatches(pattern, topic);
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

  /**
   * Publish to a topic. Retains last value. Requires bus.publish grant.
   */
  async function publish(topic, payload) {
    const t = checkTopic(topic);
    if (shell().__assertBusGrant) await shell().__assertBusGrant('publish', t);
    const body = withVersion(payload);
    await sharedDb().set(busKey(t), body);
    const size = window.__ShelfAudit && window.__ShelfAudit.bytes
      ? window.__ShelfAudit.bytes(body) : 0;
    auditBus('publish', t, size, true);

    const app = shell().__callerApp ? shell().__callerApp() : '';
    for (const sub of topicListeners.slice()) {
      if (!matches(sub.pattern, t)) continue;
      try {
        sub.fn(t, body, { from: app });
        auditBus('deliver', t, size, true, sub.app || '');
      } catch (_) {}
    }
    if (shell().__wake) {
      try {
        await shell().__wake({ type: 'bus', topic: t, from: app });
      } catch (_) {}
    }
    return body;
  }

  /**
   * Subscribe to a topic or pattern (e.g. 'garden/*'). Requires bus.consume grant.
   * If a last value already exists and matches, fn is called immediately (retain).
   * Returns an unsubscribe function. Empty bus: no immediate call (degrade).
   */
  async function on(pattern, fn) {
    if (typeof fn !== 'function') throw new Error('Bus.on needs a function.');
    const p = checkTopic(pattern);
    if (shell().__assertBusGrant) await shell().__assertBusGrant('consume', p);

    const app = shell().__callerApp ? shell().__callerApp() : '';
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
    if (shell().__assertBusGrant) await shell().__assertBusGrant('consume', t);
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

  window.Bus = { publish, on, get };
})();
