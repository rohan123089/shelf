'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { baseWindow, loadLibs } = require('./helpers/load');

function loadPhone(plugins) {
  const win = baseWindow();
  win.Capacitor = {
    isNativePlatform: () => true,
    Plugins: plugins,
  };
  win.Keys = {
    async get(id) { return id === 'github' ? 'test-token' : null; },
  };
  win.SECRETS = { github: 'test-token' };
  loadLibs(win, ['www/lib/phone.js']);
  return win;
}

describe('Phone.updateShell', () => {
  it('refuses to run in a browser', async () => {
    const win = baseWindow();
    win.Capacitor = { isNativePlatform: () => false, Plugins: {} };
    loadLibs(win, ['www/lib/phone.js']);
    await assert.rejects(() => win.Phone.updateShell(), /phone, not in a browser/i);
  });

  it('streams via downloadFile — never writeFile base64', async () => {
    const calls = { download: [], write: [], install: [], http: [] };
    const release = {
      tag_name: 'v9.9.9',
      assets: [{
        name: 'Shelf.apk',
        size: 5_000_000,
        url: 'https://api.github.com/repos/rohan123089/shelf/releases/assets/1',
        browser_download_url: 'https://github.com/rohan123089/shelf/releases/download/v9.9.9/Shelf.apk',
      }],
    };

    const win = loadPhone({
      App: {
        async getInfo() { return { version: '1.0.0' }; },
      },
      AppInstallPlugin: {
        async canInstallUnknownApps() { return { granted: true }; },
        async installApk(opts) { calls.install.push(opts); return { completed: true }; },
      },
      CapacitorHttp: {
        async request(opts) {
          calls.http.push(opts);
          return { status: 200, data: release };
        },
      },
      Filesystem: {
        async downloadFile(opts) {
          calls.download.push(opts);
          return { path: '/data/cache/Shelf-update.apk' };
        },
        async writeFile(opts) { calls.write.push(opts); },
        async deleteFile() {},
        async stat() { return { size: 5_000_000 }; },
        async getUri() { return { uri: 'file:///data/cache/Shelf-update.apk' }; },
        async addListener() { return { remove: async () => {} }; },
      },
    });

    const statuses = [];
    const result = await win.Phone.updateShell({ onStatus: t => statuses.push(t) });
    assert.equal(result.upToDate, false);
    assert.equal(result.version, '9.9.9');
    assert.ok(calls.download.length >= 1, 'should call downloadFile');
    assert.equal(calls.write.length, 0, 'must not writeFile the APK as base64');
    assert.equal(calls.install.length, 1);
    assert.match(calls.install[0].filePath, /Shelf-update\.apk/);
    assert.ok(calls.download[0].headers.Authorization, 'auth header for private repo');
    assert.equal(calls.download[0].headers.Accept, 'application/octet-stream');
    assert.ok(statuses.some(s => /Download/i.test(s)));
  });

  it('reports already up to date when versions match', async () => {
    const win = loadPhone({
      App: { async getInfo() { return { version: '2.0.0' }; } },
      AppInstallPlugin: {
        async canInstallUnknownApps() { return { granted: true }; },
        async installApk() { throw new Error('should not install'); },
      },
      CapacitorHttp: {
        async request() {
          return {
            status: 200,
            data: {
              tag_name: 'v2.0.0',
              assets: [{ name: 'Shelf.apk', size: 100, url: 'https://example/a', browser_download_url: 'https://example/b' }],
            },
          };
        },
      },
      Filesystem: { downloadFile: async () => { throw new Error('no download'); } },
    });
    const r = await win.Phone.updateShell();
    assert.equal(r.upToDate, true);
    assert.equal(r.version, '2.0.0');
  });

  it('falls back to browser_download_url if the API asset URL fails', async () => {
    const urls = [];
    const win = loadPhone({
      App: { async getInfo() { return { version: '1.0.0' }; } },
      AppInstallPlugin: {
        async canInstallUnknownApps() { return { granted: true }; },
        async installApk() { return { completed: true }; },
      },
      CapacitorHttp: {
        async request() {
          return {
            status: 200,
            data: {
              tag_name: 'v3.0.0',
              assets: [{
                name: 'Shelf.apk',
                size: 2_000_000,
                url: 'https://api.github.com/asset/1',
                browser_download_url: 'https://github.com/download/Shelf.apk',
              }],
            },
          };
        },
      },
      Filesystem: {
        async downloadFile(opts) {
          urls.push(opts.url);
          if (opts.url.includes('api.github.com')) throw new Error('API download failed');
          return { path: '/cache/Shelf-update.apk' };
        },
        async deleteFile() {},
        async stat() { return { size: 2_000_000 }; },
        async getUri() { return { uri: 'file:///cache/Shelf-update.apk' }; },
        async addListener() { return { remove: async () => {} }; },
      },
    });

    await win.Phone.updateShell();
    assert.ok(urls.includes('https://api.github.com/asset/1'));
    assert.ok(urls.includes('https://github.com/download/Shelf.apk'));
  });

  it('rejects a tiny download as not an APK', async () => {
    const win = loadPhone({
      App: { async getInfo() { return { version: '1.0.0' }; } },
      AppInstallPlugin: {
        async canInstallUnknownApps() { return { granted: true }; },
        async installApk() { throw new Error('should not install'); },
      },
      CapacitorHttp: {
        async request() {
          return {
            status: 200,
            data: {
              tag_name: 'v4.0.0',
              assets: [{
                name: 'Shelf.apk',
                size: 5_000_000,
                url: 'https://api.github.com/asset/1',
                browser_download_url: 'https://github.com/download/Shelf.apk',
              }],
            },
          };
        },
      },
      Filesystem: {
        async downloadFile() { return { path: '/cache/Shelf-update.apk' }; },
        async deleteFile() {},
        async stat() { return { size: 200 }; }, // HTML error page
        async getUri() { return { uri: 'file:///cache/Shelf-update.apk' }; },
        async addListener() { return { remove: async () => {} }; },
      },
    });

    await assert.rejects(() => win.Phone.updateShell(), /Could not download the APK/);
  });
});
