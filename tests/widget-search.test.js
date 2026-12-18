'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { baseWindow, loadLibs, installIndexedDB } = require('./helpers/load');

/** Phone with a fake native Homescreen plugin that records every call. */
function loadPhone({ app, plugin } = {}) {
  const win = baseWindow();
  const writes = [];
  const calls = [];
  win.Audit = {
    write(e) { writes.push(e); },
    bytes: (v) => (v == null ? 0 : String(v).length),
    host: () => '',
  };
  win.__ShelfAudit = win.Audit;
  if (app) win.__app = app;
  const Homescreen = plugin === null ? undefined : {
    widgetSet: async (o) => { calls.push(['widgetSet', o]); return { ok: true, placed: 1 }; },
    widgetPin: async (o) => { calls.push(['widgetPin', o]); return { ok: true, supported: true }; },
    widgetSync: async (o) => { calls.push(['widgetSync', o]); return { registered: o.tools.length }; },
    widgetReport: async (o) => { calls.push(['widgetReport', o]); return { matched: 1 }; },
    searchSync: async (o) => { calls.push(['searchSync', o]); return { ok: true, published: o.tools.length, total: o.tools.length, max: 15 }; },
    searchClear: async () => { calls.push(['searchClear']); return { ok: true }; },
    ...(plugin || {}),
  };
  win.Capacitor = { isNativePlatform: () => true, Plugins: { Homescreen } };
  loadLibs(win, ['www/lib/phone.js']);
  return { win, writes, calls };
}

describe('Phone.widgetSet / widgetPin', () => {
  it('a tool writes its own widget; strings are clipped', async () => {
    const { win, calls, writes } = loadPhone({ app: 'file:hours.html' });
    const r = await win.Phone.widgetSet({
      value: 'x'.repeat(40), label: 'y'.repeat(100), hint: 'z'.repeat(200),
    });
    assert.equal(r.ok, true);
    const [, sent] = calls[0];
    assert.equal(sent.tool, 'hours.html');
    assert.equal(sent.value.length, 24);
    assert.equal(sent.label.length, 60);
    assert.equal(sent.hint.length, 120);
    const log = writes.find(w => w.action === 'widget-set');
    assert.ok(log, 'widget-set is audited');
    assert.equal(log.bytes, 24 + 60 + 120);
    // sizes only: nothing from the content itself is in the log entry
    assert.ok(!JSON.stringify(log).includes('xxxx'));
  });

  it('numbers become strings', async () => {
    const { win, calls } = loadPhone({ app: 'file:hours.html' });
    await win.Phone.widgetSet({ value: 12, label: 'hours' });
    assert.equal(calls[0][1].value, '12');
  });

  it('a tool cannot write or pin another tool\'s widget', async () => {
    const { win } = loadPhone({ app: 'file:hours.html' });
    await assert.rejects(() => win.Phone.widgetSet({ tool: 'other.html', value: '1' }), /own widget/);
    await assert.rejects(() => win.Phone.widgetPin({ tool: 'other.html' }), /own widget/);
  });

  it('outside a tool it needs a tool name', async () => {
    const { win } = loadPhone({});
    await assert.rejects(() => win.Phone.widgetSet({ value: '1' }), /inside a loaded tool/);
    await win.Phone.widgetSet({ tool: 'hours.html', value: '1' }); // shell may name one
  });

  it('widgetPin asks the plugin for this tool', async () => {
    const { win, calls, writes } = loadPhone({ app: 'file:hours.html' });
    const r = await win.Phone.widgetPin();
    assert.equal(r.supported, true);
    assert.deepEqual(JSON.parse(JSON.stringify(calls[0])), ['widgetPin', { tool: 'hours.html' }]);
    assert.ok(writes.some(w => w.action === 'widget-pin'));
  });

  it('an older native build says to update instead of failing silently', async () => {
    const { win } = loadPhone({ app: 'file:hours.html', plugin: { widgetSet: undefined } });
    await assert.rejects(() => win.Phone.widgetSet({ value: '1' }), /Update Shelf/);
  });

  it('shell-only calls are not on Phone', () => {
    const { win } = loadPhone({});
    for (const n of ['widgetSync', 'searchSync', 'searchClear', 'widgetReport']) {
      assert.equal(win.Phone[n], undefined, 'Phone.' + n);
    }
    assert.equal(typeof win.__ShelfLauncher.widgetSync, 'function');
  });

  it('search publish logs a count, never names', async () => {
    const { win, writes } = loadPhone({});
    await win.__ShelfLauncher.searchSync([
      { id: 'a', label: 'secret-tool', path: 'apps/run.html?id=a' },
    ]);
    const log = writes.find(w => w.action === 'search-publish');
    assert.equal(log.note, '1 of 1');
    assert.ok(!JSON.stringify(log).includes('secret-tool'));
  });
});

describe('db.report mirrors to the widget', () => {
  it('reports go to the launcher hook with the namespace', async () => {
    const win = baseWindow();
    installIndexedDB(win);
    const seen = [];
    win.__ShelfLauncher = { report: async (ns, s) => { seen.push([ns, s]); } };
    loadLibs(win, ['www/lib/store.js']);
    await win.Store.ns('hours').report({ value: 12, label: 'hours logged', hint: 'x' });
    assert.deepEqual(JSON.parse(JSON.stringify(seen)), [['hours', { value: 12, label: 'hours logged', hint: 'x' }]]);
  });

  it('a throwing hook never breaks report()', async () => {
    const win = baseWindow();
    installIndexedDB(win);
    win.__ShelfLauncher = { report: () => { throw new Error('boom'); } };
    loadLibs(win, ['www/lib/store.js']);
    await win.Store.ns('hours').report({ value: 1, label: 'x' });
    const s = await win.Store.summaries();
    assert.equal(s.hours.value, 1);
  });

  it('native report matches nothing quietly when the plugin is old', async () => {
    const { win } = loadPhone({ plugin: { widgetReport: undefined } });
    assert.equal(await win.__ShelfLauncher.report('hours', { value: 1 }), null);
  });
});

describe('Incoming — widget declaration and launcher sync', () => {
  function loadIncoming() {
    const w = baseWindow();
    const calls = [];
    w.__ShelfLauncher = {
      widgetSync: async (t) => { calls.push(['widgetSync', t]); return { registered: t.length }; },
      searchSync: async (t) => { calls.push(['searchSync', t]); return { ok: true, published: t.length }; },
      searchClear: async () => { calls.push(['searchClear']); return { ok: true }; },
    };
    loadLibs(w, ['www/lib/incoming.js']);
    return { w, calls };
  }

  it('parseShelfWidget: {} is enough; ns must be a plain tool namespace', () => {
    const { w } = loadIncoming();
    const p = w.Incoming.parseShelfWidget;
    assert.deepEqual({ ...p('<script type="application/shelf-widget">{}</script>') }, { label: '', ns: '' });
    assert.deepEqual(
      { ...p('<script type="application/shelf-widget">{"label":"Hours","ns":"Hours"}</script>') },
      { label: 'Hours', ns: 'hours' }
    );
    assert.equal(p('<script type="application/shelf-widget">{"ns":"_apps"}</script>').ns, '');
    assert.equal(p('<script type="application/shelf-widget">{"ns":"a:b"}</script>').ns, '');
    assert.equal(p('<html>no widget</html>'), null);
    assert.equal(p('<script type="application/shelf-widget">not json</script>'), null);
  });

  it('saving a tool with a widget registers it and publishes search', async () => {
    const { w, calls } = loadIncoming();
    const r = await w.Incoming.importHtml('hours.html',
      '<script type="application/shelf-widget">{"label":"Hours","ns":"hours"}</script><p>hi</p>');
    assert.equal(r.widget, true);
    const widgets = calls.filter(c => c[0] === 'widgetSync').pop()[1];
    assert.equal(widgets.length, 1);
    assert.equal(widgets[0].tool, 'hours.html');
    assert.equal(widgets[0].ns, 'hours');
    assert.equal(widgets[0].label, 'Hours');
    assert.equal(widgets[0].path, 'apps/run.html?id=' + encodeURIComponent(r.id));
    const search = calls.filter(c => c[0] === 'searchSync').pop()[1];
    assert.equal(search[0].label, 'hours');
    assert.equal(search[0].id, r.id);
  });

  it('a tool without a declaration is searchable but has no widget', async () => {
    const { w, calls } = loadIncoming();
    const r = await w.Incoming.importHtml('plain.html', '<p>hi</p>');
    assert.equal(r.widget, false);
    assert.equal(calls.filter(c => c[0] === 'widgetSync').pop()[1].length, 0);
    assert.equal(calls.filter(c => c[0] === 'searchSync').pop()[1].length, 1);
  });

  it('recently opened tools come first in search', async () => {
    const { w, calls } = loadIncoming();
    const a = await w.Incoming.importHtml('a.html', '<p>a</p>');
    const b = await w.Incoming.importHtml('b.html', '<p>b</p>');
    const c = await w.Incoming.importHtml('c.html', '<p>c</p>');
    await w.Incoming.markOpened(a.id);
    await new Promise(r => setTimeout(r, 20));
    const last = calls.filter(x => x[0] === 'searchSync').pop()[1];
    assert.equal(last[0].id, a.id);
    assert.equal(last.length, 3);
    assert.ok([b.id, c.id].includes(last[1].id));
  });

  it('turning search off clears the shortcuts and stays off', async () => {
    const { w, calls } = loadIncoming();
    await w.Incoming.importHtml('a.html', '<p>a</p>');
    assert.equal(await w.Incoming.searchEnabled(), true);
    await w.Incoming.setSearchEnabled(false);
    assert.equal(await w.Incoming.searchEnabled(), false);
    assert.equal(calls[calls.length - 1][0], 'searchClear');
    await w.Incoming.importHtml('b.html', '<p>b</p>');
    assert.equal(calls[calls.length - 1][0], 'searchClear');
    await w.Incoming.setSearchEnabled(true);
    assert.equal(calls[calls.length - 1][0], 'searchSync');
  });

  it('live sites are searchable, never widgets', async () => {
    const { w, calls } = loadIncoming();
    await w.Store.ns('_apps').set('files', [
      { id: 'h1', type: 'hosted', name: 'Site', url: 'https://x.example', html: '', added: 1 },
    ]);
    await w.Incoming.syncLauncher();
    assert.equal(calls.filter(c => c[0] === 'widgetSync').pop()[1].length, 0);
    const s = calls.filter(c => c[0] === 'searchSync').pop()[1];
    assert.equal(s[0].path, 'apps/run-hosted.html?id=h1');
  });

  it('syncLauncher is a no-op in a plain browser', async () => {
    const w = baseWindow();
    loadLibs(w, ['www/lib/incoming.js']);
    assert.equal(await w.Incoming.syncLauncher(), null);
    const r = await w.Incoming.importHtml('a.html', '<p>a</p>'); // must not throw
    assert.ok(r.id);
  });
});

describe('Shelf.widget facade', () => {
  it('forwards set and pin to Phone', async () => {
    const win = baseWindow();
    const seen = [];
    win.Net = { call: async () => null };
    win.Phone = {
      widgetSet: async (o) => { seen.push(['set', o]); return { ok: true }; },
      widgetPin: async () => { seen.push(['pin']); return { ok: true }; },
    };
    loadLibs(win, ['www/lib/tool-api.js']);
    const sealed = win.ToolAPI.seal(win);
    await sealed.Shelf.widget.set({ value: '1' });
    await sealed.Shelf.widget.pin();
    assert.deepEqual(JSON.parse(JSON.stringify(seen)), [['set', { value: '1' }], ['pin']]);
  });
});
