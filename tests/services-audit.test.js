'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { loadNetHarness, toolServices } = require('./helpers/net');

const AUTH_INS = new Set(['none', 'header', 'query', 'oauth']);

describe('SERVICES audit', () => {
  it('registers every expected built-in service', () => {
    const { win } = loadNetHarness();
    const ids = Object.keys(win.SERVICES).sort();
    assert.deepEqual(ids, [
      'anthropic',
      'crossref',
      'distance',
      'europepmc',
      'geocoding',
      'gemini',
      'github',
      'github_oauth',
      'gmail',
      'google_oauth',
      'instagram',
      'microsoft_oauth',
      'npi',
      'openalex',
      'openai',
      'openfda',
      'outlook',
      'places',
      'pubmed',
      'rxnorm',
      'semanticscholar',
      'shelf_fn',
      'tasks',
      'traderjoes',
      'trials',
      'unpaywall',
      'weather',
      'youtube',
    ].sort());
  });

  it('every service has a https base, label, and valid auth shape', () => {
    const { win } = loadNetHarness();
    for (const [id, svc] of Object.entries(win.SERVICES)) {
      assert.ok(svc.label, id + ' needs label');
      assert.ok(svc.base, id + ' needs base');
      assert.match(svc.base, /^https:\/\//, id + ' base must be https');
      assert.doesNotThrow(() => new URL(svc.base), id + ' base must parse');
      const auth = svc.auth || { in: 'none' };
      assert.ok(AUTH_INS.has(auth.in), id + ' auth.in invalid: ' + auth.in);
      if (auth.in === 'header' || auth.in === 'query') {
        assert.ok(auth.name, id + ' auth needs name');
      }
      if (auth.in === 'oauth') {
        assert.ok(auth.provider, id + ' oauth needs provider');
      }
    }
  });

  it('every tool-facing service has a Net.test probe (Keys Test button)', () => {
    const { win } = loadNetHarness();
    const missing = toolServices(win.SERVICES)
      .filter(s => !s.test)
      .map(s => s.id);
    assert.deepEqual(missing, [], 'missing test probes: ' + missing.join(', '));
  });

  it('every test probe has a path and a safe method', () => {
    const { win } = loadNetHarness();
    for (const [id, svc] of Object.entries(win.SERVICES)) {
      if (!svc.test) continue;
      assert.ok(svc.test.path != null, id + '.test.path');
      const method = (svc.test.method || 'GET').toUpperCase();
      assert.ok(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD'].includes(method), id);
    }
  });

  it('paid AI services never ship a builtinKey', () => {
    const { win } = loadNetHarness();
    for (const id of ['openai', 'anthropic', 'gemini']) {
      assert.equal(!!win.SERVICES[id].builtinKey, false, id);
    }
  });

  it('shellOnly oauth hosts cannot be Net.call-ed', async () => {
    const { win } = loadNetHarness();
    for (const id of ['google_oauth', 'microsoft_oauth', 'github_oauth']) {
      assert.equal(win.SERVICES[id].shellOnly, true);
      await assert.rejects(() => win.Net.call(id, '/'), /only for Shelf itself/);
    }
  });

  it('oauth mail/tasks/github services point at the right providers', () => {
    const { win } = loadNetHarness();
    assert.equal(win.SERVICES.gmail.auth.provider, 'google');
    assert.equal(win.SERVICES.tasks.auth.provider, 'google');
    assert.equal(win.SERVICES.tasks.base, 'https://tasks.googleapis.com/tasks/v1');
    assert.equal(win.SERVICES.outlook.auth.provider, 'microsoft');
    assert.equal(win.SERVICES.github.auth.provider, 'github');
    assert.equal(win.SERVICES.github.auth.optional, true);
  });
});
