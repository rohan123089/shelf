/* ============================================================
   hub.js — encrypted hub → phone sync reader.
   Classic script. Exposes window.Hub. Load after outbox.js.

   Reads:
     Documents/shelf-sync/down/digest-latest.json.enc
     Documents/shelf-sync/down/snapshot-latest.json.enc

   Decrypted values are cached in the shell Store so tools still work
   offline if Syncthing temporarily removes/replaces a file.
   ============================================================ */
(function () {
  'use strict';

  function shelfAudit() {
    return window.__ShelfAudit || null;
  }

  const WIRE_VERSION = 1;
  const HUB_NS = '_hub';
  const DOWN_PATH = 'shelf-sync/down';
  const FILES = {
    digest: DOWN_PATH + '/digest-latest.json.enc',
    snapshot: DOWN_PATH + '/snapshot-latest.json.enc',
  };
  const listeners = [];
  // Capture the shell implementation before ToolAPI seals window.Outbox.
  const sync = window.Outbox;

  // Capture before ToolAPI.lockParent swaps window.Store for the fenced tool copy.
  const shellMakeNs = window.Store && typeof Store.__ns === 'function' ? Store.__ns : null;
  const db = () => (shellMakeNs || window.Store.__ns || window.Store.ns)(HUB_NS);

  function validate(kind, envelope) {
    if (!envelope || typeof envelope !== 'object') {
      throw new Error('Hub ' + kind + ' file is empty.');
    }
    const version = Number(envelope.v);
    if (version > WIRE_VERSION) {
      throw new Error(
        'Hub ' + kind + ' version ' + version +
        ' is newer than Shelf supports (' + WIRE_VERSION + '). Update Shelf.'
      );
    }
    if (version < WIRE_VERSION) {
      throw new Error('Hub ' + kind + ' version ' + version + ' is no longer supported.');
    }
    if (envelope.device !== 'hub') {
      throw new Error('Hub ' + kind + ' file has device "' + envelope.device + '", expected "hub".');
    }
    if (!envelope.generatedAt || isNaN(new Date(envelope.generatedAt).getTime())) {
      throw new Error('Hub ' + kind + ' file needs a valid generatedAt.');
    }
    if (!envelope[kind] || typeof envelope[kind] !== 'object') {
      throw new Error('Hub file does not contain "' + kind + '".');
    }
    return envelope;
  }

  async function read(kind) {
    if (!FILES[kind]) throw new Error('Unknown hub document: ' + kind);
    if (!sync || !sync.__readEncryptedJson) {
      throw new Error('Encrypted sync reader is not loaded.');
    }
    const envelope = await sync.__readEncryptedJson(FILES[kind]);
    if (!envelope) return null;
    validate(kind, envelope);
    await db().set(kind, envelope);
    await db().set('lastRefreshAt', Date.now());
    for (const fn of listeners.slice()) {
      try { fn({ kind, envelope }); } catch (_) {}
    }
    if (window.Audit) {
      shelfAudit().write({
        kind: 'phone', action: 'hub-read', target: kind, dir: 'in',
        note: envelope.generatedAt,
      });
    }
    return envelope;
  }

  async function value(kind, { refresh = true } = {}) {
    if (refresh) {
      try {
        const fresh = await read(kind);
        if (fresh) return fresh[kind];
      } catch (err) {
        const cached = await db().get(kind, null);
        if (!cached) throw err;
      }
    }
    const cached = await db().get(kind, null);
    return cached && cached[kind] ? cached[kind] : null;
  }

  async function envelope(kind, { refresh = true } = {}) {
    if (refresh) {
      try {
        const fresh = await read(kind);
        if (fresh) return fresh;
      } catch (err) {
        const cached = await db().get(kind, null);
        if (!cached) throw err;
      }
    }
    return db().get(kind, null);
  }

  async function refresh() {
    const result = {};
    for (const kind of ['digest', 'snapshot']) {
      try {
        const doc = await read(kind);
        result[kind] = doc
          ? { ok: true, generatedAt: doc.generatedAt }
          : { ok: false, missing: true };
      } catch (err) {
        result[kind] = { ok: false, error: err.message };
      }
    }
    return result;
  }

  async function digest(opts) {
    return value('digest', opts);
  }

  async function snapshot(opts) {
    return value('snapshot', opts);
  }

  async function acks(opts) {
    const docs = await Promise.all([
      envelope('digest', opts).catch(() => null),
      envelope('snapshot', opts).catch(() => null),
    ]);
    const out = [];
    const seen = new Set();
    for (const doc of docs) {
      for (const ack of (doc && Array.isArray(doc.acks) ? doc.acks : [])) {
        if (!ack || !ack.id || seen.has(String(ack.id))) continue;
        seen.add(String(ack.id));
        out.push(ack);
      }
    }
    return out;
  }

  async function status() {
    const digestDoc = await db().get('digest', null);
    const snapshotDoc = await db().get('snapshot', null);
    return {
      v: WIRE_VERSION,
      root: DOWN_PATH,
      hasKey: !!(sync && await sync.hasKey()),
      digestAt: digestDoc && digestDoc.generatedAt || null,
      snapshotAt: snapshotDoc && snapshotDoc.generatedAt || null,
      lastRefreshAt: await db().get('lastRefreshAt', null),
    };
  }

  function on(fn) {
    if (typeof fn !== 'function') return function () {};
    listeners.push(fn);
    return function () {
      const index = listeners.indexOf(fn);
      if (index >= 0) listeners.splice(index, 1);
    };
  }

  window.Hub = {
    refresh,
    digest,
    snapshot,
    acks,
    status,
    on,
    WIRE_VERSION,
  };
})();
