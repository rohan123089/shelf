'use strict';

/**
 * Boots the whole shell (every lib the home screen loads, in index.html order)
 * inside a vm with a stubbed browser, so wiring tests can call real code.
 *
 *   const { win, calls } = shellWindow({ native: true });
 *
 * native:false → plain browser (Capacitor undefined, Phone.isNative false).
 * native:true  → a recording fake Capacitor: every plugin method exists, is
 *                async, and is logged to `calls` as "Plugin.method".
 */

const { baseWindow, loadScript, installIndexedDB } = require('./load');

const LIBS = [
  'guard', 'store', 'bus', 'audit', 'secrets', 'services', 'connections',
  'keys', 'accounts', 'net', 'phone', 'jobs', 'outbox', 'hub', 'inbox',
  'incoming', 'tool-api', 'manual', 'bridge',
];

const noop = () => {};

function fakeElement() {
  return new Proxy({
    style: {},
    classList: { add: noop, remove: noop, toggle: noop, contains: () => false },
    addEventListener: noop,
    removeEventListener: noop,
    appendChild: noop,
    removeChild: noop,
    setAttribute: noop,
    click: noop,
    remove: noop,
    querySelector: () => null,
    querySelectorAll: () => [],
    children: [],
  }, { get: (t, k) => (k in t ? t[k] : undefined), set: (t, k, v) => { t[k] = v; return true; } });
}

// Superset of every "granted" shape the Capacitor plugins answer with.
const GRANTED = {
  display: 'granted', location: 'granted', coarseLocation: 'granted',
  camera: 'granted', photos: 'granted', contacts: 'granted', sms: 'granted',
  speechRecognition: 'granted', result: 'granted', granted: true,
  readCalendar: 'granted', writeCalendar: 'granted', readSms: 'granted',
  receiveSms: 'granted', usage: 'granted', enabled: true, canDrawOverlays: true,
  accessibilityEnabled: true, listenerEnabled: true, supported: true,
  isSupported: true, available: true, connected: true, connectionType: 'wifi',
  control: 'granted', writeSettings: 'granted',
};

function fakeNative(calls, overrides) {
  const plugins = new Proxy({}, {
    get(target, name) {
      if (typeof name !== 'string') return undefined;
      if (overrides && overrides[name]) return overrides[name];
      if (!target[name]) {
        target[name] = new Proxy({}, {
          get(_t, method) {
            if (typeof method !== 'string' || method === 'then') return undefined;
            return async (args) => {
              calls.push(name + '.' + method);
              return Object.assign({}, GRANTED, defaultReturn(name, method), { _args: args });
            };
          },
        });
      }
      return target[name];
    },
  });
  return {
    isNativePlatform: () => true,
    getPlatform: () => 'android',
    isPluginAvailable: () => true,
    Plugins: plugins,
    registerPlugin: (n) => plugins[n],
  };
}

function defaultReturn(plugin, method) {
  const k = plugin + '.' + method;
  switch (k) {
    case 'Device.getInfo': return { model: 'Pixel', platform: 'android', osVersion: '15' };
    case 'Device.getBatteryInfo': return { batteryLevel: 0.9, isCharging: false };
    case 'Network.getStatus': return { connected: true, connectionType: 'wifi' };
    case 'Geolocation.getCurrentPosition':
      return { coords: { latitude: 41.79, longitude: -88.01, accuracy: 5 } };
    case 'Clipboard.read': return { type: 'text/plain', value: 'pasted' };
    case 'LocalNotifications.getPending': return { notifications: [] };
    case 'LocalNotifications.schedule': return { notifications: [{ id: 1 }] };
    case 'Messages.getMessages': return { messages: [] };
    case 'Contacts.getContacts': return { contacts: [] };
    case 'ShelfCalendar.listEvents': return { events: [] };
    case 'ShelfCalendar.listCalendars': return { calendars: [] };
    case 'Usage.query': return { apps: [] };
    case 'Usage.foreground': return { packageName: null };
    case 'Launch.status': return { armed: false, packages: [] };
    case 'NotifyPolicy.getMute': return { muted: false, packages: [] };
    case 'Overlay.getWash': return { level: 0 };
    case 'BarcodeScanner.scan': return { barcodes: [{ rawValue: 'QR-TEXT' }] };
    case 'Ocr.recognize': return { text: 'hello' };
    case 'Camera.getPhoto': return { dataUrl: 'data:image/jpeg;base64,AAAA' };
    case 'Homescreen.isSupported': return { supported: true };
    case 'Incoming.consume': return { events: [] };
    default: return {};
  }
}

function shellWindow({ native = false, overrides, url } = {}) {
  const win = baseWindow();
  installIndexedDB(win);
  // store.js / audit.js / guard.js are the real ones here.
  delete win.Store;
  delete win.Audit;
  delete win.__ShelfAudit;
  delete win.Guard;
  delete win.SECRETS;
  delete win.SERVICES;

  const calls = [];
  const opened = [];
  const doc = {
    addEventListener: noop,
    removeEventListener: noop,
    querySelector: () => null,
    querySelectorAll: () => [],
    getElementById: () => null,
    createElement: fakeElement,
    head: fakeElement(),
    body: fakeElement(),
    documentElement: fakeElement(),
    readyState: 'complete',
    hidden: false,
    visibilityState: 'visible',
  };
  Object.assign(win, {
    document: doc,
    location: {
      href: url || 'https://shelf.local/index.html',
      origin: 'https://shelf.local',
      pathname: '/index.html',
      search: '',
      hash: '',
    },
    navigator: { sendBeacon: () => true, userAgent: 'node', onLine: true, clipboard: undefined },
    XMLHttpRequest: function () {},
    WebSocket: function () {},
    EventSource: function () {},
    fetch: async () => ({ ok: true, status: 200, text: async () => '{}', json: async () => ({}) }),
    performance: { now: () => Date.now() },
    Proxy,
    Symbol,
    Reflect,
    Intl,
    Function,
    TextEncoder,
    TextDecoder,
    Blob,
    Event,
    CustomEvent: class CustomEvent {},
    addEventListener: noop,
    removeEventListener: noop,
    dispatchEvent: noop,
    localStorage: { getItem: () => null, setItem: noop, removeItem: noop },
    history: { pushState: noop, replaceState: noop, back: noop },
    crypto: require('crypto').webcrypto,
    open: (u) => { opened.push(u); return {}; },
    alert: noop,
    confirm: () => true,
    prompt: () => null,
    Capacitor: native ? fakeNative(calls, overrides) : undefined,
  });
  win.XMLHttpRequest.prototype.open = noop;
  win.XMLHttpRequest.prototype.send = noop;
  win.WebSocket.prototype = {};
  win.EventSource.prototype = {};
  win.parent = win;
  win.top = win;
  win.self = win;
  win.window = win;

  const quiet = console.warn;
  console.warn = noop;
  try {
    for (const f of LIBS) loadScript(win, 'www/lib/' + f + '.js');
  } finally {
    console.warn = quiet;
  }
  return { win, calls, opened };
}

module.exports = { shellWindow, LIBS };
