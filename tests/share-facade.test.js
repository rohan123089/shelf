'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { baseWindow, loadLibs } = require('./helpers/load');

describe('Share facade', () => {
  function sealWithIncoming(consumeImpl) {
    const win = baseWindow();
    win.Incoming = {
      consumeShare: consumeImpl,
      onShare(fn) {
        win._shareFn = fn;
        return () => { win._shareFn = null; };
      },
    };
    win.Net = { call() {}, test() {}, forTool() { return { call() {}, test() {}, services: () => [], has: () => false }; } };
    win.Keys = { forTool() { return { has: async () => false }; } };
    win.Accounts = { forTool() { return { has: async () => false }; } };
    win.Phone = { notify() {}, onAppUrl() { return () => {}; }, camera: { capture() {} }, contacts() {}, messages() {}, ocr: { recognize() {} }, fs: { read() {}, write() {} } };
    win.Outbox = { push() {}, attach() {}, flush() {}, pending() {}, status() {}, watermark() {}, hasKey() {} };
    win.Hub = { refresh() {}, digest() {}, snapshot() {}, acks() {}, status() {}, on() { return () => {}; } };
    win.Store = { ns() { return {}; }, on() {} };
    win.Jobs = { arm() {}, cancel() {}, list() {}, run() {} };
    win.SERVICES = {};
    loadLibs(win, ['www/lib/tool-api.js']);
    return { win, api: win.ToolAPI.seal(win) };
  }

  it('Share.take shapes __incomingShare and clears it', async () => {
    const { win, api } = sealWithIncoming(async () => null);
    win.__incomingShare = {
      kind: 'share',
      text: 'Try this https://youtu.be/abc123 pasta',
      title: 'Dinner',
    };
    const p = await api.Share.take();
    assert.equal(p.url, 'https://youtu.be/abc123');
    assert.match(p.text, /pasta/);
    assert.equal(p.title, 'Dinner');
    assert.equal(win.__incomingShare, null);
    assert.equal(await api.Share.take(), null);
  });

  it('Share.take falls back to Incoming.consumeShare', async () => {
    let n = 0;
    const { api } = sealWithIncoming(async () => {
      n++;
      return { text: 'https://www.instagram.com/p/xyz/', title: 'Reel' };
    });
    const p = await api.Share.consume();
    assert.equal(p.url, 'https://www.instagram.com/p/xyz/');
    assert.equal(p.title, 'Reel');
    assert.equal(n, 1);
  });
});
