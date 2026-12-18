'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { ROOT, baseWindow, loadLibs } = require('./helpers/load');

/** Public Phone methods tools / shell may call. */
const PHONE_ACTIONS = [
  'ask', 'allow', 'requireDoor', 'status', 'openAppSettings',
  'notify', 'remind', 'cancelReminder', 'reminders', 'alarm', 'openAlarms',
  'addEvent', 'listEvents',
  'where', 'metresBetween', 'directions', 'showOnMap', 'watchOrientation', 'watchHeading',
  'photo', 'capture', 'scan', 'contacts', 'messages', 'messagesDirty', 'consumeMessagesDirty', 'onSms',
  'usage', 'usageActive',
  'notifyMute', 'notifyUnmute', 'overlayShow', 'overlayHide',
  'launchArm', 'launchDisarm', 'launchStatus', 'launchIntercept',
  'launchRules', 'launchRulesClear', 'launchLock', 'launchAllow', 'apps',
  'settingsOpen', 'grayscale', 'grayscaleLevel', 'grayscaleMode',
  'saveFile', 'pickFile', 'onAppUrl',
  'share', 'shareFile', 'tap', 'open', 'dial', 'text',
  'copy', 'paste', 'online', 'device', 'keepAwake', 'allowSleep', 'speak', 'listen',
  'pinHome', 'widgetSet', 'widgetPin', 'updateShell',
];

const JOBS_ACTIONS = ['arm', 'cancel', 'list', 'run', 'runDue', 'fromHtml', 'markPending'];
const STORE_NS_ACTIONS = ['get', 'set', 'del', 'update', 'keys', 'all', 'report'];
const NET_ACTIONS = ['call', 'test', 'raw', 'services', 'has'];
const KEYS_ACTIONS = ['get', 'set', 'clear', 'has', 'isBuiltIn', 'forTool', 'require', 'list'];
const ACCOUNTS_ACTIONS = ['connect', 'ensure', 'disconnect', 'has', 'accessToken', 'require', 'list', 'clientId', 'setClientId', 'forTool'];

const JOB_STEPS = [
  'notify', 'remind', 'alarm', 'speak', 'store.set', 'store.update', 'net',
  'messages.collect', 'outbox.push', 'outbox.flush',
];

describe('actions audit', () => {
  it('Phone exposes every expected action', () => {
    const win = baseWindow();
    win.Capacitor = { isNativePlatform: () => false, Plugins: {} };
    loadLibs(win, ['www/lib/phone.js']);
    for (const name of PHONE_ACTIONS) {
      assert.equal(typeof win.Phone[name], 'function', 'Phone.' + name);
    }
    assert.equal(typeof win.Phone.isNative, 'boolean');
  });

  it('Jobs exposes every expected action', () => {
    const win = baseWindow();
    win.Phone = { notify: async () => {}, remind: async () => {} };
    win.Net = { call: async () => ({}) };
    loadLibs(win, ['www/lib/jobs.js']);
    for (const name of JOBS_ACTIONS) {
      assert.equal(typeof win.Jobs[name], 'function', 'Jobs.' + name);
    }
  });

  it('Store / Net / Keys / Accounts surfaces match the contract', () => {
    const win = baseWindow();
    win.SECRETS = {};
    loadLibs(win, [
      'www/lib/secrets.js',
      'www/lib/services.js',
      'www/lib/keys.js',
      'www/lib/accounts.js',
      'www/lib/net.js',
    ]);
    // Replace Store with real shape from store.js needs IndexedDB — use mock ns API.
    const ns = win.Store.ns('audit');
    for (const name of STORE_NS_ACTIONS) {
      if (name === 'keys' || name === 'all' || name === 'report') continue; // mock is minimal
      assert.equal(typeof ns[name], 'function', 'Store.ns().' + name);
    }
    for (const name of NET_ACTIONS) {
      assert.equal(typeof win.Net[name], 'function', 'Net.' + name);
    }
    assert.equal(typeof win.Net.forTool, 'function');
    assert.equal(typeof win.Net.forTool().call, 'function');
    assert.equal(typeof win.Net.forTool().raw, 'undefined');
    for (const name of KEYS_ACTIONS) {
      assert.equal(typeof win.Keys[name], 'function', 'Keys.' + name);
    }
    assert.equal(typeof win.Keys.forTool().has, 'function');
    assert.equal(typeof win.Keys.forTool().get, 'undefined');
    for (const name of ACCOUNTS_ACTIONS) {
      assert.equal(typeof win.Accounts[name], 'function', 'Accounts.' + name);
    }
    assert.ok(win.SERVICES.gmail, 'gmail service registered');
    assert.equal(win.SERVICES.gmail.auth.in, 'oauth');
  });

  it('MANUAL documents Phone, Jobs, Accounts, and Net.call', () => {
    const win = baseWindow();
    loadLibs(win, ['www/lib/manual.js']);
    const ids = new Set(win.MANUAL.map(e => e.id));
    const groups = new Set(win.MANUAL.map(e => e.group));

    assert.ok(groups.has('Bring data in'));
    assert.ok(groups.has('Phone'));
    assert.ok(groups.has('Jobs'));
    assert.ok(groups.has('Inbox'));
    assert.ok(groups.has('Data'));
    assert.ok(groups.has('APIs'));
    assert.ok(groups.has('Keys'));
    assert.ok(groups.has('Accounts'));
    assert.ok(groups.has('Outbox'));
    assert.ok(groups.has('Limits'));

    for (const id of [
      'shelf-api', 'notify', 'remind', 'cancelReminder', 'reminders', 'alarm', 'openAlarms',
      'copy', 'paste', 'online', 'device', 'keepAwake', 'allowSleep',
      'pickFile', 'speak', 'listen', 'updateShell', 'shareFile', 'showOnMap', 'open', 'metresBetween',
      'watchOrientation',
      'messages', 'contacts', 'ocr', 'fs', 'secure', 'onAppUrl', 'usage',
      'requireDoor', 'notifyMute', 'overlayShow', 'launchIntercept', 'settingsOpen', 'grayscale', 'grayscaleLevel',
      'shelf-widget', 'widgetSet', 'widgetPin', 'launcher-search',
      'status', 'openAppSettings', 'gmail', 'tasks', 'homeassistant',
      'account-has', 'account-ensure', 'account-connect',
      'net', 'places-search', 'places-geocode', 'net-services', 'addHostedSite', 'shelf-bridge', 'authCredential', 'shelf-need', 'api-recipe',
      'shelf-share', 'incomingShare', 'share-take', 'bring-in', 'bring-in-map',
      'publish', 'shared', 'bus-publish', 'bus-on', 'bus-wake', 'shelf-manifest',
      'jobs-arm', 'jobs-when', 'jobs-html', 'jobs-steps', 'jobs-list', 'jobs-run', 'jobs-cancel', 'jobs-limits',
      'outbox-push', 'outbox-attach', 'outbox-flush',
      'hub-digest', 'hub-snapshot', 'hub-refresh',
      'inbox-sub', 'inbox-html', 'inbox-recent', 'inbox-fn',
    ]) {
      assert.ok(ids.has(id), 'MANUAL missing id: ' + id);
    }
  });

  it('SHELF_AI exposes HTML-tool and live-website prompts', () => {
    const win = baseWindow();
    loadLibs(win, ['www/lib/manual.js']);
    assert.equal(typeof win.SHELF_AI.htmlTool, 'function');
    assert.equal(typeof win.SHELF_AI.liveWebsite, 'function');
    assert.equal(typeof win.SHELF_AI.fixHang, 'function');
    assert.equal(typeof win.SHELF_AI.draft, 'function');
    const html = win.SHELF_AI.htmlTool();
    const live = win.SHELF_AI.liveWebsite();
    assert.ok(html.includes('HOW YOU RESPOND'));
    assert.ok(html.includes('HTML FILE TOOL'));
    assert.ok(html.includes('Net.call'));
    assert.ok(html.includes('application/shelf-need'));
    assert.ok(html.includes('HARD RULES'));
    assert.ok(html.includes('registerBackgroundTask'));
    assert.ok(html.includes('__shelfBackgroundMode'));
    assert.ok(html.includes('bus.wake'));
    assert.ok(html.includes('__shelfWake'));
    assert.ok(html.includes('requireDoor'));
    assert.ok(html.includes('CAPABILITIES'));
    assert.ok(html.includes('Phone.notify') || html.includes('notify'));
    assert.ok(live.includes('HOW YOU RESPOND'));
    assert.ok(live.includes('LIVE HOSTED WEBPAGE'));
    assert.ok(live.includes('shelf-bridge.js'));
    assert.ok(live.includes('Shelf.notify') || live.includes('NOTIFICATIONS'));
    assert.ok(live.includes('LIVE HOSTED'));
    assert.ok(live.includes('authCredential'));
    assert.ok(live.includes('requireDoor'));
    assert.ok(live.includes('bus.wake'));
    assert.ok(live.includes('CAPABILITIES'));
    assert.ok(live.includes('Do NOT follow the HTML-file rules'));
  });

  it('every MANUAL Jobs step name is an allowed job step', () => {
    const win = baseWindow();
    loadLibs(win, ['www/lib/manual.js']);
    const stepsEntry = win.MANUAL.find(e => e.id === 'jobs-steps');
    assert.ok(stepsEntry);
    for (const step of JOB_STEPS) {
      assert.ok(stepsEntry.plain.includes(step) || stepsEntry.call.includes(step), step);
    }
  });

  it('shell pages load jobs.js and accounts.js where tools run', () => {
    for (const rel of ['www/index.html', 'www/apps/run.html', 'www/apps/loader.html', 'www/apps/manual.html']) {
      const html = fs.readFileSync(path.join(ROOT, rel), 'utf8');
      assert.ok(html.includes('jobs.js'), rel + ' should load jobs.js');
      assert.ok(html.includes('bus.js'), rel + ' should load bus.js');
      assert.ok(html.includes('outbox.js'), rel + ' should load outbox.js');
      assert.ok(html.includes('hub.js'), rel + ' should load hub.js');
      assert.ok(html.includes('accounts.js'), rel + ' should load accounts.js');
      assert.ok(html.includes('inbox.js'), rel + ' should load inbox.js');
    }
  });

  it('Phone exposes nested fs / ocr / secure / camera', () => {
    const win = baseWindow();
    win.Capacitor = { isNativePlatform: () => false, Plugins: {} };
    loadLibs(win, ['www/lib/phone.js']);
    assert.equal(typeof win.Phone.fs.read, 'function');
    assert.equal(typeof win.Phone.fs.write, 'function');
    assert.equal(typeof win.Phone.ocr.recognize, 'function');
    assert.equal(typeof win.Phone.secure.get, 'function');
    assert.equal(typeof win.Phone.secure.set, 'function');
    assert.equal(typeof win.Phone.secure.delete, 'function');
    assert.equal(typeof win.Phone.camera.capture, 'function');
  });

  it('manual.html inline script does not contain unescaped </script>', () => {
    const html = fs.readFileSync(path.join(ROOT, 'www/apps/manual.html'), 'utf8');
    const blocks = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)];
    assert.ok(blocks.length, 'expected an inline script block');
    for (const [, body] of blocks) {
      assert.ok(!body.includes('</script>'), 'unescaped </script> breaks manual screen JS');
    }
  });

  it('manual.html GROUPS covers every MANUAL group', () => {
    const html = fs.readFileSync(path.join(ROOT, 'www/apps/manual.html'), 'utf8');
    const win = baseWindow();
    loadLibs(win, ['www/lib/manual.js']);
    const manualGroups = new Set(win.MANUAL.map(e => e.group));
    const groupsMatch = html.match(/const GROUPS = \[([^\]]+)\]/);
    assert.ok(groupsMatch, 'GROUPS constant');
    const groups = [...groupsMatch[1].matchAll(/'([^']+)'/g)].map(m => m[1]);
    for (const g of manualGroups) {
      assert.ok(groups.includes(g), 'GROUPS missing: ' + g);
    }
  });

  it('capabilityAppendix lists every MANUAL group', () => {
    const win = baseWindow();
    loadLibs(win, ['www/lib/manual.js']);
    const brief = win.SHELF_AI.htmlTool();
    const manualGroups = [...new Set(win.MANUAL.map(e => e.group))];
    for (const g of manualGroups) {
      assert.ok(brief.includes('## ' + g), 'SHELF_AI brief missing group: ' + g);
    }
  });
});
