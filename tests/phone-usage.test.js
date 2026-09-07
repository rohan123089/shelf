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

describe('Phone.usage', () => {
  it('exposes usage and usageActive and includes usage in PERM_ORDER', () => {
    const { win } = loadPhone({});
    assert.equal(typeof win.Phone.usage, 'function');
    assert.equal(typeof win.Phone.usageActive, 'function');
    assert.ok(win.Phone.PERM_ORDER.includes('usage'));
  });

  it('status reports usage from the Usage plugin', async () => {
    const { win } = loadPhone({
      Usage: {
        checkPermissions: async () => ({ usage: 'granted' }),
      },
      LocalNotifications: { checkPermissions: async () => ({ display: 'granted' }) },
    });
    const st = await win.Phone.status();
    assert.equal(st.usage, 'granted');
  });

  it('allow(usage) opens requestPermissions and returns status', async () => {
    let requested = false;
    const { win } = loadPhone({
      Usage: {
        checkPermissions: async () => ({ usage: 'prompt' }),
        requestPermissions: async () => {
          requested = true;
          return { usage: 'prompt', openedSettings: true };
        },
      },
    });
    const st = await win.Phone.allow('usage');
    assert.equal(requested, true);
    assert.equal(st, 'prompt');
  });

  it('usage queries the plugin and audits count only (no package names)', async () => {
    const apps = [
      { packageName: 'com.secret.app', label: 'Secret', totalTimeForegroundMs: 90000, lastTimeUsed: 1 },
      { packageName: 'com.other', label: 'Other', totalTimeForegroundMs: 1000, lastTimeUsed: 2 },
    ];
    const { win, writes } = loadPhone({
      Usage: {
        checkPermissions: async () => ({ usage: 'granted' }),
        requestPermissions: async () => ({ usage: 'granted' }),
        query: async (opts) => {
          assert.equal(opts.limit, 5);
          return { apps, since: 1000, until: 2000 };
        },
      },
    });
    const rows = await win.Phone.usage({ limit: 5 });
    assert.equal(rows.length, 2);
    assert.equal(rows[0].packageName, 'com.secret.app');
    const line = writes.find(w => w.action === 'usage');
    assert.ok(line);
    assert.equal(line.kind, 'phone');
    assert.equal(line.dir, 'in');
    assert.match(line.note, /2 apps/);
    assert.equal(line.note.includes('com.secret'), false);
    assert.equal(line.note.includes('Secret'), false);
  });

  it('usage throws a clear error when access is off', async () => {
    const { win } = loadPhone({
      Usage: {
        checkPermissions: async () => ({ usage: 'prompt' }),
        requestPermissions: async () => ({ usage: 'prompt' }),
        query: async () => ({ apps: [] }),
      },
    });
    await assert.rejects(() => win.Phone.usage(), /Usage access/);
  });

  it('usageActive returns foreground package and audits without the name', async () => {
    const { win, writes } = loadPhone({
      Usage: {
        checkPermissions: async () => ({ usage: 'granted' }),
        requestPermissions: async () => ({ usage: 'granted' }),
        foreground: async () => ({ packageName: 'com.hidden', label: 'Hidden' }),
      },
    });
    const fg = await win.Phone.usageActive();
    assert.ok(fg);
    assert.equal(fg.packageName, 'com.hidden');
    assert.equal(fg.label, 'Hidden');
    const line = writes.find(w => w.action === 'usage-active');
    assert.ok(line);
    assert.equal(line.note, 'foreground');
    assert.equal(line.note.includes('com.hidden'), false);
  });

  it('ask reports usage without calling requestPermissions', async () => {
    let requested = false;
    const { win } = loadPhone({
      LocalNotifications: { requestPermissions: async () => ({ display: 'granted' }) },
      Usage: {
        checkPermissions: async () => ({ usage: 'prompt' }),
        requestPermissions: async () => {
          requested = true;
          return { usage: 'granted' };
        },
      },
    });
    const r = await win.Phone.ask();
    assert.equal(r.usage, 'prompt');
    assert.equal(requested, false);
  });

  it('degrades in browser when plugin is missing', async () => {
    const win = baseWindow();
    win.Capacitor = { isNativePlatform: () => false, Plugins: {} };
    loadLibs(win, ['www/lib/phone.js']);
    const st = await win.Phone.status();
    assert.equal(st.usage, 'unavailable');
    const rows = await win.Phone.usage();
    assert.ok(Array.isArray(rows));
    assert.equal(rows.length, 0);
    assert.equal(await win.Phone.usageActive(), null);
  });
});
