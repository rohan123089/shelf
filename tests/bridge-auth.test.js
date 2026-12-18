'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { baseWindow, loadLibs } = require('./helpers/load');

const ACC = { site: 'https://a.example', grants: ['accounts'] };

describe('live-site bridge accounts', () => {
  function loadBridge() {
    const win = baseWindow();
    win.Audit = { write() {}, around: async (_e, fn) => fn(), bytes: () => 0, host: () => 'x' };
    const vault = new Map();
    win.Keys = {
      async get(k) { return vault.has(k) ? vault.get(k) : null; },
      async set(k, v) { vault.set(k, v); },
      async clear(k) { vault.delete(k); },
      async has(k) { return vault.has(k); },
    };
    win.__ShelfKeyVault = win.Keys;
    win.SECRETS = { googleAndroidClientId: 'test-client.apps.googleusercontent.com' };
    loadLibs(win, [
      'www/lib/secrets.js',
      'www/lib/services.js',
      'www/lib/accounts.js',
      'www/lib/bridge.js',
    ]);
    return win;
  }

  it('allows authCredential and refuses accessToken over the bridge', async () => {
    const win = loadBridge();
    assert.equal(typeof win.ShelfBridge.runOp, 'function');

    await assert.rejects(
      () => win.ShelfBridge.runOp('Accounts.accessToken', ['google'], ACC),
      /Bridge refused/
    );

    // Pretend Connect already signed in.
    await win.Keys.set('account:google', JSON.stringify({
      access_token: 'ya29.test-access',
      id_token: 'eyJ.test-id',
      expires_at: Date.now() + 3600_000,
      email: 'a@b.com',
      connected_at: Date.now(),
    }));

    const cred = await win.ShelfBridge.runOp('Accounts.authCredential', ['google'], ACC);
    assert.equal(cred.provider, 'google');
    assert.equal(cred.accessToken, 'ya29.test-access');
    assert.equal(cred.idToken, 'eyJ.test-id');
  });

  it('guest shelf-bridge.js exposes authCredential', () => {
    const win = baseWindow();
    win.parent = {}; // embedded() true when parent !== root — set carefully
    // shelf-bridge treats embedded as parent && parent !== root
    const fakeRoot = { parent: win, addEventListener() {}, Shelf: null };
    fakeRoot.parent = win;
    // Load into an object that looks embedded
    const guest = { parent: { postMessage() {} }, addEventListener() {} };
    loadLibs(guest, ['www/vendor/shelf-bridge.js']);
    assert.equal(typeof guest.Shelf.authCredential, 'function');
    assert.equal(typeof guest.Shelf.accountsConnect, 'function');
    assert.equal(typeof guest.Shelf.secureGet, 'undefined');
    assert.equal(typeof guest.Shelf.secureSet, 'undefined');
    assert.equal(typeof guest.Shelf.secure.get, 'function');
    assert.equal(typeof guest.Shelf.secure.set, 'function');
    assert.equal(typeof guest.Shelf.outboxPush, 'function');
    assert.equal(typeof guest.Shelf.outbox.push, 'function');
    assert.equal(typeof guest.Shelf.sync.flush, 'function');
    assert.equal(typeof guest.Shelf.data.get, 'function');
    assert.equal(typeof guest.Shelf.contacts, 'function');
    assert.equal(typeof guest.Shelf.contacts.list, 'function');
    assert.equal(typeof guest.Shelf.hubDigest, 'function');
  });

  it('allows Accounts.ensure over the bridge', async () => {
    const win = loadBridge();
    win.Accounts.ensure = async (provider) => ({
      email: 'tool@example.com',
      name: 'Tool User',
      connectedAt: Date.now(),
      provider,
    });
    const profile = await win.ShelfBridge.runOp('Accounts.ensure', ['google'], ACC);
    assert.equal(profile.email, 'tool@example.com');
  });

  it('refuses direct secure-storage access over the bridge', async () => {
    const win = loadBridge();
    await assert.rejects(
      () => win.ShelfBridge.runOp('Phone.secure.get', ['hub-sync'], ACC),
      /refused unknown op/
    );
  });
});

describe('live-site bridge phone', () => {
  function loadBridgeWithPhone() {
    const win = baseWindow();
    win.Audit = { write() {} };
    win.Phone = {
      openAlarms: async () => ({ ok: true }),
    };
    loadLibs(win, ['www/lib/bridge.js']);
    return win;
  }

  it('forwards Phone.openAlarms over the bridge', async () => {
    const win = loadBridgeWithPhone();
    const r = await win.ShelfBridge.runOp('Phone.openAlarms', [], { site: 'https://a.example', grants: ['phone'] });
    assert.deepEqual(r, { ok: true });
  });

  it('guest shelf-bridge.js exposes openAlarms', () => {
    const guest = { parent: { postMessage() {} }, addEventListener() {} };
    loadLibs(guest, ['www/vendor/shelf-bridge.js']);
    assert.equal(typeof guest.Shelf.openAlarms, 'function');
  });
});
