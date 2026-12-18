'use strict';

/**
 * What a loaded tool actually gets once run.html has called ToolAPI.lockParent()
 * and then built the iframe shim with the handoff shim.
 *
 * tool-seal.test.js checks a single seal. The real runner seals twice, and the
 * shell libs (Bus, Hub, Outbox, Incoming, Connections) used to look up
 * window.Store lazily — so after the lock they hit the fenced tool copy and
 * threw. These tests pin the documented tool surface in that real order.
 */

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { baseWindow, loadLibs, installIndexedDB } = require('./helpers/load');

function runnerWindow() {
  const win = baseWindow();
  installIndexedDB(win);
  win.SECRETS = {};
  win.Capacitor = { isNativePlatform: () => false, Plugins: {} };
  win.__ShelfAudit = { write() {}, around: async (_e, fn) => fn(), bytes: () => 0 };
  loadLibs(win, [
    'www/lib/store.js',
    'www/lib/bus.js',
    'www/lib/audit.js',
    'www/lib/services.js',
    'www/lib/connections.js',
    'www/lib/keys.js',
    'www/lib/accounts.js',
    'www/lib/net.js',
    'www/lib/phone.js',
    'www/lib/jobs.js',
    'www/lib/outbox.js',
    'www/lib/hub.js',
    'www/lib/inbox.js',
    'www/lib/incoming.js',
    'www/lib/tool-api.js',
  ]);
  return win;
}

/** What run.html does: lock the parent, build the shim, which consumes the one-shot handoff. */
function toolSurface(win, app) {
  win.__app = 'file:' + app;
  win.__unlock = win.ToolAPI.lockParent();
  win.ToolAPI.shimScript(app);
  return win.__shelfHandoff();
}

describe('loaded tool surface (lockParent → seal)', () => {
  it('keeps Accounts.ensure / connect / profile and read-only Connections', () => {
    const win = runnerWindow();
    const api = toolSurface(win, 'demo.html');
    assert.equal(typeof api.Accounts.has, 'function');
    assert.equal(typeof api.Accounts.ensure, 'function');
    assert.equal(typeof api.Accounts.connect, 'function');
    assert.equal(typeof api.Accounts.profile, 'function');
    assert.equal(typeof api.Accounts.accessToken, 'undefined');
    assert.ok(api.Connections, 'Connections is present');
    assert.equal(typeof api.Connections.list, 'function');
    assert.equal(typeof api.Connections.add, 'undefined');
    assert.equal(typeof api.Keys.has, 'function');
    assert.equal(typeof api.Keys.get, 'undefined');
    assert.equal(typeof api.Net.raw, 'undefined');
  });

  it('Bus reaches the manifest grant check instead of "needs Store"', async () => {
    const win = runnerWindow();
    const api = toolSurface(win, 'nogrant.html');
    for (const call of [
      () => api.Bus.publish('demo/x', { a: 1 }),
      () => api.Bus.get('demo/x'),
      () => api.Bus.on('demo/*', () => {}),
    ]) {
      await assert.rejects(call, err => {
        assert.doesNotMatch(err.message, /needs Store/);
        assert.match(err.message, /bus (publish|consume) grant/i);
        return true;
      });
    }
  });

  it('Bus.publish / Bus.get work with a granted manifest, from inside a tool', async () => {
    const win = runnerWindow();
    const html = '<script type="application/shelf-manifest">' +
      '{"bus":{"publish":["demo/x"],"consume":["demo/*"]}}</script>';
    await win.Incoming.applyShelfManifest(html, { from: 'file:granted.html' });
    const api = toolSurface(win, 'granted.html');
    const body = await api.Bus.publish('demo/x', { pct: 40 });
    assert.equal(body.pct, 40);
    assert.equal(body.v, 1);
    const seen = [];
    const off = await api.Bus.on('demo/*', (topic, payload) => seen.push([topic, payload.pct]));
    assert.deepEqual(seen, [['demo/x', 40]], 'retained last value is delivered on subscribe');
    off();
    assert.equal((await api.Bus.get('demo/x')).pct, 40);
  });

  it('Store.publish / Store.shared work from inside a tool', async () => {
    const win = runnerWindow();
    const html = '<script type="application/shelf-manifest">' +
      '{"publish":["weather:current"],"consume":["weather:current"]}</script>';
    await win.Incoming.applyShelfManifest(html, { from: 'file:wx.html' });
    const api = toolSurface(win, 'wx.html');
    await api.Store.publish('weather', 'current', { tempF: 72 });
    assert.equal((await api.Store.shared('weather', 'current')).tempF, 72);
  });

  it('Hub and Outbox status read their shell namespaces from inside a tool', async () => {
    const win = runnerWindow();
    const api = toolSurface(win, 'sync.html');
    const hub = await api.Hub.status();
    assert.equal(hub.v, 1);
    const out = await api.Outbox.status();
    assert.equal(out.pending, 0);
    assert.equal(await api.Outbox.hasKey(), false);
  });

  it('tool code cannot unlock the parent or reach the shell ToolAPI', () => {
    const win = runnerWindow();
    toolSurface(win, 'sneaky.html');
    assert.deepEqual(Object.keys(win.ToolAPI).sort(), ['cspMeta', 'lockParent', 'shimScript']);
    assert.equal(typeof win.ToolAPI.seal, 'undefined');
    assert.equal(typeof win.ToolAPI.unlockParent, 'undefined');
    assert.equal(win.ToolAPI.lockParent(), null, 'lockParent is inert while locked');
    assert.equal(typeof win.Keys.get, 'undefined');
    win.__unlock();
    assert.equal(typeof win.ToolAPI.unlockParent, 'function', 'shell ToolAPI is restored');
    assert.equal(typeof win.Keys.get, 'function');
  });

  it('tool code still cannot open shell namespaces', () => {
    const win = runnerWindow();
    const api = toolSurface(win, 'sneaky.html');
    assert.throws(() => api.Store.ns('_apps'), /shell namespaces/);
    assert.throws(() => api.Store.ns('_jobs'), /shell namespaces/);
    assert.equal(typeof api.Store.__ns, 'undefined');
    assert.equal(typeof api.Store.__wake, 'undefined');
    assert.equal(typeof api.Store.__setWakeHandler, 'undefined');
    assert.equal(typeof api.Jobs.wakeConsumers, 'undefined');
  });

  it('a publish from a locked tool still wakes opted-in tools', async () => {
    const win = runnerWindow();
    const sub = '<script type="application/shelf-manifest">' +
      '{"bus":{"consume":["demo/*"],"wake":true}}</script>';
    const pub = '<script type="application/shelf-manifest">' +
      '{"bus":{"publish":["demo/x"]}}</script>';
    await win.Store.ns('_apps').set('files', [
      { id: 's1', name: 'sub.html', html: sub },
      { id: 'p1', name: 'pub.html', html: pub },
    ]);
    await win.Incoming.applyShelfManifest(sub, { from: 'file:sub.html' });
    await win.Incoming.applyShelfManifest(pub, { from: 'file:pub.html' });

    const api = toolSurface(win, 'pub.html');
    // Jobs.wakeConsumers is not on the sealed Jobs — publish must still reach it.
    assert.equal(typeof win.Jobs.wakeConsumers, 'undefined');
    await api.Bus.publish('demo/x', { n: 1 });
    win.__unlock();
    const ids = (await win.Jobs.listBackgroundTasks()).map(t => t.id);
    assert.ok(ids.includes('wake:file:sub.html'), 'queued wake for ' + JSON.stringify(ids));
  });
});
