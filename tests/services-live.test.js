'use strict';

/**
 * Live smoke tests — hits real public APIs over the network.
 * Paid / OAuth services are skipped unless the matching env var is set:
 *   SHELF_TEST_OPENAI_KEY, SHELF_TEST_ANTHROPIC_KEY, SHELF_TEST_GEMINI_KEY,
 *   SHELF_TEST_MAPS_KEY, SHELF_TEST_GITHUB_TOKEN, SHELF_TEST_UNPAYWALL_EMAIL
 */

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { baseWindow, loadLibs } = require('./helpers/load');

function loadLiveNet(secrets = {}) {
  const win = baseWindow();
  win.location = {
    href: 'https://shelf.local/apps/keys.html',
    origin: 'https://shelf.local',
    pathname: '/apps/keys.html',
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
  win.SECRETS = secrets;

  win.fetch = globalThis.fetch.bind(globalThis);
  win.__ShelfRawFetch = win.fetch;

  const store = win.Store._data;
  function makeNs(name) {
    const prefix = name + ':';
    return {
      async get(key, fallback = null) {
        const k = prefix + key;
        return store.has(k) ? store.get(k) : fallback;
      },
      async set(key, value) { store.set(prefix + key, value); return value; },
      async del(key) { store.delete(prefix + key); },
    };
  }
  win.Store = {
    ns: makeNs,
    __ns: makeNs,
    setToolFence() {},
    on() {},
  };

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

  if (!win.__ShelfRawFetch) win.__ShelfRawFetch = globalThis.fetch.bind(globalThis);
  return win;
}

async function ready(win) {
  if (win.Connections && win.Connections.ready) await win.Connections.ready;
}

function isTransient(err) {
  const status = err && err.status;
  if (status === 429 || status === 503 || status === 502) return true;
  const msg = String((err && err.message) || err || '');
  return /ECONNRESET|ETIMEDOUT|ENOTFOUND|fetch failed|socket|network/i.test(msg);
}

async function withRetry(fn, { tries = 3, delayMs = 800 } = {}) {
  let last;
  for (let i = 0; i < tries; i++) {
    try {
      return await fn();
    } catch (err) {
      last = err;
      if (!isTransient(err) || i === tries - 1) throw err;
      await new Promise(r => setTimeout(r, delayMs * (i + 1)));
    }
  }
  throw last;
}

const FREE = [
  { id: 'pubmed', check: (r) => r && (r.einforesult || r.result || r.header) },
  { id: 'crossref', check: (r) => r && r.message },
  { id: 'openalex', check: (r) => r && (r.results || r.meta || Array.isArray(r)) },
  { id: 'europepmc', check: (r) => r && (r.resultList || r.hitCount != null || r.version) },
  { id: 'semanticscholar', check: (r) => r && (r.data || r.total != null || r.offset != null) },
  { id: 'trials', check: (r) => r && (r.studies || r.totalCount != null) },
  { id: 'rxnorm', check: (r) => r && (r.idGroup || r.approximateGroup || r.rxnormdata) },
  { id: 'openfda', check: (r) => r && (r.results || r.meta) },
  { id: 'npi', check: (r) => r && (r.results || r.result_count != null) },
  { id: 'github', check: (r) => r && (r.resources || r.rate) },
  { id: 'weather', check: (r) => r && r.properties && r.properties.forecast },
];

describe('Live API smoke (public / free)', () => {
  for (const { id, check } of FREE) {
    it(id + ' Net.test reaches the real host', { timeout: 45000 }, async (t) => {
      const win = loadLiveNet();
      await ready(win);
      try {
        await withRetry(() => win.Net.test(id));
        const svc = win.SERVICES[id];
        const body = await withRetry(() => win.Net.call(id, svc.test.path, {
          method: svc.test.method || 'GET',
          params: svc.test.params,
        }));
        assert.ok(check(body), id + ' unexpected response shape: ' + JSON.stringify(body).slice(0, 200));
      } catch (err) {
        if (isTransient(err)) {
          t.skip(id + ' transient upstream failure: ' + ((err && err.message) || err));
          return;
        }
        throw err;
      }
    });
  }

  const upEmail = process.env.SHELF_TEST_UNPAYWALL_EMAIL;
  it(
    'unpaywall Net.test with email key' + (upEmail ? '' : ' (skip — set SHELF_TEST_UNPAYWALL_EMAIL)'),
    { timeout: 30000, skip: !upEmail },
    async () => {
      const win = loadLiveNet();
      await ready(win);
      await win.Keys.set('unpaywall', upEmail);
      assert.equal(await win.Net.test('unpaywall'), true);
    }
  );
});

describe('Live API smoke (keyed — skipped without env)', () => {
  const keyed = [
    {
      id: 'openai',
      env: 'SHELF_TEST_OPENAI_KEY',
      check: (r) => r && Array.isArray(r.data),
    },
    {
      id: 'anthropic',
      env: 'SHELF_TEST_ANTHROPIC_KEY',
      check: (r) => r && (Array.isArray(r.data) || r.type),
    },
    {
      id: 'gemini',
      env: 'SHELF_TEST_GEMINI_KEY',
      check: (r) => r && (Array.isArray(r.models) || r.error == null),
    },
    {
      id: 'geocoding',
      env: 'SHELF_TEST_MAPS_KEY',
      secret: 'maps',
      check: (r) => r && (r.status === 'OK' || r.results),
    },
    {
      id: 'distance',
      env: 'SHELF_TEST_MAPS_KEY',
      secret: 'maps',
      check: (r) => r && (r.status === 'OK' || r.rows),
    },
    {
      id: 'places',
      env: 'SHELF_TEST_MAPS_KEY',
      secret: 'maps',
      check: (r) => r && (r.places || r.error == null),
    },
  ];

  for (const row of keyed) {
    const key = process.env[row.env];
    it(
      row.id + ' live Net.test' + (key ? '' : ' (skip — set ' + row.env + ')'),
      { timeout: 45000, skip: !key },
      async () => {
        const secrets = {};
        if (row.secret) secrets[row.secret] = key;
        const win = loadLiveNet(secrets);
        await ready(win);
        if (!row.secret) await win.Keys.set(row.id, key);
        assert.equal(await withRetry(() => win.Net.test(row.id)), true);
        const svc = win.SERVICES[row.id];
        const body = await withRetry(() => win.Net.call(row.id, svc.test.path, {
          method: svc.test.method || 'GET',
          params: svc.test.params,
          body: svc.test.body,
          headers: svc.test.headers,
        }));
        assert.ok(row.check(body), row.id + ' bad shape: ' + JSON.stringify(body).slice(0, 240));
      }
    );
  }
});
