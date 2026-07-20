'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '../..');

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
    Audit: { write() {} },
    Guard: { rawFetch: (...args) => fetch(...args) },
  };

  // Minimal Store.ns used by Jobs / Keys tests
  win.Store = {
    _data: store,
    ns(name) {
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
    },
    on(fn) { listeners.push(fn); },
  };

  win.window = win;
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

module.exports = { ROOT, baseWindow, loadScript, loadLibs };
