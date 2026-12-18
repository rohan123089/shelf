'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { baseWindow, loadLibs } = require('./helpers/load');

function loadPhone() {
  const win = baseWindow();
  win.Audit = { write() {}, bytes: v => (v == null ? 0 : String(v).length), host: () => '' };
  win.__ShelfAudit = win.Audit;
  const calls = [];
  const F = {
    readFile: async o => { calls.push(['read', o]); return { data: 'x' }; },
    writeFile: async o => { calls.push(['write', o]); return {}; },
    getUri: async o => { calls.push(['uri', o]); return { uri: 'file:///x' }; },
  };
  win.Capacitor = { isNativePlatform: () => true, Plugins: { Filesystem: F } };
  loadLibs(win, ['www/lib/phone.js']);
  return { win, calls };
}

describe('Phone.fs path safety', () => {
  const BAD = ['../x', 'a/../../x', '/etc/passwd', 'a\\b', 'a/./b', '', 'a\u0000b', '..', 'x/..'];

  it('rejects traversal, absolute and odd paths for read, write, uri', async () => {
    const { win, calls } = loadPhone();
    for (const p of BAD) {
      await assert.rejects(() => win.Phone.fs.read(p), undefined, 'read ' + JSON.stringify(p));
      await assert.rejects(() => win.Phone.fs.write(p, 'x'), undefined, 'write ' + JSON.stringify(p));
      await assert.rejects(() => win.Phone.fs.uri(p), undefined, 'uri ' + JSON.stringify(p));
    }
    assert.equal(calls.length, 0);
  });

  it('only app-scoped directories are allowed', async () => {
    const { win, calls } = loadPhone();
    for (const d of ['EXTERNAL_STORAGE', 'LIBRARY', 'ROOT', 'nonsense']) {
      await assert.rejects(() => win.Phone.fs.read('a.txt', { directory: d }), /directory/i);
    }
    for (const d of ['DATA', 'CACHE', 'DOCUMENTS', 'EXTERNAL']) {
      await win.Phone.fs.read('a.txt', { directory: d });
    }
    assert.equal(calls.length, 4);
  });

  it('saveFile refuses a name that climbs out of Documents', async () => {
    const { win, calls } = loadPhone();
    await assert.rejects(() => win.Phone.saveFile('../Download/x.csv', 'a'), /name|path/i);
    await win.Phone.saveFile('hours.csv', 'a');
    assert.equal(calls.filter(c => c[0] === 'write').length, 1);
  });
});
