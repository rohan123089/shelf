'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { baseWindow, loadLibs } = require('./helpers/load');

function loadInbox({ fcm = false, onRegister } = {}) {
  const win = baseWindow();
  win.Net = {
    async call() { return { ok: true }; },
  };
  win.Phone = {
    notify: async () => {},
  };
  if (fcm) win.SECRETS = { fcm: true };
  const calls = { register: 0 };
  win.Capacitor = {
    isNativePlatform: () => true,
    Plugins: {
      PushNotifications: {
        addListener() { return { remove() {} }; },
        async checkPermissions() { return { receive: 'granted' }; },
        async requestPermissions() { return { receive: 'granted' }; },
        async register() {
          calls.register++;
          if (onRegister) onRegister();
        },
      },
    },
  };
  loadLibs(win, ['www/lib/services.js', 'www/lib/inbox.js']);
  win.__calls = calls;
  return win;
}

describe('Inbox', () => {
  it('fromHtml reads application/shelf-inbox and records channel locally', async () => {
    const win = loadInbox();
    await win.Store.ns('_inbox').set('token', 'fake-token');

    const html = `
      <script type="application/shelf-inbox">
      { "channel": "pi", "notify": true }
      </script>
    `;
    const out = await win.Inbox.fromHtml(html, { from: 'file:demo.html' });
    assert.equal(out.length, 1);
    assert.equal(out[0].channel, 'pi');
    const channels = await win.Inbox.list();
    assert.ok(channels.includes('pi'));
  });

  it('handleIncoming audits and stashes without body in audit', async () => {
    const win = loadInbox();
    const writes = [];
    win.Audit = {
      write(e) { writes.push(e); },
    };
    win.__ShelfAudit = win.Audit;
    const msg = await win.Inbox._handleIncoming({
      title: 'Pi online',
      body: 'secret payload',
      data: { channel: 'pi', kind: 'ping', title: 'Pi online', body: 'secret payload' },
    });
    assert.equal(msg.channel, 'pi');
    assert.equal(msg.body, 'secret payload');
    assert.equal(writes.length, 1);
    assert.equal(writes[0].kind, 'inbox');
    assert.equal(writes[0].dir, 'in');
    assert.equal(writes[0].target, 'pi');
    assert.ok(!JSON.stringify(writes[0]).includes('secret payload'));

    const recent = await win.Inbox.recent('pi');
    assert.equal(recent.length, 1);
    assert.equal(recent[0].body, 'secret payload');
  });

  it('never registers for push when the build has no Firebase config', async () => {
    // register() throws on a native thread when google-services.json is absent,
    // which killed the app on every launch (release 1.0.33).
    const win = loadInbox({ fcm: false });
    const r = await win.Inbox.init();
    assert.equal(win.__calls.register, 0);
    assert.equal(r.ok, false);
    assert.match(r.reason, /Firebase config/i);

    const st = await win.Inbox.status();
    assert.equal(st.configured, false);
    assert.match(st.reason, /Firebase config/i);
  });

  it('subscribe does not register for push without a Firebase config', async () => {
    const win = loadInbox({ fcm: false });
    await assert.rejects(() => win.Inbox.subscribe('pi'));
    assert.equal(win.__calls.register, 0);
  });

  it('registers for push when the build baked a Firebase config', async () => {
    const win = loadInbox({ fcm: true });
    const r = await win.Inbox.init();
    assert.equal(win.__calls.register, 1);
    assert.equal(r.ok, true);

    const st = await win.Inbox.status();
    assert.equal(st.configured, true);
  });

  it('curlExample mentions channel and header', () => {
    const win = loadInbox();
    const curl = win.Inbox.curlExample('pi');
    assert.ok(curl.includes('/ping'));
    assert.ok(curl.includes('X-Shelf-Fn-Key'));
    assert.ok(curl.includes('"channel":"pi"'));
  });
});
