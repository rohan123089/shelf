'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { baseWindow, loadLibs } = require('./helpers/load');

describe('shelf-tile', () => {
  const win = () => { const w = baseWindow(); loadLibs(w, ['www/lib/incoming.js']); return w; };
  const block = o => `<script type="application/shelf-tile">${JSON.stringify(o)}</script>`;

  it('reads icon, colour, title and note', () => {
    const t = win().Incoming.parseShelfTile(block({ icon: '⏱', color: '#c45c26', title: 'Focus', note: 'Pomodoro' }));
    assert.deepEqual({ ...t }, { icon: '⏱', color: '#C45C26', title: 'Focus', note: 'Pomodoro' });
  });

  it('expands 3-digit colours and rejects non-hex colours', () => {
    const w = win();
    assert.equal(w.Incoming.parseShelfTile(block({ color: '#f80' })).color, '#FF8800');
    assert.equal(w.Incoming.parseShelfTile(block({ color: 'red; background:url(x)', icon: 'A' })).color, undefined);
  });

  it('strips markup and clips length', () => {
    const t = win().Incoming.parseShelfTile(block({ icon: '<b>hello', title: 'x'.repeat(80), note: '<img src=x>' }));
    assert.equal(t.icon.includes('<'), false);
    assert.equal(Array.from(t.icon).length <= 3, true);
    assert.equal(t.title.length, 28);
    assert.equal(t.note.includes('<'), false);
  });

  it('returns null with no block or an empty one', () => {
    const w = win();
    assert.equal(w.Incoming.parseShelfTile('<html></html>'), null);
    assert.equal(w.Incoming.parseShelfTile(block({})), null);
  });

  it('is saved with the file and dropped when the block is removed', async () => {
    const w = win();
    const db = w.Store.ns('_apps');
    await w.Incoming.importHtml('t.html', '<p>x</p>' + block({ icon: 'Z', color: '#123456' }));
    assert.equal((await db.get('files', []))[0].tile.icon, 'Z');
    await w.Incoming.importHtml('t.html', '<p>x</p>');
    assert.equal((await db.get('files', []))[0].tile, undefined);
  });

  it('live site: bridge sets only its own tile and refuses without an app id', async () => {
    const w = baseWindow();
    w.Audit = { write() {}, around: async (_e, fn) => fn(), bytes: () => 0, host: () => 'x' };
    loadLibs(w, ['www/lib/incoming.js', 'www/lib/bridge.js']);
    const db = w.Store.ns('_apps');
    await db.set('files', [
      { id: 'a', name: 'Site A', type: 'hosted', url: 'https://a.web.app/', added: 1 },
      { id: 'b', name: 'Site B', type: 'hosted', url: 'https://b.web.app/', added: 1 },
    ]);
    const out = await w.ShelfBridge.runOp('Shelf.tile', [{ icon: '🌱', color: '#5a6b4e', note: '<x>hi' }], { appId: 'a' });
    assert.equal(out.color, '#5A6B4E');
    const files = await db.get('files', []);
    assert.equal(files.find(f => f.id === 'a').tile.icon, '🌱');
    assert.equal(files.find(f => f.id === 'b').tile, undefined);
    await assert.rejects(() => w.ShelfBridge.runOp('Shelf.tile', [{ icon: 'x' }], {}), /My files/);
    await w.ShelfBridge.runOp('Shelf.tile', [{}], { appId: 'a' });
    assert.equal((await db.get('files', [])).find(f => f.id === 'a').tile, undefined);
  });

  it('guest script: Shelf.tile sends the op, and a page block is applied on open', async () => {
    const sent = [];
    const guest = {
      parent: { postMessage(m) { sent.push(m); } },
      addEventListener() {},
      setTimeout: () => 0,
      clearTimeout() {},
      document: {
        readyState: 'complete',
        querySelector: () => ({ textContent: '{"icon":"A","color":"#123456"}' }),
      },
    };
    loadLibs(guest, ['www/vendor/shelf-bridge.js']);
    assert.equal(typeof guest.Shelf.tile, 'function');
    assert.equal(sent.length, 1);
    assert.equal(sent[0].op, 'Shelf.tile');
    assert.equal(sent[0].args[0].icon, 'A');
    guest.Shelf.tile({ icon: 'B' });
    assert.equal(sent[1].args[0].icon, 'B');
  });
});
