/* ============================================================
   audit.js — the log. Exposes window.Audit.
   Load this before net.js / keys.js / phone.js / guard.js.

   Every time anything in this app reaches outside itself — an API
   call, a calendar read, a notification, a key being used — a line
   lands here. You can see it on the Activity screen.

   WHAT IT RECORDS
     when · which app · what kind · which host/endpoint · which
     direction the data moved · how much of it · did it work

   WHAT IT NEVER RECORDS
     key values. request bodies. response bodies. calendar contents.
     It logs that a thing happened and where it went — not what was
     in it. Sizes only. A log of your own private data would just be
     a second copy of your private data.

   The log never leaves the phone.
   ============================================================ */
(function () {
  'use strict';

  const CAP = 500;                        // oldest lines fall off the end
  const KEY = '_audit:entries';

  // Capture before ToolAPI.lockParent replaces window.Store (no __ns on the seal).
  const shellNs = (window.Store && (Store.__ns || Store.ns))
    ? (Store.__ns || Store.ns).bind(Store)
    : null;

  const page = () =>
    window.__app ||
    ((location.pathname || location.href || 'index.html').split('/').pop() || 'index.html').replace(/\.html$/, '');

  let queue = Promise.resolve();          // writes stay in order

  const bytes = v => {
    if (v == null) return 0;
    try { return typeof v === 'string' ? v.length : JSON.stringify(v).length; }
    catch (_) { return 0; }
  };

  function host(url) {
    try { return new URL(url).host; } catch (_) { return String(url).slice(0, 60); }
  }

  function auditDb() {
    if (shellNs) return shellNs('_audit');
    const S = window.Store;
    return S && (S.__ns || S.ns)('_audit');
  }

  const Audit = {

    /**
     * kind:      'net' | 'key' | 'phone' | 'blocked'
     * action:    short verb — 'call', 'read', 'add-event', 'notify', 'use'
     * target:    where it went — a host, a service id, 'calendar'
     * dir:       'out' | 'in' | 'both' | 'local'
     * out/in:    byte counts (never contents)
     * ok:        true / false
     * note:      short, safe. Error messages are fine. Data is not.
     */
    write(entry) {
      const line = {
        at: Date.now(),
        app: entry.app || page(),
        kind: entry.kind || 'net',
        action: entry.action || '',
        target: entry.target || '',
        dir: entry.dir || 'out',
        out: entry.out || 0,
        in: entry.in || 0,
        ms: entry.ms || 0,
        ok: entry.ok !== false,
        note: (entry.note || '').slice(0, 160),
      };

      queue = queue.then(async () => {
        try {
          const db = auditDb();
          if (!db) return;
          const all = await db.get('entries', []);
          all.unshift(line);
          if (all.length > CAP) all.length = CAP;
          await db.set('entries', all);
        } catch (_) { /* logging must never break the app */ }
      });

      return line;
    },

    /** Wrap a call so it gets timed and logged whether it works or not. */
    async around(entry, fn) {
      const t0 = performance.now();
      try {
        const result = await fn();
        Audit.write({ ...entry, ok: true, ms: Math.round(performance.now() - t0), in: bytes(result) });
        return result;
      } catch (err) {
        Audit.write({ ...entry, ok: false, ms: Math.round(performance.now() - t0), note: err.message });
        throw err;
      }
    },

    async entries() {
      const db = auditDb();
      return db ? db.get('entries', []) : [];
    },

    async clear() {
      const db = auditDb();
      if (db) await db.set('entries', []);
    },

    bytes,
    host,
  };

  window.__ShelfAudit = Audit;
  window.Audit = Audit;
})();
