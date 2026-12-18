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
});
