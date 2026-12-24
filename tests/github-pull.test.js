'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { baseWindow, loadLibs } = require('./helpers/load');

function httpErr(status, message) {
  const e = new Error(message || 'Request failed (' + status + ').');
  e.status = status;
  return e;
}
const b64 = s => Buffer.from(s, 'utf8').toString('base64');

function load(handler) {
  const w = baseWindow();
  const calls = [];
  w.atob = s => Buffer.from(s, 'base64').toString('binary');
  w.TextDecoder = TextDecoder;
  w.Uint8Array = Uint8Array;
  w.Net = { call: async (svc, p, opts) => { calls.push({ svc, p, ref: opts && opts.params && opts.params.ref }); return handler(p, opts, calls); } };
  loadLibs(w, ['www/lib/incoming.js']);
  return { w, calls };
}

describe('GitHub pull: errors you can act on', () => {
  it('404 says what was looked for and what to check', async () => {
    const { w } = load(() => { throw httpErr(404, 'Not found (404). Check the service path or model name.'); });
    await assert.rejects(
      () => w.Incoming.pullGithub('https://github.com/me/tools/blob/dev/x.html'),
      e => /me\/tools/.test(e.message) && /x\.html/.test(e.message) && /dev/.test(e.message) &&
           /private/i.test(e.message) && /Sign in with GitHub/.test(e.message) &&
           !/model name/.test(e.message)
    );
  });

  it('401 and 403 point at signing in, not the Keys screen', async () => {
    for (const status of [401, 403]) {
      const { w } = load(() => { throw httpErr(status, 'That key was rejected (' + status + '). Check it on the Keys screen.'); });
      await assert.rejects(
        () => w.Incoming.pullGithub('me/tools:x.html'),
        e => /Sign in with GitHub/.test(e.message) && !/Keys screen/.test(e.message), String(status)
      );
    }
  });

  it('429 says to wait', async () => {
    const { w } = load(() => { throw httpErr(429, 'Rate limited (429).'); });
    await assert.rejects(() => w.Incoming.pullGithub('me/tools:x.html'), /rate limit|wait/i);
  });

  it('other errors pass through untouched', async () => {
    const { w } = load(() => { throw new Error('Offline.'); });
    await assert.rejects(() => w.Incoming.pullGithub('me/tools:x.html'), /Offline\./);
  });

  it('a folder gets its own message', async () => {
    const { w } = load(() => [{ name: 'a.html' }]);
    await assert.rejects(() => w.Incoming.pullGithub('me/tools:dir'), /folder/i);
  });
});

describe('GitHub pull: main then master', () => {
  it('an unspecified branch that 404s on main is retried on master', async () => {
    const { w, calls } = load((p, opts) => {
      if (opts.params.ref === 'main') throw httpErr(404);
      return { type: 'file', name: 'x.html', content: b64('<p>hi</p>'), sha: 's' };
    });
    const r = await w.Incoming.pullGithub('me/tools:x.html');
    assert.equal(r.name, 'x.html');
    assert.equal(JSON.stringify(calls.map(c => c.ref)), '["main","master"]');
    const files = await w.Store.ns('_apps').get('files', []);
    assert.equal(files[0].source.ref, 'master');
  });

  it('a branch you named is never silently swapped', async () => {
    const { w, calls } = load(() => { throw httpErr(404); });
    await assert.rejects(() => w.Incoming.pullGithub('https://github.com/me/tools/blob/main/x.html'));
    assert.equal(calls.length, 1);
  });
});

describe('GitHub pull: files over 1 MB', () => {
  it('falls back to the blob API when the contents API omits the body', async () => {
    const big = '<p>' + 'x'.repeat(1_200_000) + '</p>';
    const { w, calls } = load((p) => {
      if (p.indexOf('/git/blobs/') >= 0) return { encoding: 'base64', size: big.length, content: b64(big) };
      return { type: 'file', name: 'big.html', content: '', sha: 'abc123', size: big.length };
    });
    const r = await w.Incoming.pullGithub('me/tools:big.html');
    assert.equal(r.name, 'big.html');
    assert.ok(calls.some(c => c.p.indexOf('/git/blobs/abc123') >= 0));
  });

  it('over 2 MB says how big it is and the limit', async () => {
    const { w } = load(() => ({ type: 'file', name: 'huge.html', content: '', sha: 'z', size: 3_500_000 }));
    await assert.rejects(
      () => w.Incoming.pullGithub('me/tools:huge.html'),
      e => /3\.\d MB/.test(e.message) && /2 MB/.test(e.message)
    );
  });
});

describe('My files page: pulling from GitHub is easy to find', () => {
  const html = fs.readFileSync(path.resolve(__dirname, '../www/apps/loader.html'), 'utf8');
  it('the paste-a-URL box is not hidden in a collapsed dropdown', () => {
    const i = html.indexOf('Paste a GitHub URL');
    assert.ok(i > 0);
    const before = html.slice(Math.max(0, i - 200), i);
    assert.equal(/<details(?![^>]*\bopen\b)[^>]*>\s*<summary/.test(before), false);
  });
  it('explains Pull update in plain words', () => {
    assert.match(html, /Pull update/);
    assert.match(html, /same name/i);
  });
});
