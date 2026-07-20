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
});
