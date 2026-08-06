'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { baseWindow, loadLibs } = require('./helpers/load');

const KEY = Buffer.alloc(32, 7);
const KEY_B64 = KEY.toString('base64');

function openFile(text) {
  const file = JSON.parse(text);
  assert.equal(file.v, 1);
  assert.equal(file.alg, 'A256GCM');
  const nonce = Buffer.from(file.nonce, 'base64');
  const sealed = Buffer.from(file.ciphertext, 'base64');
  const body = sealed.subarray(0, -16);
  const tag = sealed.subarray(-16);
  const decipher = crypto.createDecipheriv('aes-256-gcm', KEY, nonce);
  decipher.setAuthTag(tag);
  return JSON.parse(Buffer.concat([
    decipher.update(body),
    decipher.final(),
  ]).toString('utf8'));
}

function sealFile(value) {
  const nonce = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', KEY, nonce);
  const body = Buffer.concat([
    cipher.update(JSON.stringify(value), 'utf8'),
    cipher.final(),
  ]);
  return JSON.stringify({
    v: 1,
    alg: 'A256GCM',
    nonce: nonce.toString('base64'),
    ciphertext: Buffer.concat([body, cipher.getAuthTag()]).toString('base64'),
  });
}

function syncWindow() {
  const win = baseWindow();
  const files = new Map();
  const vault = new Map([['secure:hub-sync', KEY_B64]]);

  win.crypto = crypto.webcrypto;
  win.TextEncoder = TextEncoder;
  win.TextDecoder = TextDecoder;
  win.ArrayBuffer = ArrayBuffer;
  win.__ShelfKeyVault = {
    async get(key) { return vault.get(key) || null; },
    async set(key, value) { vault.set(key, value); },
    async clear(key) { vault.delete(key); },
  };
  win.Capacitor = {
    Plugins: {
      Filesystem: {
        async writeFile({ path, data }) {
          files.set(path, String(data));
        },
        async readFile({ path }) {
          if (!files.has(path)) throw new Error('missing');
          return { data: files.get(path) };
        },
        async getUri({ path }) {
          return { uri: 'file:///Documents/' + path };
        },
      },
    },
  };
  win.__files = files;
  return win;
}

describe('phone ↔ hub sync v1', () => {
  it('writes unique encrypted up batches and commits watermarks after write', async () => {
    const win = syncWindow();
    loadLibs(win, ['www/lib/outbox.js']);

    const pushed = await win.Outbox.push([{
      id: 'sms:12345',
      type: 'signal.link',
      source: 'sms',
      data: { url: 'https://example.com', context: null },
    }], { watermarks: { sms: '12345' } });
    assert.equal(pushed.added, 1);

    const before = await win.Outbox.status();
    assert.equal(before.watermarks.sms, undefined);
    assert.equal(before.stagedWatermarks.sms, '12345');

    const flushed = await win.Outbox.flush({ reason: 'test', lan: false });
    assert.match(flushed.path, /^shelf-sync\/up\/outbox-\d+-[a-z0-9]+\.json\.enc$/);

    const file = win.__files.get(flushed.path);
    assert.ok(file);
    assert.ok(!file.includes('example.com'));
    const envelope = openFile(file);
    assert.equal(envelope.v, 1);
    assert.equal(envelope.device, 'phone');
    assert.equal(envelope.watermarks.sms, '12345');
    assert.equal(envelope.items[0].id, 'sms:12345');
    assert.match(envelope.items[0].collectedAt, /Z$/);

    const after = await win.Outbox.status();
    assert.equal(after.pending, 0);
    assert.equal(after.watermarks.sms, '12345');
    assert.equal(Object.keys(after.stagedWatermarks).length, 0);

    const duplicate = await win.Outbox.push([{
      id: 'sms:12345',
      type: 'signal.link',
      source: 'sms',
      data: {},
    }]);
    assert.equal(duplicate.added, 0);
  });

  it('encrypts attachments and returns a contract imageRef', async () => {
    const win = syncWindow();
    loadLibs(win, ['www/lib/outbox.js']);

    const result = await win.Outbox.attach(
      'rcpt:5b2c',
      'data:text/plain;base64,' + Buffer.from('receipt').toString('base64'),
      { mime: 'text/plain' }
    );
    assert.equal(result.imageRef, 'attachments/rcpt-5b2c.enc');
    const attachment = openFile(win.__files.get(result.path));
    assert.equal(attachment.device, 'phone');
    assert.equal(attachment.id, 'rcpt:5b2c');
    assert.equal(Buffer.from(attachment.data, 'base64').toString(), 'receipt');
  });

  it('reads and caches encrypted hub digest and snapshot files', async () => {
    const win = syncWindow();
    win.__files.set('shelf-sync/down/digest-latest.json.enc', sealFile({
      v: 1,
      device: 'hub',
      generatedAt: '2026-08-06T06:00:00.000Z',
      acks: [{ id: 'act:1', status: 'done' }],
      digest: { date: '2026-08-06', today: [], reading: [], junk: [] },
    }));
    win.__files.set('shelf-sync/down/snapshot-latest.json.enc', sealFile({
      v: 1,
      device: 'hub',
      generatedAt: '2026-08-06T06:00:00.000Z',
      snapshot: { netWorth: 18450, flags: [] },
    }));

    loadLibs(win, ['www/lib/outbox.js', 'www/lib/hub.js']);
    const refreshed = await win.Hub.refresh();
    assert.equal(refreshed.digest.ok, true);
    assert.equal(refreshed.snapshot.ok, true);
    assert.equal((await win.Hub.digest({ refresh: false })).date, '2026-08-06');
    assert.equal((await win.Hub.snapshot({ refresh: false })).netWorth, 18450);
    assert.equal(
      JSON.stringify(await win.Hub.acks({ refresh: false })),
      JSON.stringify([{ id: 'act:1', status: 'done' }])
    );

    win.__files.delete('shelf-sync/down/digest-latest.json.enc');
    assert.equal((await win.Hub.digest()).date, '2026-08-06');
  });

  it('setKey accepts a shelf-sync-key QR JSON payload', async () => {
    const win = syncWindow();
    loadLibs(win, ['www/lib/outbox.js']);
    const qr = JSON.stringify({
      type: 'shelf-sync-key',
      key: KEY_B64,
      fingerprint: 'unused-for-store',
    });
    // Replace with a different key via QR JSON, then confirm it's stored.
    const other = Buffer.alloc(32, 9).toString('base64');
    await win.Outbox.setKey(JSON.stringify({
      type: 'shelf-sync-key',
      key: other,
      fingerprint: 'abc',
    }));
    assert.equal(await win.Outbox.hasKey(), true);
    assert.equal(await win.__ShelfKeyVault.get('secure:hub-sync'), other);

    await win.Outbox.setKey(qr);
    assert.equal(await win.__ShelfKeyVault.get('secure:hub-sync'), KEY_B64);
  });
});
