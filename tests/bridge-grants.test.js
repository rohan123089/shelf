'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { baseWindow, loadLibs } = require('./helpers/load');

function load() {
  const win = baseWindow();
  const calls = [];
  const dbs = {};
  win.Audit = { write(e) { calls.push(['audit', e]); } };
  const rec = (name) => async (...a) => { calls.push([name, a]); return { ok: true }; };
  win.Phone = {
    notify: rec('notify'), copy: rec('copy'), photo: rec('photo'), where: rec('where'),
    contacts: rec('contacts'), overlayShow: rec('overlayShow'), launchArm: rec('launchArm'),
    notifyMute: rec('notifyMute'), usage: rec('usage'), grayscale: rec('grayscale'),
    fs: { read: rec('fs.read'), write: rec('fs.write'), uri: rec('fs.uri') },
  };
  win.Net = { call: rec('Net.call') };
  win.Jobs = { arm: rec('Jobs.arm'), list: rec('Jobs.list') };
  win.Accounts = { has: rec('Accounts.has'), authCredential: rec('Accounts.authCredential') };
  win.Outbox = { push: rec('Outbox.push') };
  win.Hub = { digest: rec('Hub.digest') };
  win.Inbox = { subscribe: rec('Inbox.subscribe') };
  win.Bus = { publish: rec('Bus.publish'), get: rec('Bus.get') };
  win.Store = {
    ns(name) {
      calls.push(['Store.ns', name]);
      return dbs[name] || (dbs[name] = { get: rec('db.get'), set: rec('db.set') });
    },
    publish: rec('Store.publish'),
    shared: rec('Store.shared'),
  };
  loadLibs(win, ['www/lib/bridge.js']);
  return { win, calls };
}
const site = (grants) => ({ site: 'https://a.example', grants });

describe('bridge grants: default deny', () => {
  it('basic calls work with no grants', async () => {
    const { win, calls } = load();
    await win.ShelfBridge.runOp('Phone.notify', ['hi'], site([]));
    await win.ShelfBridge.runOp('Phone.copy', ['x'], site([]));
    assert.ok(calls.some(c => c[0] === 'notify'));
  });

  it('with no ctx at all only basic calls are allowed', async () => {
    const { win } = load();
    await win.ShelfBridge.runOp('Phone.notify', ['x']);
    await assert.rejects(() => win.ShelfBridge.runOp('Phone.photo', []), /not allowed|grant/i);
  });

  for (const [op, group] of [
    ['Phone.photo', 'phone'], ['Phone.where', 'phone'], ['Phone.contacts', 'phone'],
    ['Phone.overlayShow', 'power'], ['Phone.launchArm', 'power'], ['Phone.notifyMute', 'power'],
    ['Phone.usage', 'power'], ['Phone.grayscale', 'power'],
    ['Net.call', 'net'], ['Accounts.authCredential', 'accounts'], ['Accounts.has', 'accounts'],
    ['Jobs.arm', 'jobs'], ['Outbox.push', 'sync'], ['Hub.digest', 'sync'], ['Inbox.subscribe', 'sync'],
    ['Phone.fs.read', 'fs'], ['Phone.fs.write', 'fs'],
    ['Store.publish', 'shared'], ['Store.shared', 'shared'], ['Bus.publish', 'shared'],
  ]) {
    it(op + ' needs the "' + group + '" grant', async () => {
      const { win, calls } = load();
      const args = op === 'Net.call' ? ['svc', '/x'] : op.startsWith('Phone.fs') ? ['a.txt', 'x'] : op.startsWith('Store.') ? ['n', 'k', 1] : [];
      await assert.rejects(() => win.ShelfBridge.runOp(op, args, site([])), /grant/i);
      assert.equal(calls.length, 0, 'must not reach the real API');
      // a different group does not help
      const other = group === 'phone' ? 'net' : 'phone';
      await assert.rejects(() => win.ShelfBridge.runOp(op, args, site([other])), /grant/i);
      await win.ShelfBridge.runOp(op, args, site([group]));
      assert.ok(calls.length > 0);
    });
  }

  it('groupOf names the group, null for unknown ops', () => {
    const { win } = load();
    assert.equal(win.ShelfBridge.groupOf('Phone.notify'), 'basic');
    assert.equal(win.ShelfBridge.groupOf('Phone.photo'), 'phone');
    assert.equal(win.ShelfBridge.groupOf('Nope.x'), null);
  });

  it('unknown grant names in ctx are ignored', async () => {
    const { win } = load();
    await assert.rejects(() => win.ShelfBridge.runOp('Phone.photo', [], site(['everything', '*', 'all'])), /grant/i);
  });
});

describe('bridge grants: Store is namespaced per site', () => {
  it('prefixes the namespace and keeps two sites apart', async () => {
    const { win, calls } = load();
    await win.ShelfBridge.runOp('Store.ns.set', ['todo', 'k', 1], { site: 'https://a.example', grants: [] });
    await win.ShelfBridge.runOp('Store.ns.set', ['todo', 'k', 2], { site: 'https://b.example', grants: [] });
    const names = calls.filter(c => c[0] === 'Store.ns').map(c => c[1]);
    assert.equal(names.length, 2);
    assert.notEqual(names[0], names[1]);
    for (const n of names) assert.match(n, /^site-[a-z0-9.-]+-[0-9a-f]{6}-todo$/);
  });

  it('cannot reach shell or other-site namespaces', async () => {
    const { win } = load();
    for (const ns of ['_apps', '_shared', 'a:b', '', '../x', 'x'.repeat(80)]) {
      await assert.rejects(() => win.ShelfBridge.runOp('Store.ns.get', [ns, 'k'], site([])), /namespace/i, ns);
    }
  });
});

describe('bridge grants: fs jail', () => {
  it('confines a site to its own folder under DATA/CACHE', async () => {
    const { win, calls } = load();
    await win.ShelfBridge.runOp('Phone.fs.write', ['notes/a.txt', 'hi'], site(['fs']));
    const w = calls.find(c => c[0] === 'fs.write')[1];
    assert.match(w[0], /^sites\/[a-z0-9.-]+-[0-9a-f]{6}\/notes\/a\.txt$/);
    assert.equal(JSON.stringify(w[2].directory), '"DATA"');
  });

  it('rejects traversal and wide directories', async () => {
    const { win } = load();
    for (const p of ['../x', '/etc/passwd', 'a/../../b', '']) {
      await assert.rejects(() => win.ShelfBridge.runOp('Phone.fs.read', [p], site(['fs'])), undefined, p);
    }
    await assert.rejects(
      () => win.ShelfBridge.runOp('Phone.fs.read', ['a', { directory: 'DOCUMENTS' }], site(['fs'])), /DATA or CACHE/);
  });
});

describe('bridge grants: requesting access', () => {
  it('Shelf.grants lists what is granted; Shelf.request asks the user', async () => {
    const { win } = load();
    let asked = null;
    const ctx = { site: 'https://a.example', grants: ['phone'], request: async (g) => { asked = g; return ['phone', 'net']; } };
    const g = await win.ShelfBridge.runOp('Shelf.grants', [], ctx);
    assert.equal(JSON.stringify(g), JSON.stringify(['basic', 'phone']));
    const r = await win.ShelfBridge.runOp('Shelf.request', [['net', 'bogus']], ctx);
    assert.equal(JSON.stringify(asked), JSON.stringify(['net']));
    assert.equal(JSON.stringify(r), JSON.stringify(['basic', 'phone', 'net']));
  });

  it('with no request hook nothing is granted', async () => {
    const { win } = load();
    const r = await win.ShelfBridge.runOp('Shelf.request', [['net']], site([]));
    assert.equal(JSON.stringify(r), JSON.stringify(['basic']));
  });

  it('a site cannot grant itself by naming grants in args', async () => {
    const { win } = load();
    await assert.rejects(() => win.ShelfBridge.runOp('Phone.photo', [{ grants: ['phone'] }], site([])), /grant/i);
  });
});
