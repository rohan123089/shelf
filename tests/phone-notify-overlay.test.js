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

describe('Phone.notifyPolicy + overlay', () => {
  it('exposes mute/overlay APIs and includes doors in PERM_ORDER', () => {
    const { win } = loadPhone({});
    assert.equal(typeof win.Phone.notifyMute, 'function');
    assert.equal(typeof win.Phone.notifyUnmute, 'function');
    assert.equal(typeof win.Phone.overlayShow, 'function');
    assert.equal(typeof win.Phone.overlayHide, 'function');
    assert.equal(typeof win.Phone.launchIntercept, 'function');
    assert.ok(win.Phone.PERM_ORDER.includes('notifyPolicy'));
    assert.ok(win.Phone.PERM_ORDER.includes('overlay'));
  });

  it('status reports notifyPolicy and overlay from plugins', async () => {
    const { win } = loadPhone({
      NotifyPolicy: {
        checkPermissions: async () => ({ notifyPolicy: 'granted' }),
      },
      Overlay: {
        checkPermissions: async () => ({ overlay: 'prompt' }),
      },
      LocalNotifications: { checkPermissions: async () => ({ display: 'granted' }) },
    });
    const st = await win.Phone.status();
    assert.equal(st.notifyPolicy, 'granted');
    assert.equal(st.overlay, 'prompt');
  });

  it('allow(notifyPolicy) and allow(overlay) open requestPermissions', async () => {
    let nReq = false;
    let oReq = false;
    const { win } = loadPhone({
      NotifyPolicy: {
        requestPermissions: async () => {
          nReq = true;
          return { notifyPolicy: 'prompt', openedSettings: true };
        },
      },
      Overlay: {
        requestPermissions: async () => {
          oReq = true;
          return { overlay: 'prompt', openedSettings: true };
        },
      },
    });
    assert.equal(await win.Phone.allow('notifyPolicy'), 'prompt');
    assert.equal(await win.Phone.allow('overlay'), 'prompt');
    assert.equal(nReq, true);
    assert.equal(oReq, true);
  });

  it('notifyMute audits count only (no package names or contents)', async () => {
    const { win, writes } = loadPhone({
      NotifyPolicy: {
        checkPermissions: async () => ({ notifyPolicy: 'granted' }),
        requestPermissions: async () => ({ notifyPolicy: 'granted' }),
        setMute: async (opts) => {
          assert.equal(opts.enabled, true);
          assert.deepEqual(opts.packages, ['com.secret.app']);
          return { enabled: true, packageCount: 1, listening: true, cancelled: 0 };
        },
      },
    });
    const r = await win.Phone.notifyMute({ packages: ['com.secret.app'] });
    assert.equal(r.enabled, true);
    const line = writes.find(w => w.action === 'notify-mute');
    assert.ok(line);
    assert.equal(line.kind, 'phone');
    assert.equal(line.note, '1 packages');
    assert.equal(line.note.includes('com.secret'), false);
  });

  it('notifyMute(all) audits "all" and unmute logs without contents', async () => {
    const { win, writes } = loadPhone({
      NotifyPolicy: {
        checkPermissions: async () => ({ notifyPolicy: 'granted' }),
        requestPermissions: async () => ({ notifyPolicy: 'granted' }),
        setMute: async (opts) => ({
          enabled: !!opts.enabled,
          packageCount: 0,
          listening: true,
        }),
      },
    });
    await win.Phone.notifyMute();
    await win.Phone.notifyUnmute();
    const mute = writes.find(w => w.action === 'notify-mute');
    const unmute = writes.find(w => w.action === 'notify-unmute');
    assert.equal(mute.note, 'all');
    assert.ok(unmute);
  });

  it('notifyMute throws when access is off', async () => {
    const { win } = loadPhone({
      NotifyPolicy: {
        checkPermissions: async () => ({ notifyPolicy: 'prompt' }),
        requestPermissions: async () => ({ notifyPolicy: 'prompt' }),
        setMute: async () => ({ enabled: true }),
      },
    });
    await assert.rejects(() => win.Phone.notifyMute(), /Notification access/);
  });

  it('overlayShow audits without title/body text', async () => {
    const { win, writes } = loadPhone({
      Overlay: {
        checkPermissions: async () => ({ overlay: 'granted' }),
        requestPermissions: async () => ({ overlay: 'granted' }),
        show: async (opts) => {
          assert.equal(opts.title, 'Secret focus title');
          return { shown: true };
        },
        hide: async () => ({ shown: false }),
      },
    });
    await win.Phone.overlayShow({ title: 'Secret focus title', body: 'private body' });
    await win.Phone.overlayHide();
    const show = writes.find(w => w.action === 'overlay-show');
    const hide = writes.find(w => w.action === 'overlay-hide');
    assert.ok(show);
    assert.equal(show.note, 'shown');
    assert.equal(JSON.stringify(show).includes('Secret'), false);
    assert.equal(JSON.stringify(show).includes('private'), false);
    assert.ok(hide);
  });

  it('ask reports special doors without requestPermissions', async () => {
    let nReq = false;
    let oReq = false;
    const { win } = loadPhone({
      LocalNotifications: { requestPermissions: async () => ({ display: 'granted' }) },
      NotifyPolicy: {
        checkPermissions: async () => ({ notifyPolicy: 'prompt' }),
        requestPermissions: async () => {
          nReq = true;
          return { notifyPolicy: 'granted' };
        },
      },
      Overlay: {
        checkPermissions: async () => ({ overlay: 'prompt' }),
        requestPermissions: async () => {
          oReq = true;
          return { overlay: 'granted' };
        },
      },
      Usage: {
        checkPermissions: async () => ({ usage: 'prompt' }),
      },
    });
    const r = await win.Phone.ask();
    assert.equal(r.notifyPolicy, 'prompt');
    assert.equal(r.overlay, 'prompt');
    assert.equal(nReq, false);
    assert.equal(oReq, false);
  });

  it('launchArm works when Launch plugin is granted', async () => {
    const { win } = loadPhone({
      Launch: {
        checkPermissions: async () => ({ launch: 'granted' }),
        requestPermissions: async () => ({ launch: 'granted' }),
        arm: async ({ packages }) => ({
          ok: true, armed: true, packageCount: packages.length, action: 'home',
        }),
        disarm: async () => ({ ok: true, armed: false, packageCount: 0 }),
      },
    });
    assert.equal(await win.Phone.allow('launch'), 'granted');
    const r = await win.Phone.launchIntercept({ packages: ['com.example.app'] });
    assert.equal(r.armed, true);
    assert.equal(r.packageCount, 1);
  });

  it('degrades in browser when plugins are missing', async () => {
    const win = baseWindow();
    win.Capacitor = { isNativePlatform: () => false, Plugins: {} };
    loadLibs(win, ['www/lib/phone.js']);
    const st = await win.Phone.status();
    assert.equal(st.notifyPolicy, 'unavailable');
    assert.equal(st.overlay, 'unavailable');
    const mute = await win.Phone.notifyMute();
    assert.equal(mute.enabled, false);
    const ov = await win.Phone.overlayShow({ title: 'x' });
    assert.equal(ov.shown, false);
    const disarmed = await win.Phone.launchIntercept();
    assert.equal(disarmed.armed, false);
  });
});
