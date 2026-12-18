'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { baseWindow, loadLibs } = require('./helpers/load');

function loadPhone(overlay) {
  const win = baseWindow();
  const writes = [];
  win.Audit = { write(e) { writes.push(e); }, bytes: v => (v == null ? 0 : String(v).length), host: () => '' };
  win.__ShelfAudit = win.Audit;
  const listeners = {};
  const O = Object.assign({
    checkPermissions: async () => ({ overlay: 'granted' }),
    requestPermissions: async () => ({ overlay: 'granted' }),
    addListener: (name, fn) => { listeners[name] = fn; return { remove() {} }; },
  }, overlay || {});
  win.Capacitor = { isNativePlatform: () => true, Plugins: { Overlay: O } };
  loadLibs(win, ['www/lib/phone.js']);
  return { win, writes, listeners };
}

describe('Phone.overlayPanel (HTML over other apps)', () => {
  it('is exported with post / close / onOverlayMessage', () => {
    const { win } = loadPhone();
    for (const k of ['overlayPanel', 'overlayPanelPost', 'overlayPanelClose', 'onOverlayMessage']) {
      assert.equal(typeof win.Phone[k], 'function', k);
    }
  });

  it('passes html + geometry to the plugin and audits size, never the html', async () => {
    let got;
    const { win, writes } = loadPhone({ panel: async o => { got = o; return { shown: true, id: o.id }; } });
    const html = '<h1>super-secret-panel</h1>';
    const r = await win.Phone.overlayPanel({
      id: 'hud', html, width: 280, height: 120, x: 8, y: 40, gravity: 'top-right', touchable: true,
    });
    assert.equal(r.shown, true);
    assert.equal(got.id, 'hud');
    assert.equal(got.html, html);
    assert.equal(got.width, 280);
    assert.equal(got.gravity, 'top-right');
    const line = writes.find(w => w.action === 'overlay-panel');
    assert.ok(line);
    assert.equal(line.out, html.length);
    assert.equal(JSON.stringify(line).includes('super-secret'), false);
  });

  it('defaults id to "main", touchable true, focusable false', async () => {
    let got;
    const { win } = loadPhone({ panel: async o => { got = o; return { shown: true }; } });
    await win.Phone.overlayPanel({ html: '<p>x</p>' });
    assert.equal(got.id, 'main');
    assert.equal(got.touchable, true);
    assert.equal(got.focusable, false);
    assert.equal(got.width, 'match');
  });

  it('rejects bad input before touching the plugin', async () => {
    let calls = 0;
    const { win } = loadPhone({ panel: async () => { calls++; return {}; } });
    await assert.rejects(() => win.Phone.overlayPanel({}), /html/i);
    await assert.rejects(() => win.Phone.overlayPanel({ html: '' }), /html/i);
    await assert.rejects(() => win.Phone.overlayPanel({ html: 'x'.repeat(256 * 1024 + 1) }), /too large/i);
    await assert.rejects(() => win.Phone.overlayPanel({ html: 'x', id: 'a b!' }), /id/i);
    await assert.rejects(() => win.Phone.overlayPanel({ html: 'x', width: -5 }), /width/i);
    await assert.rejects(() => win.Phone.overlayPanel({ html: 'x', gravity: 'sideways' }), /gravity/i);
    assert.equal(calls, 0);
  });

  it('fails closed when Display over other apps is off', async () => {
    let calls = 0;
    const { win } = loadPhone({
      checkPermissions: async () => ({ overlay: 'prompt' }),
      requestPermissions: async () => ({ overlay: 'prompt' }),
      panel: async () => { calls++; return {}; },
    });
    await assert.rejects(() => win.Phone.overlayPanel({ html: '<p>x</p>' }), /overlay/i);
    assert.equal(calls, 0);
  });

  it('overlayPanelPost serialises the message and audits size only', async () => {
    let got;
    const { win, writes } = loadPhone({ panelPost: async o => { got = o; return { delivered: true }; } });
    await win.Phone.overlayPanelPost('hud', { secret: 'tomato' });
    assert.equal(got.id, 'hud');
    assert.equal(got.json, '{"secret":"tomato"}');
    const line = writes.find(w => w.action === 'overlay-panel-post');
    assert.ok(line);
    assert.equal(JSON.stringify(line).includes('tomato'), false);
    await assert.rejects(() => win.Phone.overlayPanelPost('hud', 'x'.repeat(70000)), /too large/i);
  });

  it('overlayPanelClose passes id (or closes all)', async () => {
    const seen = [];
    const { win } = loadPhone({ panelClose: async o => { seen.push(o); return { closed: true }; } });
    await win.Phone.overlayPanelClose('hud');
    await win.Phone.overlayPanelClose();
    assert.equal(seen[0].id, 'hud');
    assert.equal(seen[1].id, undefined);
  });

  it('onOverlayMessage delivers parsed messages and audits count only', async () => {
    const { win, writes, listeners } = loadPhone({ panel: async () => ({ shown: true }) });
    const got = [];
    const off = win.Phone.onOverlayMessage(m => got.push(m));
    assert.equal(typeof listeners.overlayMessage, 'function');
    listeners.overlayMessage({ id: 'hud', json: '{"tap":"snooze"}' });
    listeners.overlayMessage({ id: 'hud', json: 'not json' });
    assert.equal(JSON.stringify(got[0]), '{"id":"hud","message":{"tap":"snooze"}}');
    assert.equal(JSON.stringify(got[1]), '{"id":"hud","message":"not json"}');
    off();
    listeners.overlayMessage({ id: 'hud', json: '1' });
    assert.equal(got.length, 2);
    assert.equal(JSON.stringify(writes).includes('snooze'), false);
  });
});
