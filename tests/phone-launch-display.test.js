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
});
