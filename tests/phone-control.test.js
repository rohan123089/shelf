'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { baseWindow, loadLibs } = require('./helpers/load');

function loadPhone(control, granted = true) {
  const win = baseWindow();
  const writes = [];
  win.Audit = { write(e) { writes.push(e); }, bytes: v => (v == null ? 0 : String(v).length), host: () => '' };
  win.__ShelfAudit = win.Audit;
  const C = Object.assign({
    checkPermissions: async () => ({ control: granted ? 'granted' : 'prompt' }),
    requestPermissions: async () => ({ control: granted ? 'granted' : 'prompt' }),
  }, control || {});
  win.Capacitor = { isNativePlatform: () => true, Plugins: { Control: C } };
  loadLibs(win, ['www/lib/phone.js']);
  return { win, writes, C };
}

describe('Phone.control (accessibility-driven phone control)', () => {
  it('exports the surface and the control door', () => {
    const { win } = loadPhone();
    for (const k of ['status', 'screen', 'tap', 'swipe', 'click', 'type', 'scroll',
                     'global', 'apps', 'openApp']) {
      assert.equal(typeof win.Phone.control[k], 'function', k);
    }
    assert.ok(win.Phone.PERM_ORDER.includes('control'));
  });

  it('status() reports control from the plugin', async () => {
    const { win } = loadPhone({}, false);
    assert.equal((await win.Phone.status()).control, 'prompt');
  });

  it('fails closed (no native call) while the service is off', async () => {
    let calls = 0;
    const { win } = loadPhone({ tap: async () => { calls++; return {}; } }, false);
    await assert.rejects(() => win.Phone.control.tap(10, 10), /control/i);
    assert.equal(calls, 0);
  });

  it('tap validates coordinates, calls native, audits without coordinates', async () => {
    let got;
    const { win, writes } = loadPhone({ tap: async o => { got = o; return { ok: true }; } });
    await assert.rejects(() => win.Phone.control.tap('a', 5), /x/i);
    await assert.rejects(() => win.Phone.control.tap(5, -1), /y/i);
    await win.Phone.control.tap(120.4, 300);
    assert.equal(got.x, 120);
    assert.equal(got.y, 300);
    const line = writes.find(w => w.action === 'control-tap');
    assert.ok(line);
    assert.equal(JSON.stringify(line).includes('120'), false);
  });

  it('swipe clamps duration and validates points', async () => {
    let got;
    const { win } = loadPhone({ swipe: async o => { got = o; return { ok: true }; } });
    await assert.rejects(() => win.Phone.control.swipe(1, 2, 3), /swipe/i);
    await win.Phone.control.swipe(10, 900, 10, 200, 99999);
    assert.equal(got.durationMs, 5000);
    await win.Phone.control.swipe(10, 900, 10, 200);
    assert.equal(got.durationMs, 300);
  });

  it('click needs a selector; a bare string means visible text', async () => {
    let got;
    const { win, writes } = loadPhone({ click: async o => { got = o; return { clicked: true }; } });
    await assert.rejects(() => win.Phone.control.click({}), /text|id|desc/i);
    await assert.rejects(() => win.Phone.control.click({ text: 'x'.repeat(201) }), /long/i);
    await win.Phone.control.click('Send my-secret-label');
    assert.equal(got.text, 'Send my-secret-label');
    assert.equal(JSON.stringify(writes).includes('my-secret-label'), false);
    await win.Phone.control.click({ id: 'com.app:id/ok', index: 1 });
    assert.equal(got.id, 'com.app:id/ok');
    assert.equal(got.index, 1);
  });

  it('type audits length only', async () => {
    let got;
    const { win, writes } = loadPhone({ type: async o => { got = o; return { typed: true }; } });
    await assert.rejects(() => win.Phone.control.type(5), /text/i);
    await assert.rejects(() => win.Phone.control.type('x'.repeat(5001)), /long/i);
    await win.Phone.control.type('hunter2-password');
    assert.equal(got.text, 'hunter2-password');
    const line = writes.find(w => w.action === 'control-type');
    assert.equal(line.out, 'hunter2-password'.length);
    assert.equal(JSON.stringify(writes).includes('hunter2'), false);
  });

  it('scroll and global accept only known values', async () => {
    const seen = [];
    const { win } = loadPhone({
      scroll: async o => { seen.push(o); return {}; },
      global: async o => { seen.push(o); return {}; },
    });
    await assert.rejects(() => win.Phone.control.scroll('sideways'), /direction/i);
    await assert.rejects(() => win.Phone.control.global('format'), /action/i);
    await win.Phone.control.scroll('down');
    for (const a of ['back', 'home', 'recents', 'notifications', 'quickSettings',
                     'lock', 'screenshot', 'powerDialog']) {
      await win.Phone.control.global(a);
    }
    assert.equal(seen.length, 9);
  });

  it('screen() returns nodes, audits count + bytes, caps maxNodes', async () => {
    let got;
    const tree = { package: 'com.x', nodes: [{ t: 'Inbox private text' }, { t: 'b' }] };
    const { win, writes } = loadPhone({ screen: async o => { got = o; return tree; } });
    const r = await win.Phone.control.screen({ maxNodes: 99999 });
    assert.equal(got.maxNodes, 1000);
    assert.equal(r.nodes.length, 2);
    const line = writes.find(w => w.action === 'control-screen');
    assert.equal(line.note, '2 nodes');
    assert.equal(JSON.stringify(writes).includes('private text'), false);
    assert.equal(JSON.stringify(writes).includes('com.x'), false);
  });

  it('apps() / openApp() never audit package names', async () => {
    let opened;
    const { win, writes } = loadPhone({
      apps: async () => ({ apps: [{ package: 'com.secret.bank', label: 'Bank' }] }),
      openApp: async o => { opened = o; return { opened: true }; },
    });
    const a = await win.Phone.control.apps();
    assert.equal(a.apps.length, 1);
    await assert.rejects(() => win.Phone.control.openApp(''), /package/i);
    await win.Phone.control.openApp('com.secret.bank');
    assert.equal(opened.package, 'com.secret.bank');
    assert.equal(JSON.stringify(writes).includes('com.secret'), false);
    assert.ok(writes.find(w => w.action === 'control-open-app'));
  });
});

describe('Phone.control blocklist (shell only)', () => {
  it('setBlocklist validates package names, caps the list and calls native', async () => {
    let got;
    const { win } = loadPhone({ setBlocklist: async o => { got = o; return { count: o.packages.length }; } });
    await assert.rejects(() => win.Phone.control.setBlocklist('com.bank'), /list/i);
    await assert.rejects(() => win.Phone.control.setBlocklist(['not a package']), /package/i);
    await assert.rejects(() => win.Phone.control.setBlocklist(new Array(201).fill('com.a.b')), /too many/i);
    const r = await win.Phone.control.setBlocklist(['com.bank.app', 'com.bank.app', 'org.wallet.x']);
    assert.equal(JSON.stringify(got.packages), '["com.bank.app","org.wallet.x"]');
    assert.equal(r.count, 2);
  });

  it('getBlocklist returns the list from native', async () => {
    const { win } = loadPhone({ getBlocklist: async () => ({ packages: ['com.bank.app'] }) });
    assert.equal(JSON.stringify(await win.Phone.control.getBlocklist()), '["com.bank.app"]');
  });

  it('audits the count, not the package names', async () => {
    const { win, writes } = loadPhone({ setBlocklist: async () => ({ count: 1 }) });
    await win.Phone.control.setBlocklist(['com.secret.bank']);
    assert.equal(JSON.stringify(writes).includes('secret'), false);
    assert.ok(writes.some(w => w.action === 'control-blocklist'));
  });
});


describe('Connect page blocklist screen', () => {
  const fs = require('fs');
  const path = require('path');
  const html = fs.readFileSync(path.resolve(__dirname, '../www/apps/setup.html'), 'utf8');

  it('has the box and talks to the shell-only API', () => {
    assert.match(html, /id="blocklist"/);
    assert.match(html, /Phone\.control\.getBlocklist\(\)/);
    assert.match(html, /Phone\.control\.setBlocklist\(list\)/);
  });

  it('setup.html runs in the shell, not in a sealed tool', () => {
    assert.equal(/ToolAPI\.lockParent/.test(html), false);
  });
});

describe('Blocklist app picker', () => {
  const fs = require('fs');
  const path = require('path');
  const html = fs.readFileSync(path.resolve(__dirname, '../www/apps/setup.html'), 'utf8');

  it('lists apps through Phone.control.apps and builds rows with textContent, not innerHTML', () => {
    assert.match(html, /Phone\.control\.apps\(\)/);
    assert.match(html, /name\.textContent = a\.label/);
    assert.match(html, /pkg\.textContent = a\.package/);
    const picker = html.slice(html.indexOf('const pick ='), html.indexOf('save.onclick'));
    assert.equal(/innerHTML/.test(picker), false);
  });

  it('apps() is the gated shell call, so an app list needs the control door', async () => {
    let called = 0;
    const { win } = loadPhone({ apps: async () => { called++; return { apps: [{ package: 'com.a.b', label: 'A' }] }; } }, false);
    await assert.rejects(() => win.Phone.control.apps(), /control/i);
    assert.equal(called, 0);
  });
});
