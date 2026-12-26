'use strict';

const { baseWindow, loadLibs } = require('./load');

/**
 * Load the full Net stack with a mock HTTP layer that records every request.
 * Returns { win, calls, setResponse }.
 */
function loadNetHarness(opts = {}) {
  const win = baseWindow();
  win.location = {
    href: 'https://shelf.local/apps/keys.html',
    origin: 'https://shelf.local',
    pathname: '/apps/keys.html',
    protocol: 'https:',
    hostname: 'shelf.local',
  };
  win.navigator = { sendBeacon: () => true };
  win.XMLHttpRequest = function () {};
  win.XMLHttpRequest.prototype.open = function () {};
  win.XMLHttpRequest.prototype.send = function () {};
  win.WebSocket = function () {};
  win.WebSocket.prototype = {};
  win.EventSource = function () {};
  win.EventSource.prototype = {};
  win.performance = { now: () => Date.now() };
  win.Proxy = Proxy;

  const store = win.Store._data;
  let toolFence = false;
  function makeNs(name) {
    const prefix = name + ':';
    return {
      name,
      async get(key, fallback = null) {
        const k = prefix + key;
        return store.has(k) ? store.get(k) : fallback;
      },
      async set(key, value) { store.set(prefix + key, value); return value; },
      async del(key) { store.delete(prefix + key); },
      async update(key, fallback, fn) {
        const cur = store.has(prefix + key) ? store.get(prefix + key) : fallback;
        const next = fn(cur);
        store.set(prefix + key, next);
        return next;
      },
    };
  }
  win.Store = {
    _data: store,
    ns(name) {
      if (toolFence && String(name).charAt(0) === '_') {
        throw new Error('shell namespace blocked');
      }
      return makeNs(name);
    },
    __ns: makeNs,
    setToolFence(on) { toolFence = !!on; },
    toolFence() { return toolFence; },
    on() {},
  };

  const calls = [];
  let nextResponse = { status: 200, data: { ok: true } };

  win.Capacitor = {
    isNativePlatform: () => true,
    Plugins: {
      CapacitorHttp: {
        async request(req) {
          calls.push({ ...req });
          const res = typeof nextResponse === 'function' ? nextResponse(req) : nextResponse;
          return {
            status: res.status == null ? 200 : res.status,
            data: res.data !== undefined ? res.data : { ok: true },
          };
        },
      },
    },
  };

  // opts.realBridge: model the device. The plugin proxy only works while window.Capacitor
  // is the real object; once ToolAPI swaps in the facade it throws, as on the phone.
  if (opts.realBridge) {
    const real = win.Capacitor;
    const proxy = real.Plugins.CapacitorHttp;
    real.nativePromise = async (plugin, method, req) => {
      if (plugin !== 'CapacitorHttp') throw new Error('unexpected plugin ' + plugin);
      return proxy[method](req);
    };
    real.Plugins.CapacitorHttp = {
      async request(req) {
        if (win.Capacitor !== real) throw new Error('w.Capacitor.nativePromise is not a function');
        return proxy.request(req);
      },
    };
  }

  // Avoid real Guard patching; Net uses CapacitorHttp when present.
  win.fetch = async () => ({ ok: true, text: async () => '{}', json: async () => ({}) });

  if (opts.secrets) win.SECRETS = { ...opts.secrets };

  loadLibs(win, [
    'www/lib/guard.js',
    'www/lib/audit.js',
    'www/lib/secrets.js',
    'www/lib/services.js',
    'www/lib/connections.js',
    'www/lib/keys.js',
    'www/lib/accounts.js',
    'www/lib/net.js',
  ]);

  return {
    win,
    calls,
    setResponse(res) { nextResponse = res; },
    async waitConnections() {
      if (win.Connections && win.Connections.ready) await win.Connections.ready;
    },
  };
}

/** Services tools may call (excludes shellOnly). */
function toolServices(SERVICES) {
  return Object.entries(SERVICES || {})
    .filter(([, s]) => !s.shellOnly)
    .map(([id, s]) => ({ id, ...s }));
}

module.exports = { loadNetHarness, toolServices };
