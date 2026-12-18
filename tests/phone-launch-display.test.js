'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { baseWindow, loadLibs } = require('./helpers/load');

function loadPhone(plugins) {
  const win = baseWindow();
  const writes = [];
  win.Audit = {
    write(e) { writes.push(e); },
    bytes: (v) => (v == null ? 0 : String(v).length),
    host: () => '',
  };
  win.__ShelfAudit = win.Audit;
  win.Capacitor = {
    isNativePlatform: () => true,
    Plugins: plugins || {},
  };
  loadLibs(win, ['www/lib/phone.js']);
  return { win, writes };
}

describe('Phone launch + display doors', () => {
  it('exposes launch and grayscale APIs in PERM_ORDER', () => {
    const { win } = loadPhone({});
    assert.equal(typeof win.Phone.launchArm, 'function');
    assert.equal(typeof win.Phone.launchDisarm, 'function');
    assert.equal(typeof win.Phone.grayscale, 'function');
    assert.equal(typeof win.Phone.settingsOpen, 'function');
    assert.ok(win.Phone.PERM_ORDER.includes('launch'));
    assert.ok(win.Phone.PERM_ORDER.includes('secureSettings'));
  });

  it('launchArm audits package count only (no package names)', async () => {
    const { win, writes } = loadPhone({
      Launch: {
        checkPermissions: async () => ({ launch: 'granted' }),
        requestPermissions: async () => ({ launch: 'granted' }),
        arm: async () => ({ ok: true, armed: true, packageCount: 2, action: 'home' }),
        disarm: async () => ({ ok: true, armed: false, packageCount: 0 }),
        status: async () => ({ serviceEnabled: true, armed: true, packageCount: 2, action: 'home' }),
      },
    });
    await win.Phone.launchArm({ packages: ['com.secret.app', 'com.other.app'] });
    const arm = writes.find(l => l.action === 'launch-arm');
    assert.ok(arm);
    assert.equal(arm.out, 2);
    assert.equal(JSON.stringify(arm).includes('com.secret'), false);
  });

  it('launchArm throws when accessibility is off', async () => {
    const { win } = loadPhone({
      Launch: {
        checkPermissions: async () => ({ launch: 'prompt' }),
        requestPermissions: async () => ({ launch: 'prompt' }),
        arm: async () => { throw new Error('should not arm'); },
      },
    });
    await assert.rejects(
      () => win.Phone.launchArm({ packages: ['com.x'] }),
      /Accessibility/
    );
  });

  it('grayscale set audits on/off without other secure values', async () => {
    const { win, writes } = loadPhone({
      Display: {
        checkPermissions: async () => ({ secureSettings: 'granted' }),
        requestPermissions: async () => ({ secureSettings: 'granted' }),
        grayscaleGet: async () => ({ on: false, canWrite: true }),
        grayscaleSet: async ({ on }) => ({ on, ok: true }),
        openSettings: async ({ which }) => ({ ok: true, which }),
      },
    });
    await win.Phone.grayscale(true);
    const g = writes.find(l => l.action === 'grayscale');
    assert.ok(g);
    assert.equal(g.note, 'on');
  });

  it('settingsOpen audits which screen', async () => {
    const { win, writes } = loadPhone({
      Display: {
        openSettings: async ({ which }) => ({ ok: true, which }),
      },
    });
    await win.Phone.settingsOpen('daltonizer');
    const s = writes.find(l => l.action === 'settings-open');
    assert.ok(s);
    assert.equal(s.note, 'daltonizer');
  });

  it('requireDoor throws when overlay is not granted', async () => {
    const { win } = loadPhone({
      Overlay: {
        checkPermissions: async () => ({ overlay: 'prompt' }),
        requestPermissions: async () => ({ overlay: 'prompt' }),
      },
    });
    await assert.rejects(() => win.Phone.requireDoor('overlay'), /overlay is still prompt/i);
  });

  it('grayscaleLevel audits the numeric level only', async () => {
    const { win, writes } = loadPhone({
      Overlay: {
        checkPermissions: async () => ({ overlay: 'granted' }),
        requestPermissions: async () => ({ overlay: 'granted' }),
        setWash: async ({ level }) => ({ level, shown: level > 0 }),
        getWash: async () => ({ level: 0.4, shown: true }),
      },
    });
    await win.Phone.grayscaleLevel(0.4);
    const g = writes.find(l => l.action === 'grayscale-level');
    assert.ok(g);
    assert.equal(g.note, '0.4');
  });

  it('degrades in browser when plugins are missing', async () => {
    const win = baseWindow();
    win.Audit = { write() {}, bytes: () => 0, host: () => '' };
    win.__ShelfAudit = win.Audit;
    win.Capacitor = { isNativePlatform: () => false, Plugins: {} };
    loadLibs(win, ['www/lib/phone.js']);
    assert.equal(await win.Phone.allow('launch'), 'unavailable');
    const disarmed = await win.Phone.launchIntercept();
    assert.equal(disarmed.armed, false);
    assert.equal(await win.Phone.grayscale(), null);
    assert.equal(await win.Phone.settingsOpen('display'), null);
  });

  it('launchRules normalizes times/actions and audits counts only', async () => {
    let sent = null;
    const { win, writes } = loadPhone({
      Launch: {
        checkPermissions: async () => ({ launch: 'granted' }),
        requestPermissions: async () => ({ launch: 'granted' }),
        setRules: async ({ rules }) => { sent = rules; return { ok: true, ruleCount: rules.length }; },
      },
    });
    await win.Phone.launchRules([{
      id: 'am', packages: ['com.secret.app'], days: [1, 2], from: '06:00', to: '12:30',
      action: { open: { package: 'com.ichi2.anki' } },
    }, { packages: ['com.other'], action: { open: { path: 'apps/run.html?id=x', id: 'x' } } }]);
    assert.equal(sent[0].from, 360);
    assert.equal(sent[0].to, 750);
    assert.equal(sent[0].action, 'open');
    assert.equal(sent[0].openPackage, 'com.ichi2.anki');
    assert.equal(sent[1].from, -1);
    assert.equal(sent[1].openPath, 'apps/run.html?id=x');
    const w = writes.find(l => l.action === 'launch-rules');
    assert.equal(w.out, 2);
    assert.equal(JSON.stringify(w).includes('com.secret'), false);
  });

  it('launchRules rejects bad input before touching the plugin', async () => {
    const { win } = loadPhone({
      Launch: {
        checkPermissions: async () => ({ launch: 'granted' }),
        setRules: async () => { throw new Error('should not be called'); },
      },
    });
    const L = win.Phone.launchRules;
    await assert.rejects(() => L([{ packages: [] }]), /at least one package/);
    await assert.rejects(() => L([{ packages: ['a'], from: '25:00', to: '06:00' }]), /HH:MM/);
    await assert.rejects(() => L([{ packages: ['a'], from: '06:00' }]), /both from and to/);
    await assert.rejects(() => L([{ packages: ['a'], days: [7] }]), /Sunday/);
    await assert.rejects(() => L([{ packages: ['a'], action: { open: { path: '/x' } } }]), /relative/);
    await assert.rejects(() => L([{ packages: ['a'], action: { open: {} } }]), /action must be/);
  });

  it('launchLock needs a future time; apps lists from the plugin', async () => {
    let locked = null;
    const { win } = loadPhone({
      Launch: {
        checkPermissions: async () => ({ launch: 'granted' }),
        requestPermissions: async () => ({ launch: 'granted' }),
        lock: async (o) => { locked = o; return { ok: true, locked: true, lockedUntil: o.until }; },
        apps: async () => ({ apps: [{ packageName: 'a', label: 'A' }] }),
      },
    });
    await assert.rejects(() => win.Phone.launchLock({ until: Date.now() - 1 }), /future/);
    const until = Date.now() + 1e6;
    await win.Phone.launchLock({ until, blockSettings: true });
    assert.equal(locked.until, until);
    assert.equal(locked.blockSettings, true);
    assert.deepEqual(await win.Phone.apps(), [{ packageName: 'a', label: 'A' }]);
  });
});
