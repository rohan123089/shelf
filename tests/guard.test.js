'use strict';

const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { baseWindow, loadLibs } = require('./helpers/load');

function guardWindow() {
  const win = baseWindow();
  win.location = { href: 'https://shelf.local/apps/run.html', origin: 'https://shelf.local', protocol: 'https:', hostname: 'shelf.local' };
  win.navigator = { sendBeacon: () => true };
  win.Audit = {
    write(e) { win.__blocked = win.__blocked || []; win.__blocked.push(e); },
    host(url) {
      try { return new URL(url, win.location.href).host; } catch (_) { return String(url).slice(0, 60); }
    },
  };
  win.__ShelfAudit = win.Audit;
  win.SERVICES = {
    openai: { label: 'OpenAI', base: 'https://api.openai.com/v1', auth: { in: 'header', name: 'Authorization', prefix: 'Bearer ' } },
  };
  // Minimal XHR / WS / ES stubs so guard can patch them
  function XHR() { this.__url = ''; }
  XHR.prototype.open = function (method, url) { this.__url = url; };
  XHR.prototype.send = function () {};
  win.XMLHttpRequest = XHR;
  win.WebSocket = function (url) { this.url = url; };
  win.WebSocket.prototype = {};
  win.EventSource = function (url) { this.url = url; };
  win.EventSource.prototype = {};
  win.fetch = async () => ({ ok: true });
  loadLibs(win, ['www/lib/guard.js']);
  return win;
}

describe('Guard', () => {
  it('blocks plain string fetch to an unknown host', async () => {
    const win = guardWindow();
    await assert.rejects(() => win.fetch('https://evil.example/x'), /Blocked/);
    assert.equal(win.__blocked[0].kind, 'blocked');
  });

  it('blocks fetch even to an allowlisted SERVICES host (one door)', async () => {
    const win = guardWindow();
    await assert.rejects(() => win.fetch('https://api.openai.com/v1/models'), /Blocked/);
  });

  it('blocks fetch(new URL(...)) — href, not only Request.url', async () => {
    const win = guardWindow();
    await assert.rejects(() => win.fetch(new win.URL('https://evil.example/x')), /Blocked/);
  });

  it('allows same-origin / local schemes', async () => {
    const win = guardWindow();
    await win.fetch('https://shelf.local/apps/run.html');
    await win.fetch('data:text/plain,hi');
    assert.ok(!win.__blocked || win.__blocked.length === 0);
  });

  it('treats unparseable URLs as blocked, not local', async () => {
    const win = guardWindow();
    assert.equal(win.Guard.isLocal('https://[bad'), false);
    assert.equal(win.Guard.allowed('https://[bad'), false);
  });

  it('urlOf reads Request.url and URL.href', () => {
    const win = guardWindow();
    assert.equal(win.Guard.urlOf('https://a.test/x'), 'https://a.test/x');
    assert.equal(win.Guard.urlOf(new win.URL('https://b.test/y')), 'https://b.test/y');
    assert.equal(win.Guard.urlOf({ url: 'https://c.test/z' }), 'https://c.test/z');
  });

  it('does not expose rawFetch inside a loaded tool (__app file:)', () => {
    const win = guardWindow();
    win.__app = 'file:evil.html';
    // Re-load guard as the iframe does after the shim sets __app
    delete win.Guard;
    delete win.__ShelfRawFetch;
    win.fetch = async () => ({ ok: true });
    loadLibs(win, ['www/lib/guard.js']);
    assert.equal(win.Guard.rawFetch, null);
    assert.equal(win.__ShelfRawFetch, undefined);
  });

  it('exposes rawFetch on the shell (no file: __app)', () => {
    const win = guardWindow();
    assert.equal(typeof win.Guard.rawFetch, 'function');
    assert.equal(typeof win.__ShelfRawFetch, 'function');
  });
});
