'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { baseWindow, loadLibs } = require('./helpers/load');

function loadInbox() {
  const win = baseWindow();
  win.Net = {
    async call() { return { ok: true }; },
  };
  win.Phone = {
    notify: async () => {},
  };
  loadLibs(win, ['www/lib/services.js', 'www/lib/inbox.js']);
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

  it('curlExample mentions channel and header', () => {
    const win = loadInbox();
    const curl = win.Inbox.curlExample('pi');
    assert.ok(curl.includes('/ping'));
    assert.ok(curl.includes('X-Shelf-Fn-Key'));
    assert.ok(curl.includes('"channel":"pi"'));
  });
});
