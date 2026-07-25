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
        await raw.set(`_summary:${name}`, { value, label, hint, at: Date.now() });
        announce({ type: 'summary', ns: name });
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

  /* ---------- shell-level ---------- */
  const Store = {
    ns,

    /** Unfenced namespace — Audit, Jobs, Connections, Incoming only. */
    __ns: makeNs,

    /** ToolAPI turns this on while a loaded tool iframe is open. */
    setToolFence(on) { toolFence = !!on; },
    toolFence() { return toolFence; },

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
