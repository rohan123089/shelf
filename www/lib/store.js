/* ============================================================
   store.js — shared local data for every app in the shell.
   Classic script. Exposes window.Store. No build step, no npm.

   Data lives in IndexedDB (survives better than localStorage,
   which Android can quietly evict when storage runs low).

   Every app gets its own namespace so keys never collide:
       const db = Store.ns('volunteer');
       await db.set('hours', 12);
       await db.get('hours', 0);            // 0 = fallback

   Apps stay independent, but the home screen can read a small
   "summary" each app chooses to publish, and apps can message
   each other live. Both are optional. Ignore them until needed.
   ============================================================ */
(function () {
  'use strict';

  let reportHook = null; // set by phone.js via Store.__setReportHook

  const DB_NAME = 'shell';
  const DB_VERSION = 1;
  const STORE = 'kv';

  let _db = null;

  function open() {
    if (_db) return Promise.resolve(_db);
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
      };
      req.onsuccess = () => { _db = req.result; resolve(_db); };
      req.onerror = () => reject(req.error);
    });
  }

  function tx(mode, fn) {
    return open().then(db => new Promise((resolve, reject) => {
      const t = db.transaction(STORE, mode);
      const req = fn(t.objectStore(STORE));
      t.oncomplete = () => resolve(req ? req.result : undefined);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error);
    }));
  }

  const raw = {
    get: k => tx('readonly', s => s.get(k)),
    set: (k, v) => tx('readwrite', s => s.put(v, k)),
    del: k => tx('readwrite', s => s.delete(k)),
    keys: () => tx('readonly', s => s.getAllKeys()),
    values: () => tx('readonly', s => s.getAll()),
    clear: () => tx('readwrite', s => s.clear()),
  };

  /* ---------- live messaging between apps ---------- */
  // Two apps open at once (or the home screen behind one) can hear
  // each other. Also fires when a namespace's data changes.
  const bus = ('BroadcastChannel' in self) ? new BroadcastChannel('shell') : null;
  const listeners = [];

  if (bus) bus.onmessage = e => listeners.forEach(fn => { try { fn(e.data); } catch (_) {} });

  function announce(msg) {
    if (bus) bus.postMessage(msg);
    listeners.forEach(fn => { try { fn(msg); } catch (_) {} }); // same-page listeners too
  }

  /* ---------- namespaced handle ---------- */
  // When a loaded tool is open, ToolAPI turns this on so tools cannot
  // read/write shell namespaces (_apps, _audit, _jobs, …). Shell code
  // that must keep working uses Store.__ns instead.
  let toolFence = false;

  function makeNs(name) {
    if (!name || /:/.test(name)) throw new Error('Namespace must be a name with no colon, e.g. "volunteer"');
    const p = k => `${name}:${k}`;

    return {
      name,

      async get(key, fallback = null) {
        const v = await raw.get(p(key));
        return v === undefined ? fallback : v;
      },

      async set(key, value) {
        await raw.set(p(key), value);
        announce({ type: 'change', ns: name, key });
        return value;
      },

      async del(key) {
        await raw.del(p(key));
        announce({ type: 'change', ns: name, key });
      },

      /** Read-modify-write in one go: await db.update('hours', 0, n => n + 1) */
      async update(key, fallback, fn) {
        const next = fn(await this.get(key, fallback));
        return this.set(key, next);
      },

      /** Every key this app owns, without the namespace prefix. */
      async keys() {
        const all = await raw.keys();
        return all.filter(k => typeof k === 'string' && k.startsWith(name + ':'))
                  .map(k => k.slice(name.length + 1));
      },

      /** Everything this app owns, as one plain object. */
      async all() {
        const out = {};
        for (const k of await this.keys()) out[k] = await this.get(k);
        return out;
      },

      /**
       * Optional. Tell the home screen one line about this app.
       * Costs nothing now; means the dashboard works later without
       * touching any app again.
       *
       *   db.report({ value: 12, label: 'hours logged', hint: '3 this week' });
       */
      async report({ value, label, hint = '' } = {}) {
        const summary = { value, label, hint, at: Date.now() };
        await raw.set(`_summary:${name}`, summary);
        announce({ type: 'summary', ns: name, summary });
        // A tool that declared application/shelf-widget with this ns gets its
        // home-screen widget repainted. Fire and forget; never breaks report().
        try {
          if (reportHook) Promise.resolve(reportHook(name, { value, label, hint })).catch(() => {});
        } catch (_) {}
      },

      /** Shout something at whatever else is listening. */
      send(payload) {
        announce({ type: 'message', ns: name, payload });
      },
    };
  }

  function ns(name) {
    if (toolFence && String(name).charAt(0) === '_') {
      throw new Error(
        'Tools cannot use shell namespaces ("' + name + '"). ' +
        'Pick a name like "mytool" — no leading underscore.'
      );
    }
    return makeNs(name);
  }

  /* ---------- cross-tool shared (shell-owned _shared:… only) ---------- */
  // Additive. Never remaps tool namespaces or existing shell keys.
  // Raw IndexedDB keys look like `_shared:weather:current`.
  const SHARED_NS = '_shared';
  const GRANTS_KEY = '__grants';

  function sharedDb() { return makeNs(SHARED_NS); }

  function callerApp() {
    return (typeof window !== 'undefined' && window.__app) ? String(window.__app) : '';
  }

  function channelId(ns, key) {
    return String(ns) + ':' + String(key);
  }

  function checkNsKey(ns, key) {
    if (!ns || typeof ns !== 'string' || /:/.test(ns) || ns.charAt(0) === '_') {
      throw new Error('Shared namespace must be a tool name (no colon, no leading underscore).');
    }
    if (!key || typeof key !== 'string' || /:/.test(key)) {
      throw new Error('Shared key must be a name with no colon.');
    }
  }

  function withVersion(value) {
    if (value != null && typeof value === 'object' && !Array.isArray(value)) {
      if (value.v == null) return Object.assign({}, value, { v: 1 });
      return value;
    }
    return value;
  }

  async function readGrants() {
    return (await sharedDb().get(GRANTS_KEY, {})) || {};
  }

  async function writeGrants(all) {
    await sharedDb().set(GRANTS_KEY, all);
  }

  /**
   * Grant publish/consume for one tool (from application/shelf-manifest).
   * Idempotent — replaces that tool's grants, leaves others alone.
   */
  const KNOWN_POWERS = ['overlayPanel', 'control', 'settings', 'overlay', 'launch', 'notifyPolicy', 'usage'];

  /** Has this tool been granted a named power? Shell-only (tools get the sealed Store). */
  async function hasPower(toolId, power) {
    const g = (await readGrants())[String(toolId || '')];
    return !!(g && Array.isArray(g.powers) && g.powers.indexOf(power) >= 0);
  }

  async function grantManifest(toolId, manifest) {
    const id = String(toolId || '').trim();
    if (!id) throw new Error('grantManifest needs a tool id (e.g. file:demo.html).');
    const m = manifest && typeof manifest === 'object' ? manifest : {};
    const publish = Array.isArray(m.publish) ? m.publish.map(String) : [];
    const consume = Array.isArray(m.consume) ? m.consume.map(String) : [];
    const bus = m.bus && typeof m.bus === 'object' ? m.bus : {};
    const busPublish = Array.isArray(bus.publish) ? bus.publish.map(String) : [];
    const busConsume = Array.isArray(bus.consume) ? bus.consume.map(String) : [];
    let busWake = [];
    if (bus.wake === true) busWake = busConsume.slice();
    else if (Array.isArray(bus.wake)) busWake = bus.wake.map(String);
    let sharedWake = [];
    if (m.wake === true || m.sharedWake === true) sharedWake = consume.slice();
    else if (Array.isArray(m.wake)) sharedWake = m.wake.map(String);
    else if (Array.isArray(m.sharedWake)) sharedWake = m.sharedWake.map(String);
    // Powers that reach past this app (see tool-api.js). Only names Shelf knows.
    const powers = Array.isArray(m.powers)
      ? m.powers.map(String).filter(p => KNOWN_POWERS.indexOf(p) >= 0)
      : [];
    const all = await readGrants();
    all[id] = {
      powers,
      publish,
      consume,
      busPublish,
      busConsume,
      busWake,
      sharedWake,
      private: m.private === true,
      at: Date.now(),
    };
    await writeGrants(all);
    return all[id];
  }

  /**
   * Tools that opted into wakeOn for this bus topic or shared channel.
   * Returns [{ toolId, toolName }] — excludes the publishing app.
   */
  async function findWakeTargets({ busTopic, sharedChannel, fromApp } = {}) {
    const all = await readGrants();
    const out = [];
    const from = fromApp != null ? String(fromApp) : (callerApp() || '');
    for (const [toolId, g] of Object.entries(all || {})) {
      if (!g || toolId === from) continue;
      let hit = false;
      if (busTopic && Array.isArray(g.busWake)) {
        hit = g.busWake.some(p => patternMatches(p, busTopic));
      }
      if (!hit && sharedChannel && Array.isArray(g.sharedWake)) {
        hit = g.sharedWake.some(p => patternMatches(p, sharedChannel) || p === sharedChannel);
      }
      if (!hit) continue;
      const name = String(toolId).replace(/^file:/, '');
      out.push({ toolId, toolName: name });
    }
    return out;
  }

  function listHas(list, needle) {
    return Array.isArray(list) && list.indexOf(needle) >= 0;
  }

  function patternMatches(pattern, topic) {
    const p = String(pattern || '');
    const t = String(topic || '');
    if (p === '*' || p === t) return true;
    if (p.endsWith('/*')) return t === p.slice(0, -2) || t.startsWith(p.slice(0, -1));
    return false;
  }

  async function assertGrant(kind, channel) {
    const app = callerApp();
    if (!app) {
      throw new Error(
        'Store.' + (kind === 'publish' ? 'publish' : 'shared') +
        ' needs a loaded tool (window.__app). Declare application/shelf-manifest.'
      );
    }
    const all = await readGrants();
    const g = all[app];
    if (!g || !listHas(g[kind], channel)) {
      throw new Error(
        'No ' + kind + ' grant for ' + channel + '. ' +
        'Add it to application/shelf-manifest and save under My files.'
      );
    }
  }

  /** True when a consume grant authorizes listening with this pattern. */
  function grantCoversListen(grant, listenPattern) {
    const g = String(grant || '');
    const listen = String(listenPattern || '');
    if (g === '*' || g === listen) return true;
    if (g.endsWith('/*')) {
      const prefix = g.slice(0, -1); // 'garden/'
      if (listen.indexOf('*') < 0) return listen.startsWith(prefix);
      if (listen.endsWith('/*')) {
        const gRoot = g.slice(0, -2);
        const lRoot = listen.slice(0, -2);
        return lRoot === gRoot || lRoot.indexOf(gRoot + '/') === 0;
      }
    }
    return false;
  }

  async function assertBusGrant(kind, topicOrPattern) {
    const app = callerApp();
    if (!app) {
      throw new Error(
        'Bus needs a loaded tool (window.__app). Declare application/shelf-manifest.'
      );
    }
    // Passive shell stream: readable by any loaded tool, no grant needed.
    if (kind === 'consume' && /^shelf\//.test(String(topicOrPattern))) return;
    const all = await readGrants();
    const g = all[app];
    const list = g && (kind === 'publish' ? g.busPublish : g.busConsume);
    if (!Array.isArray(list) || !list.length) {
      throw new Error(
        'No bus ' + kind + ' grant for ' + topicOrPattern + '. ' +
        'Add bus.publish / bus.consume to application/shelf-manifest and save under My files.'
      );
    }
    if (kind === 'publish') {
      if (!listHas(list, topicOrPattern)) {
        throw new Error(
          'No bus publish grant for ' + topicOrPattern + '. ' +
          'Add it under bus.publish in application/shelf-manifest.'
        );
      }
      return;
    }
    if (!list.some(p => grantCoversListen(p, topicOrPattern))) {
      throw new Error(
        'No bus consume grant for ' + topicOrPattern + '. ' +
        'Add it under bus.consume in application/shelf-manifest.'
      );
    }
  }

  function auditShared(action, target, size, ok, note) {
    const audit = window.__ShelfAudit;
    if (!audit || typeof audit.write !== 'function') return;
    try {
      audit.write({
        kind: 'shared',
        action,
        target: String(target || ''),
        dir: 'local',
        out: action === 'publish' ? (size || 0) : 0,
        in: action === 'read' ? (size || 0) : 0,
        ok: ok !== false,
        note: note || '',
      });
    } catch (_) {}
  }

  /* ---------- shell-level ---------- */

  // Headless wake on publish. Jobs registers its handler here at load. We can't
  // look up window.Jobs.wakeConsumers at publish time: while a loaded tool is
  // open, ToolAPI.lockParent swaps window.Jobs for a sealed copy that has no
  // wakeConsumers, so a publish from a tool would never wake anyone.
  let wakeHandler = null;

  async function wakeConsumers(event) {
    const fn = wakeHandler || (window.Jobs && window.Jobs.wakeConsumers);
    if (typeof fn === 'function') await fn(event);
  }

  const Store = {
    ns,

    /** Shell only (Jobs → Store). Not on the tool seal. */
    /** Shell only (Phone → Store). Registered at load so no global is read while a tool is open. */
    __setReportHook(fn) { reportHook = typeof fn === 'function' ? fn : null; },
    __setWakeHandler(fn) { wakeHandler = typeof fn === 'function' ? fn : null; },
    __wake: wakeConsumers,

    /** Unfenced namespace — Audit, Jobs, Connections, Incoming only. */
    __ns: makeNs,

    /** ToolAPI turns this on while a loaded tool iframe is open. */
    setToolFence(on) { toolFence = !!on; },
    toolFence() { return toolFence; },

    /**
     * Publish a durable value other tools may read via Store.shared.
     * Lives under shell prefix `_shared:ns:key` — never touches tool namespaces.
     * Requires a publish grant from application/shelf-manifest.
     */
    async publish(nsName, key, value) {
      checkNsKey(nsName, key);
      const ch = channelId(nsName, key);
      await assertGrant('publish', ch);
      const payload = withVersion(value);
      await sharedDb().set(ch, payload);
      const size = window.__ShelfAudit && window.__ShelfAudit.bytes
        ? window.__ShelfAudit.bytes(payload) : 0;
      auditShared('publish', ch, size, true);
      announce({ type: 'shared', ns: nsName, key });
      try {
        await wakeConsumers({ type: 'shared', channel: ch, from: callerApp() });
      } catch (_) {}
      return payload;
    },

    /**
     * Read a value another tool published. Fail-closed without a consume grant.
     * Empty bus degrades: returns fallback (default null) when nothing published.
     */
    async shared(nsName, key, fallback = null) {
      checkNsKey(nsName, key);
      const ch = channelId(nsName, key);
      await assertGrant('consume', ch);
      // Do not pass undefined as get's fallback — default params would turn it into null.
      const missing = {};
      const v = await sharedDb().get(ch, missing);
      if (v === missing) {
        auditShared('read', ch, 0, true, 'empty');
        return fallback;
      }
      const size = window.__ShelfAudit && window.__ShelfAudit.bytes
        ? window.__ShelfAudit.bytes(v) : 0;
      auditShared('read', ch, size, true);
      return v;
    },

    /** Shell / Incoming: record grants from a shelf-manifest block. */
    grantManifest,
    hasPower,
    /** Shell / tests: read current grants map. */
    async grants() { return readGrants(); },
    findWakeTargets,
    /** Used by Bus — same grant table, busPublish / busConsume lists. */
    __assertBusGrant: assertBusGrant,
    __busPatternMatches: patternMatches,
    __sharedDb: sharedDb,
    __callerApp: callerApp,

    /** Listen to everything. cb({type, ns, key|payload}) */
    on(cb) {
      listeners.push(cb);
      return () => listeners.splice(listeners.indexOf(cb), 1);
    },

    /** What the home screen shows. Only includes apps that called report(). */
    async summaries() {
      const keys = (await raw.keys()).filter(k => typeof k === 'string' && k.startsWith('_summary:'));
      const out = {};
      for (const k of keys) out[k.slice(9)] = await raw.get(k);
      return out;
    },

    /** One file with everything in it. This is your backup. */
    async backup() {
      const keys = await raw.keys();
      const data = {};
      for (const k of keys) data[k] = await raw.get(k);
      const text = JSON.stringify(
        { app: 'shell', version: 1, at: new Date().toISOString(), data },
        null,
        2
      );
      const name = `shell-backup-${new Date().toISOString().slice(0, 10)}.json`;

      // On the phone, <a download> does not land in Downloads. Write a temp file
      // and open the share sheet with the file attached so you can save it anywhere.
      if (window.Phone && Phone.isNative && Phone.shareFile) {
        await Phone.shareFile(name, text, 'application/json');
        return { name, native: true };
      }

      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
      a.download = name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      return name;
    },

    /** Put a backup file back. Merges by default; pass true to wipe first. */
    async restore(file, replace = false) {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const data = parsed.data || parsed;
      if (replace) await raw.clear();
      let n = 0;
      for (const [k, v] of Object.entries(data)) { await raw.set(k, v); n++; }
      announce({ type: 'restore' });
      return n;
    },

    /**
     * Pull data out of an old browser-based app. Run this once,
     * inside the shell, to carry localStorage data over.
     *   Store.adoptLocalStorage('volunteer')
     */
    async adoptLocalStorage(intoNamespace) {
      const db = ns(intoNamespace);
      let n = 0;
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        let v = localStorage.getItem(k);
        try { v = JSON.parse(v); } catch (_) {}
        await db.set(k, v);
        n++;
      }
      return n;
    },
  };

  window.Store = Store;
})();
