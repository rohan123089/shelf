'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { loadNetHarness, toolServices } = require('./helpers/net');

describe('Net.call wiring (mocked HTTP)', () => {
  it('attaches Bearer header keys (openai)', async () => {
    const { win, calls, waitConnections } = loadNetHarness();
    await waitConnections();
    await win.Keys.set('openai', 'sk-test-openai');
    await win.Net.call('openai', '/models', { method: 'GET' });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].method, 'GET');
    assert.equal(calls[0].url, 'https://api.openai.com/v1/models');
    assert.equal(calls[0].headers.Authorization, 'Bearer sk-test-openai');
  });

  it('attaches raw header keys (anthropic) plus service headers', async () => {
    const { win, calls, waitConnections } = loadNetHarness();
    await waitConnections();
    await win.Keys.set('anthropic', 'sk-ant-test');
    await win.Net.call('anthropic', '/models', { method: 'GET' });
    assert.equal(calls[0].headers['x-api-key'], 'sk-ant-test');
    assert.equal(calls[0].headers['anthropic-version'], '2023-06-01');
  });

  it('attaches query keys (gemini)', async () => {
    const { win, calls, waitConnections } = loadNetHarness();
    await waitConnections();
    await win.Keys.set('gemini', 'AIza-test');
    await win.Net.call('gemini', '/models', { method: 'GET' });
    assert.match(calls[0].url, /[?&]key=AIza-test/);
  });

  it('lists tool-facing services and Net.has', async () => {
    const { win, waitConnections } = loadNetHarness();
    await waitConnections();
    const ids = win.Net.services();
    assert.ok(ids.includes('gemini'));
    assert.ok(ids.includes('youtube'));
    assert.ok(ids.includes('traderjoes'));
    assert.ok(ids.includes('instagram'));
    assert.equal(ids.includes('google_oauth'), false);
    assert.equal(win.Net.has('gemini'), true);
    assert.equal(win.Net.has('google_oauth'), false);
    assert.equal(win.Net.has('nope'), false);
  });

  it('rewrites Instagram /oembed to /instagram_oembed', async () => {
    const { win, calls, waitConnections } = loadNetHarness();
    await waitConnections();
    await win.Keys.set('instagram', 'meta-token');
    await win.Net.call('instagram', '/oembed?url=' + encodeURIComponent('https://www.instagram.com/p/x/'), {
      method: 'GET',
    });
    assert.match(calls[0].url, /graph\.facebook\.com\/v21\.0\/instagram_oembed\?/);
    assert.match(calls[0].url, /access_token=meta-token/);
  });

  it('surfaces clear 429 and 404 messages', async () => {
    const { win, setResponse, waitConnections } = loadNetHarness();
    await waitConnections();
    setResponse({ status: 429, data: { error: { message: 'quota' } } });
    await assert.rejects(() => win.Net.call('crossref', '/works'), /Rate limited \(429\)/);
    setResponse({ status: 404, data: { error: { message: 'missing model' } } });
    await win.Keys.set('gemini', 'AIza-test');
    await assert.rejects(
      () => win.Net.call('gemini', '/models/nope:generateContent', { method: 'POST', body: {} }),
      /Not found \(404\)/
    );
  });

  it('throws a clear message when a required key is missing', async () => {
    const { win, waitConnections } = loadNetHarness();
    await waitConnections();
    await assert.rejects(() => win.Net.call('openai', '/models'), /needs a key/);
  });

  it('auth:none services call without a key (crossref)', async () => {
    const { win, calls, waitConnections } = loadNetHarness();
    await waitConnections();
    await win.Net.call('crossref', '/works', { method: 'GET', params: { rows: 1 } });
    assert.equal(calls.length, 1);
    assert.match(calls[0].url, /api\.crossref\.org\/works\?rows=1/);
  });

  it('optional query keys are omitted when absent (pubmed)', async () => {
    const { win, calls, waitConnections } = loadNetHarness();
    await waitConnections();
    await win.Net.call('pubmed', '/einfo.fcgi', {
      method: 'GET',
      params: { retmode: 'json' },
    });
    assert.equal(calls.length, 1);
    assert.ok(!/[?&]api_key=/.test(calls[0].url));
  });

  it('optional query keys are attached when present (pubmed)', async () => {
    const { win, calls, waitConnections } = loadNetHarness();
    await waitConnections();
    await win.Keys.set('pubmed', 'pmc-key');
    await win.Net.call('pubmed', '/einfo.fcgi', {
      method: 'GET',
      params: { retmode: 'json' },
    });
    assert.match(calls[0].url, /api_key=pmc-key/);
  });

  it('merges service default params (npi version)', async () => {
    const { win, calls, waitConnections } = loadNetHarness();
    await waitConnections();
    await win.Net.call('npi', '/', { method: 'GET', params: { number: '1679578062' } });
    assert.match(calls[0].url, /version=2\.1/);
    assert.match(calls[0].url, /number=1679578062/);
  });

  it('oauth services attach Bearer from Accounts.accessToken', async () => {
    const { win, calls, waitConnections } = loadNetHarness();
    await waitConnections();
    win.Accounts.has = async () => true;
    win.Accounts.accessToken = async () => 'ya29.oauth-test';
    await win.Net.call('gmail', '/users/me/profile', { method: 'GET' });
    assert.equal(calls[0].headers.Authorization, 'Bearer ya29.oauth-test');
    assert.equal(calls[0].url, 'https://gmail.googleapis.com/gmail/v1/users/me/profile');
  });

  it('optional oauth falls back to Keys paste (github)', async () => {
    const { win, calls, waitConnections } = loadNetHarness();
    await waitConnections();
    win.Accounts.has = async () => false;
    await win.Keys.set('github', 'ghp_test_token');
    await win.Net.call('github', '/rate_limit', { method: 'GET' });
    assert.equal(calls[0].headers.Authorization, 'Bearer ghp_test_token');
    assert.equal(calls[0].headers.Accept, 'application/vnd.github+json');
  });
});

describe('Net.test for every tool service (mocked)', () => {
  it('every service.test probe succeeds against mock HTTP', async () => {
    const { win, calls, setResponse, waitConnections } = loadNetHarness({
      secrets: { maps: 'AIza-maps-test', github: 'ghp_builtin' },
    });
    await waitConnections();

    win.Accounts.has = async () => true;
    win.Accounts.accessToken = async (provider) => 'token-for-' + provider;

    for (const id of ['openai', 'anthropic', 'gemini', 'instagram', 'unpaywall', 'shelf_fn']) {
      await win.Keys.set(id, id === 'unpaywall' ? 'test@example.com' : 'test-key-' + id);
    }

    setResponse({ status: 200, data: { ok: true, models: [] } });

    const list = toolServices(win.SERVICES);
    assert.ok(list.length >= 15, 'expected a full service catalog');

    for (const svc of list) {
      calls.length = 0;
      assert.ok(svc.test, svc.id + ' needs test');
      await win.Net.test(svc.id);
      assert.equal(calls.length, 1, svc.id + ' should make one HTTP call');
      assert.ok(
        calls[0].url.startsWith(svc.base),
        svc.id + ' url should start with base: ' + calls[0].url
      );
      const method = (svc.test.method || 'GET').toUpperCase();
      assert.equal(calls[0].method, method, svc.id + ' method');
    }
  });

  it('maps services use builtinKey from SECRETS when present', async () => {
    const { win, calls, waitConnections } = loadNetHarness({
      secrets: { maps: 'AIza-maps-builtin' },
    });
    await waitConnections();
    await win.Net.test('geocoding');
    assert.match(calls[0].url, /key=AIza-maps-builtin/);
    calls.length = 0;
    await win.Net.test('distance');
    assert.match(calls[0].url, /key=AIza-maps-builtin/);
    calls.length = 0;
    await win.Net.test('places');
    assert.equal(calls[0].headers['X-Goog-Api-Key'], 'AIza-maps-builtin');
    assert.equal(calls[0].method, 'POST');
    assert.equal(calls[0].data && calls[0].data.textQuery, 'library Downers Grove');
  });
});
