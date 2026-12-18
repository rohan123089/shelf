'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { baseWindow, loadLibs } = require('./helpers/load');

function loadPhone(display, writeGranted = true) {
  const win = baseWindow();
  const writes = [];
  win.Audit = { write(e) { writes.push(e); }, bytes: v => (v == null ? 0 : String(v).length), host: () => '' };
  win.__ShelfAudit = win.Audit;
  const D = Object.assign({
    checkPermissions: async () => ({
      secureSettings: 'prompt', writeSettings: writeGranted ? 'granted' : 'prompt',
    }),
    openSettings: async () => ({ ok: true }),
  }, display || {});
  win.Capacitor = { isNativePlatform: () => true, Plugins: { Display: D } };
  loadLibs(win, ['www/lib/phone.js']);
  return { win, writes, D };
}

describe('Phone.settings (change phone settings)', () => {
  it('exports get / set / panel / torch and the writeSettings door', () => {
    const { win } = loadPhone();
    for (const k of ['get', 'set', 'panel', 'torch']) {
      assert.equal(typeof win.Phone.settings[k], 'function', k);
    }
    assert.ok(win.Phone.PERM_ORDER.includes('writeSettings'));
  });

  it('status() reports writeSettings separately from secureSettings', async () => {
    const { win } = loadPhone({}, true);
    const st = await win.Phone.status();
    assert.equal(st.writeSettings, 'granted');
    assert.equal(st.secureSettings, 'prompt');
  });

  it('get() returns the native snapshot and audits only a count', async () => {
    const { win, writes } = loadPhone({
      getSettings: async () => ({ brightness: 40, ringerMode: 'vibrate', volume: { media: 30 } }),
    });
    const r = await win.Phone.settings.get();
    assert.equal(r.brightness, 40);
    const line = writes.find(w => w.action === 'settings-get');
    assert.ok(line);
    assert.equal(JSON.stringify(line).includes('vibrate'), false);
  });

  it('set() rejects unknown keys and out-of-range values before native', async () => {
    let calls = 0;
    const { win } = loadPhone({ setSettings: async () => { calls++; return {}; } });
    const bad = [
      { wifi: true },
      { brightness: 101 }, { brightness: -1 }, { brightness: 'x' },
      { brightnessMode: 'dim' },
      { screenOffTimeoutMs: 100 }, { screenOffTimeoutMs: 99999999 },
      { fontScale: 3 },
      { ringerMode: 'loud' },
      { dnd: 'sometimes' },
      { volume: { media: 200 } }, { volume: { bass: 10 } },
      { rotationLock: 'yes' },
      {},
    ];
    for (const b of bad) await assert.rejects(() => win.Phone.settings.set(b), undefined, JSON.stringify(b));
    assert.equal(calls, 0);
  });

  it('set() sends valid patches and audits key names, never values', async () => {
    let got;
    const { win, writes } = loadPhone({ setSettings: async o => { got = o; return { applied: ['brightness'] }; } });
    await win.Phone.settings.set({
      brightness: 55, brightnessMode: 'manual', screenOffTimeoutMs: 60000, rotationLock: true,
      fontScale: 1.15, ringerMode: 'vibrate', dnd: 'priority',
      volume: { media: 30, ring: 80 },
    });
    assert.equal(got.brightness, 55);
    assert.equal(got.volume.ring, 80);
    const line = writes.find(w => w.action === 'settings-set');
    assert.ok(line);
    assert.match(line.note, /brightness/);
    assert.equal(/55|60000|vibrate|priority/.test(JSON.stringify(line)), false);
  });

  it('system-table keys need the writeSettings door; volume/ringer do not', async () => {
    let calls = 0;
    const { win } = loadPhone({ setSettings: async () => { calls++; return {}; } }, false);
    await assert.rejects(() => win.Phone.settings.set({ brightness: 50 }), /writeSettings|write settings/i);
    assert.equal(calls, 0);
    await win.Phone.settings.set({ volume: { media: 20 }, ringerMode: 'normal' });
    assert.equal(calls, 1);
  });

  it('panel() only opens known system panels', async () => {
    const seen = [];
    const { win } = loadPhone({ openPanel: async o => { seen.push(o.panel); return { ok: true }; } });
    await assert.rejects(() => win.Phone.settings.panel('root'), /panel/i);
    for (const p of ['internet', 'wifi', 'volume', 'nfc', 'bluetooth', 'airplane']) {
      await win.Phone.settings.panel(p);
    }
    assert.equal(seen.length, 6);
  });

  it('torch(on) passes a boolean', async () => {
    let got;
    const { win } = loadPhone({ torch: async o => { got = o; return { on: o.on }; } });
    await assert.rejects(() => win.Phone.settings.torch('yes'), /true or false/i);
    await win.Phone.settings.torch(true);
    assert.equal(got.on, true);
  });
});
