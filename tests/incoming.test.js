'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { baseWindow, loadLibs } = require('./helpers/load');

describe('Incoming', () => {
  function win() {
    const w = baseWindow();
    loadLibs(w, ['www/lib/incoming.js']);
    return w;
  }

  it('parseShelfShare reads application/shelf-share blocks', () => {
    const w = win();
    const html = `<html><script type="application/shelf-share">
    { "accept": ["text/plain"], "auto": true }
    </script></html>`;
    const blocks = w.Incoming.parseShelfShare(html);
    assert.equal(blocks.length, 1);
    assert.equal(blocks[0].auto, true);
  });

  it('accepts matches mime patterns', () => {
    const w = win();
    assert.equal(w.Incoming.accepts({ accept: ['text/*'] }, { mime: 'text/plain' }), true);
    assert.equal(w.Incoming.accepts({ accept: ['text/plain'] }, { mime: 'text/html' }), false);
    assert.equal(w.Incoming.accepts({}, { kind: 'share', mime: 'text/plain' }), true);
  });

  it('route imports html and returns run path', async () => {
    const w = win();
    const path = await w.Incoming.route({
      kind: 'html',
      name: 'demo.html',
      text: '<!DOCTYPE html><html><body>hi</body></html>',
    });
    assert.match(path, /^apps\/run\.html\?id=/);
    const files = await w.Store.ns('_apps').get('files', []);
    assert.equal(files.length, 1);
    assert.equal(files[0].name, 'demo.html');
  });

  it('route sends share to single auto handler', async () => {
    const w = win();
    await w.Store.ns('_apps').set('files', [{
      id: 'abc',
      name: 'clip.html',
      html: `<script type="application/shelf-share">{ "accept": ["text/plain"], "auto": true }</script>`,
      added: 1,
    }]);
    const path = await w.Incoming.route({ kind: 'share', mime: 'text/plain', text: 'hello' });
    assert.equal(path, 'apps/run.html?id=abc&share=1');
    const pending = await w.Store.ns('_shell').get('pendingShare', null);
    assert.equal(pending.text, 'hello');
  });

  it('route opens picker when multiple handlers match', async () => {
    const w = win();
    await w.Store.ns('_apps').set('files', [
      { id: 'a', name: 'one.html', html: '<script type="application/shelf-share">{}</script>', added: 1 },
      { id: 'b', name: 'two.html', html: '<script type="application/shelf-share">{}</script>', added: 2 },
    ]);
    const path = await w.Incoming.route({ kind: 'share', mime: 'text/plain', text: 'pick me' });
    assert.equal(path, 'apps/incoming.html');
    const pending = await w.Store.ns('_shell').get('pendingIncoming', null);
    assert.equal(pending.text, 'pick me');
  });

  it('parseHttpUrl accepts https only', () => {
    const w = win();
    const src = w.Incoming.parseHttpUrl('https://example.com/tools/foo.html');
    assert.equal(src.kind, 'http');
    assert.equal(src.host, 'example.com');
    assert.throws(() => w.Incoming.parseHttpUrl('http://example.com/x.html'));
  });

  it('addHostedSite stores a live site entry', async () => {
    const w = win();
    const r = await w.Incoming.addHostedSite('https://ask-a-question-56c20.web.app/', {
      name: 'Monthly Question',
    });
    assert.equal(r.name, 'Monthly Question');
    assert.equal(r.origin, 'https://ask-a-question-56c20.web.app');
    const files = await w.Store.ns('_apps').get('files', []);
    assert.equal(files[0].type, 'hosted');
    assert.equal(files[0].url, 'https://ask-a-question-56c20.web.app/');
  });

  it('re-adding a live site resets its bridge grants', async () => {
    const w = win();
    const r = await w.Incoming.addHostedSite('https://x.example/', { name: 'X' });
    const files = await w.Store.ns('_apps').get('files', []);
    files[0].grants = ['net', 'phone'];
    await w.Store.ns('_apps').set('files', files);
    await w.Incoming.addHostedSite('https://x.example/', { name: 'X', id: r.id });
    const after = await w.Store.ns('_apps').get('files', []);
    assert.equal(JSON.stringify(after[0].grants), '[]');
  });

  it('parseShelfNeed reads connection declarations', () => {
    const w = win();
    const html = `<html><script type="application/shelf-need">
    { "id": "canvas", "label": "Canvas", "base": "https://school.example/api/v1",
      "auth": { "in": "header", "name": "Authorization", "prefix": "Bearer " } }
    </script></html>`;
    const needs = w.Incoming.parseShelfNeed(html);
    assert.equal(needs.length, 1);
    assert.equal(needs[0].id, 'canvas');
    assert.equal(needs[0].base, 'https://school.example/api/v1');
    assert.equal(needs[0].auth.in, 'header');
  });

  it('importHtml applies shelf-need via Connections.add', async () => {
    const { loadNetHarness } = require('./helpers/net');
    const { win, waitConnections } = loadNetHarness();
    await waitConnections();
    win.Incoming = undefined;
    // Load incoming into the harness window
    const { loadLibs } = require('./helpers/load');
    loadLibs(win, ['www/lib/incoming.js']);

    const html = `<!DOCTYPE html><script type="application/shelf-need">
    { "id": "demoapi", "label": "Demo", "base": "https://demo.example/api",
      "auth": { "in": "none" } }
    </script><body>hi</body>`;

    const r = await win.Incoming.importHtml('demo.html', html);
    assert.ok(r.needsAdded && r.needsAdded.includes('demoapi'));
    assert.ok(win.SERVICES.demoapi);
    assert.equal(win.SERVICES.demoapi.base, 'https://demo.example/api');

    // Second save skips (already present)
    const r2 = await win.Incoming.importHtml('demo.html', html);
    assert.equal(r2.needsAdded.length, 0);
    assert.ok(r2.needsSkipped.includes('demoapi'));
  });
});
