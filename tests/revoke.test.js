'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { baseWindow, loadLibs, installIndexedDB } = require('./helpers/load');

function shell() {
  const w = baseWindow();
  installIndexedDB(w);
  loadLibs(w, ['www/lib/store.js', 'www/lib/incoming.js']);
  return w;
}

describe('Store.revokePower', () => {
  it('removes one power and keeps the rest of the tool\'s grants', async () => {
    const w = shell();
    await w.Store.grantManifest('file:a.html', { powers: ['control', 'settings'], publish: ['x:y'] });
    assert.equal(await w.Store.revokePower('file:a.html', 'control'), true);
    assert.equal(await w.Store.hasPower('file:a.html', 'control'), false);
    assert.equal(await w.Store.hasPower('file:a.html', 'settings'), true);
    const g = (await w.Store.grants())['file:a.html'];
    assert.equal(JSON.stringify(g.publish), '["x:y"]');
  });

  it('is false for unknown tools and powers it does not hold', async () => {
    const w = shell();
    await w.Store.grantManifest('file:a.html', { powers: ['control'] });
    assert.equal(await w.Store.revokePower('file:nope.html', 'control'), false);
    assert.equal(await w.Store.revokePower('file:a.html', 'settings'), false);
    assert.equal(await w.Store.hasPower('file:a.html', 'control'), true);
  });

  it('revokeAllPowers clears every power of one tool only', async () => {
    const w = shell();
    await w.Store.grantManifest('file:a.html', { powers: ['control', 'settings'] });
    await w.Store.grantManifest('file:b.html', { powers: ['control'] });
    assert.equal(await w.Store.revokeAllPowers('file:a.html'), 2);
    assert.equal(await w.Store.hasPower('file:a.html', 'settings'), false);
    assert.equal(await w.Store.hasPower('file:b.html', 'control'), true);
  });

});

describe('Incoming.revokeHostedGrant', () => {
  async function withSite(w, grants) {
    const r = await w.Incoming.addHostedSite('https://x.example/', { name: 'X' });
    const files = await w.Store.ns('_apps').get('files', []);
    files[0].grants = grants;
    await w.Store.ns('_apps').set('files', files);
    return r.id;
  }

  it('drops one group', async () => {
    const w = shell();
    const id = await withSite(w, ['net', 'phone']);
    assert.equal(await w.Incoming.revokeHostedGrant(id, 'net'), true);
    const f = await w.Store.ns('_apps').get('files', []);
    assert.equal(JSON.stringify(f[0].grants), '["phone"]');
  });

  it('drops them all when no group is named; false for an unknown site', async () => {
    const w = shell();
    const id = await withSite(w, ['net', 'phone']);
    assert.equal(await w.Incoming.revokeHostedGrant(id), true);
    assert.equal(JSON.stringify((await w.Store.ns('_apps').get('files', []))[0].grants), '[]');
    assert.equal(await w.Incoming.revokeHostedGrant('nope'), false);
  });

});

describe('Connect page: what you have allowed', () => {
  const html = fs.readFileSync(path.resolve(__dirname, '../www/apps/setup.html'), 'utf8');
  it('is wired to the shell-only revoke calls and builds rows with textContent', () => {
    assert.match(html, /id="allowed"/);
    assert.match(html, /Store\.revokePower\(/);
    assert.match(html, /Store\.revokeAllPowers\(/);
    assert.match(html, /Incoming\.revokeHostedGrant\(/);
    const part = html.slice(html.indexOf('renderAllowed'), html.indexOf('refreshPerms();'));
    assert.equal(/innerHTML/.test(part), false);
  });
});
