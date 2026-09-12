'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '../..');

/** Minimal in-memory IndexedDB so real store.js can load in node:test. */
function installIndexedDB(win) {
  const tables = new Map(); // dbName -> { stores: Map<name, Map<key,value>>, version }

  function ensureDb(name) {
    if (!tables.has(name)) tables.set(name, { stores: new Map(), version: 0 });
    return tables.get(name);
  }

  class MemRequest {
    constructor() {
      this.result = undefined;
      this.error = null;
      this.onsuccess = null;
      this.onerror = null;
      this.onupgradeneeded = null;
    }
    _ok(result) {
      this.result = result;
      if (typeof this.onsuccess === 'function') this.onsuccess({ target: this });
    }
    _fail(err) {
      this.error = err;
      if (typeof this.onerror === 'function') this.onerror({ target: this });
    }
  }

  class MemTransaction {
    constructor(db, mode) {
      this._db = db;
      this.mode = mode;
      this.oncomplete = null;
      this.onerror = null;
      this.onabort = null;
      this.error = null;
      this._pending = 0;
      this._done = false;
    }
    _track(req) {
      this._pending++;
      const finish = () => {
        this._pending--;
        if (this._pending <= 0 && !this._done) {
          this._done = true;
          if (typeof this.oncomplete === 'function') this.oncomplete();
        }
      };
      const origOk = req._ok.bind(req);
      const origFail = req._fail.bind(req);
      req._ok = (r) => { origOk(r); finish(); };
      req._fail = (e) => { origFail(e); finish(); };
      return req;
    }
    objectStore(name) {
      if (!this._db.stores.has(name)) this._db.stores.set(name, new Map());
      const map = this._db.stores.get(name);
      const self = this;
      return {
        get(key) {
          const req = new MemRequest();
          self._track(req);
          queueMicrotask(() => req._ok(map.has(key) ? map.get(key) : undefined));
          return req;
        },
        put(value, key) {
          const req = new MemRequest();
          self._track(req);
          queueMicrotask(() => { map.set(key, value); req._ok(key); });
          return req;
        },
        delete(key) {
          const req = new MemRequest();
          self._track(req);
          queueMicrotask(() => { map.delete(key); req._ok(undefined); });
          return req;
        },
        getAllKeys() {
          const req = new MemRequest();
          self._track(req);
          queueMicrotask(() => req._ok([...map.keys()]));
          return req;
        },
        getAll() {
          const req = new MemRequest();
          self._track(req);
          queueMicrotask(() => req._ok([...map.values()]));
          return req;
        },
        clear() {
          const req = new MemRequest();
          self._track(req);
          queueMicrotask(() => { map.clear(); req._ok(undefined); });
          return req;
        },
      };
    }
  }

  class MemDB {
    constructor(rec) {
      this._rec = rec;
      this.objectStoreNames = {
        contains: (n) => rec.stores.has(n),
      };
    }
    createObjectStore(name) {
      if (!this._rec.stores.has(name)) this._rec.stores.set(name, new Map());
      return {
        // unused after create — store.js only checks existence
      };
    }
    transaction(storeNames, mode) {
      return new MemTransaction(this._rec, mode);
    }
  }

  win.indexedDB = {
    open(name, version) {
      const req = new MemRequest();
      const rec = ensureDb(name);
      queueMicrotask(() => {
        const old = rec.version || 0;
        const ver = version || 1;
        const db = new MemDB(rec);
        if (ver > old) {
          rec.version = ver;
          req.result = db;
          if (typeof req.onupgradeneeded === 'function') {
            req.onupgradeneeded({ target: req });
          }
        }
        req._ok(db);
      });
      return req;
    },
  };
  return win;
}

function baseWindow() {
  const store = new Map();
  const listeners = [];
  const win = {
    console,
    Date,
    Math,
    JSON,
    Error,
    Array,
    Object,
    String,
    Number,
    Boolean,
    Promise,
    Set,
    Map,
    RegExp,
    URL,
    URLSearchParams,
    parseInt,
    parseFloat,
    isNaN,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    queueMicrotask,
    Uint8Array,
    btoa: (s) => Buffer.from(s, 'binary').toString('base64'),
    atob: (s) => Buffer.from(s, 'base64').toString('binary'),
    sessionStorage: {
      _m: new Map(),
      getItem(k) { return this._m.has(k) ? this._m.get(k) : null; },
      setItem(k, v) { this._m.set(k, String(v)); },
      removeItem(k) { this._m.delete(k); },
    },
    SECRETS: {},
    SERVICES: {},
    Audit: { write() {}, bytes: (v) => {
      if (v == null) return 0;
      try { return typeof v === 'string' ? v.length : JSON.stringify(v).length; }
      catch (_) { return 0; }
    } },
    Guard: { rawFetch: (...args) => fetch(...args) },
  };
  win.__ShelfAudit = win.Audit;

  // Minimal Store.ns used by Jobs / Keys tests.
  // Jobs captures Store.__ns at load (unfenced shell access under ToolAPI fence).
  function makeNs(name) {
    const prefix = name + ':';
    return {
      async get(key, fallback = null) {
        const k = prefix + key;
        return store.has(k) ? store.get(k) : fallback;
      },
      async set(key, value) {
        store.set(prefix + key, value);
      },
      async update(key, fallback, fn) {
        const cur = store.has(prefix + key) ? store.get(prefix + key) : fallback;
        const next = fn(cur);
        store.set(prefix + key, next);
        return next;
      },
      async del(key) { store.delete(prefix + key); },
    };
  }
  win.Store = {
    _data: store,
    ns: makeNs,
    __ns: makeNs,
    on(fn) { listeners.push(fn); },
  };

  win.window = win;
  win.self = win;
  return win;
}

function loadScript(win, rel) {
  const file = path.join(ROOT, rel);
  const code = fs.readFileSync(file, 'utf8');
  vm.runInNewContext(code, win, { filename: file });
  return win;
}

function loadLibs(win, files) {
  for (const f of files) loadScript(win, f);
  return win;
}

module.exports = { ROOT, baseWindow, loadScript, loadLibs, installIndexedDB };
