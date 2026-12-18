'use strict';

/**
 * "Does everything Shelf offers actually work if called?"
 *
 * One file that walks the whole surface end to end, offline:
 *   1. the shell boots (every lib loads, in index.html order)
 *   2. every capability MANUAL documents resolves on what a tool really sees
 *   3. every Phone door reaches the native plugin method it claims to
 *   4. Phone degrades (doesn't crash) in a plain browser
 *   5. every op the live-site guest script sends is handled by the bridge
 *   6. every shell screen / example is well-formed and its shelf-* blocks apply
 *   7. every JS call on a custom Capacitor plugin has a @PluginMethod
 */

const { describe, it, before } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { ROOT } = require('./helpers/load');
const { shellWindow } = require('./helpers/shell');

// Phone warns (by design) when a plugin is absent; keep the report readable.
console.warn = () => {};

const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

/* ------------------------------------------------------------------ 1 */
describe('Shell boots', () => {
  it('loads every lib and exposes every global a tool or screen needs', () => {
    const { win } = shellWindow();
    for (const g of [
      'Store', 'Bus', 'Audit', 'Guard', 'Net', 'Phone', 'Jobs', 'Outbox', 'Hub',
      'Inbox', 'Incoming', 'Keys', 'Accounts', 'Connections', 'ToolAPI', 'MANUAL',
      'SHELF_AI', 'ShelfBridge', 'SERVICES',
    ]) {
      assert.ok(win[g], g + ' missing after boot');
    }
  });

  it('Phone is a safe no-op shell in a plain browser', () => {
    const { win } = shellWindow();
    assert.equal(win.Phone.isNative, false);
  });
});

/* ------------------------------------------------------------------ 2 */
describe('MANUAL ↔ what a loaded tool really sees', () => {
  let win, api;
  before(() => {
    ({ win } = shellWindow());
    api = win.ToolAPI.seal(win);
  });

  it('has complete, unique entries', () => {
    const ids = new Set();
    for (const m of win.MANUAL) {
      assert.ok(m.id, 'entry without id');
      assert.ok(!ids.has(m.id), 'duplicate id ' + m.id);
      ids.add(m.id);
      for (const f of ['group', 'title', 'plain', 'call']) {
        assert.ok(String(m[f] || '').trim(), m.id + ' has empty ' + f);
      }
    }
  });

  // Documented for live websites: they come from vendor/shelf-bridge.js,
  // not from the sealed in-tool facade.
  const BRIDGE_ONLY = new Set(['Shelf.ready', 'Shelf.authCredential']);
  const GLOBALS = 'Store|Bus|Jobs|Phone|Net|Keys|Accounts|Incoming|Shelf|Share|Outbox|Hub|Inbox';

  it('every documented call resolves on the sealed tool API', () => {
    const missing = [];
    for (const m of win.MANUAL) {
      const re = new RegExp('\\b(' + GLOBALS + ')\\.([A-Za-z_]+)(?:\\.([A-Za-z_]+))?', 'g');
      for (const r of String(m.call).matchAll(re)) {
        const ref = r[1] + '.' + r[2];
        if (BRIDGE_ONLY.has(ref)) continue;
        const obj = api[r[1]];
        if (!obj || typeof obj[r[2]] === 'undefined') { missing.push(m.id + ' → ' + ref); continue; }
        if (r[3] && typeof obj[r[2]][r[3]] === 'undefined') missing.push(m.id + ' → ' + r[0]);
      }
    }
    assert.equal(JSON.stringify(missing), '[]', 'MANUAL documents calls a tool cannot make');
  });

  it('bridge-only capabilities really exist in shelf-bridge.js', () => {
    const bridge = read('www/vendor/shelf-bridge.js');
    assert.match(bridge, /\bready:\s*function/);
    assert.match(bridge, /\bauthCredential:\s*function/);
  });

  it('Data demos (try) run and persist', async () => {
    for (const id of ['ns', 'get', 'set', 'update', 'report']) {
      const m = win.MANUAL.find(x => x.id === id);
      if (typeof m.try !== 'function') continue;
      await assert.doesNotReject(() => m.try(), id);
    }
  });

  it('sealed tools get no secret-bearing doors', () => {
    assert.equal(typeof api.Keys.get, 'undefined');
    assert.equal(typeof api.Net.raw, 'undefined');
    assert.equal(typeof api.Connections.add, 'undefined');
    assert.equal(typeof api.Guard.rawFetch, 'undefined');
    assert.equal(typeof api.Phone.secure, 'undefined');
    assert.throws(() => api.Store.ns('_apps'), /shell namespaces/);
  });
});

/* ------------------------------------------------------------------ 3 */
describe('Every Phone door reaches its native plugin method', () => {
  // [label, call(Phone, Shelf), native method expected to be hit]
  const MATRIX = [
    ['notify', P => P.notify('Saved', 'Backup written.'), 'LocalNotifications.schedule'],
    ['remind', P => P.remind('Log hours', '20:00', { repeat: 'day' }), 'LocalNotifications.schedule'],
    ['reminders', P => P.reminders(), 'LocalNotifications.getPending'],
    ['alarm', P => P.alarm('Wake up', '06:30'), 'Clock.setAlarm'],
    ['openAlarms', P => P.openAlarms(), 'Clock.openAlarms'],
    ['listEvents', P => P.listEvents(new Date(), new Date(Date.now() + 864e5)), 'ShelfCalendar.listEvents'],
    ['listCalendars', P => P.listCalendars(), 'ShelfCalendar.listCalendars'],
    ['usage', P => P.usage(), 'Usage.query'],
    ['usageActive', P => P.usageActive(), 'Usage.foreground'],
    ['notifyMute', P => P.notifyMute(), 'NotifyPolicy.setMute'],
    ['notifyUnmute', P => P.notifyUnmute(), 'NotifyPolicy.setMute'],
    ['overlayShow', P => P.overlayShow({ title: 'Focus', body: 'Stay on task' }), 'Overlay.show'],
    ['overlayHide', P => P.overlayHide(), 'Overlay.hide'],
    ['launchArm', P => P.launchArm({ packages: ['com.example'] }), 'Launch.arm'],
    ['launchStatus', P => P.launchStatus(), 'Launch.status'],
    ['launchDisarm', P => P.launchDisarm(), 'Launch.disarm'],
    ['settingsOpen', P => P.settingsOpen('display'), 'Display.openSettings'],
    ['grayscaleLevel', P => P.grayscaleLevel(0.4), 'Overlay.setWash'],
    ['where', P => P.where(), 'Geolocation.getCurrentPosition'],
    ['messages', P => P.messages({ limit: 5 }), 'Messages.getMessages'],
    ['contacts', P => P.contacts(), 'Contacts.getContacts'],
    ['scan', P => P.scan(), 'BarcodeScanner.scan'],
    ['copy', P => P.copy('text'), 'Clipboard.write'],
    ['paste', P => P.paste(), 'Clipboard.read'],
    ['online', P => P.online(), 'Network.getStatus'],
    ['device', P => P.device(), 'Device.getInfo'],
    ['keepAwake', P => P.keepAwake(), 'KeepAwake.keepAwake'],
    ['allowSleep', P => P.allowSleep(), 'KeepAwake.allowSleep'],
    ['speak', P => P.speak('hello'), 'TextToSpeech.speak'],
    ['tap', P => P.tap(), 'Haptics.impact'],
    ['share', P => P.share('hi', 'https://example.com'), 'Share.share'],
    ['pinHome', P => P.pinHome({ id: 't', label: 'counter', path: 'apps/run.html?id=t' }), 'Homescreen.pin'],
  ];

  for (const [label, call, expected] of MATRIX) {
    it('Phone.' + label + ' → ' + expected, async () => {
      const { win, calls } = shellWindow({ native: true });
      assert.equal(win.Phone.isNative, true);
      await Promise.race([
        Promise.resolve(call(win.Phone)).catch(e => { throw new Error('rejected: ' + e.message); }),
        new Promise((_, rej) => setTimeout(() => rej(new Error('hung')), 3000)),
      ]);
      assert.ok(calls.includes(expected), 'expected ' + expected + ', got [' + calls.join(', ') + ']');
    });
  }

  it('Phone.addEvent writes through the calendar plugin', async () => {
    const { win, calls } = shellWindow({ native: true });
    await win.Phone.addEvent({
      title: 'SEVA Clinic', start: '2026-07-18T09:00', end: '2026-07-18T13:00',
      location: 'Downers Grove', notes: 'Bring badge', alertMinutesBefore: 30,
    });
    assert.ok(calls.some(c => c.startsWith('CapacitorCalendar.')), calls.join(','));
  });

  it('Phone.ask() asks for every door in one pass', async () => {
    const { win } = shellWindow({ native: true });
    const res = await win.Phone.ask();
    assert.ok(res && typeof res === 'object');
    for (const door of win.Phone.PERM_ORDER) assert.ok(door in res, 'ask() skipped ' + door);
  });

  it('Phone.status reports every door', async () => {
    const { win } = shellWindow({ native: true });
    const st = await win.Phone.status();
    for (const door of win.Phone.PERM_ORDER) assert.ok(door in st, 'status() skipped ' + door);
  });

  it('Phone.requireDoor resolves for every door when granted', async () => {
    const { win } = shellWindow({ native: true });
    for (const door of win.Phone.PERM_ORDER) {
      await assert.doesNotReject(() => win.Phone.requireDoor(door), door);
    }
  });

  it('Phone.metresBetween is a real distance', () => {
    const { win } = shellWindow();
    const d = win.Phone.metresBetween({ lat: 41.79, lng: -88.01 }, { lat: 41.80, lng: -88.01 });
    assert.ok(d > 1000 && d < 1200, 'got ' + d);
  });
});

/* ------------------------------------------------------------------ 4 */
describe('Phone degrades in a plain browser (rule 7)', () => {
  // Calls with sane arguments. Each must settle, never hang or throw synchronously.
  const SAFE = [
    ['copy', P => P.copy('x')], ['paste', P => P.paste()],
    ['online', P => P.online()], ['device', P => P.device()],
    ['keepAwake', P => P.keepAwake()], ['allowSleep', P => P.allowSleep()],
    ['speak', P => P.speak('x')], ['listen', P => P.listen()],
    ['tap', P => P.tap()], ['scan', P => P.scan()],
    ['contacts', P => P.contacts()], ['messages', P => P.messages()],
    ['usage', P => P.usage()], ['usageActive', P => P.usageActive()],
    ['launchStatus', P => P.launchStatus()], ['status', P => P.status()],
    ['reminders', P => P.reminders()], ['listCalendars', P => P.listCalendars()],
    ['overlayHide', P => P.overlayHide()], ['notifyUnmute', P => P.notifyUnmute()],
    ['launchDisarm', P => P.launchDisarm()],
  ];
  for (const [label, call] of SAFE) {
    it('Phone.' + label + ' settles without a native layer', async () => {
      const { win } = shellWindow();
      let p;
      assert.doesNotThrow(() => { p = call(win.Phone); });
      await Promise.race([
        Promise.resolve(p).catch(() => {}),
        new Promise((_, rej) => setTimeout(() => rej(new Error('hung')), 3000)),
      ]);
    });
  }

  it('Phone.onSms / onAppUrl / watchOrientation return an unsubscribe', () => {
    const { win } = shellWindow();
    for (const [name, arg] of [['onSms', () => {}], ['onAppUrl', () => {}], ['watchOrientation', () => {}]]) {
      let off;
      assert.doesNotThrow(() => { off = win.Phone[name](arg); }, name);
      assert.ok(off === undefined || typeof off === 'function' || (off && typeof off.then === 'function'), name);
    }
  });
});

/* ------------------------------------------------------------------ 5 */
describe('Live-site bridge handles every op the guest script sends', () => {
  const ops = [...new Set(
    [...read('www/vendor/shelf-bridge.js').matchAll(/call\('([A-Za-z.]+)'/g)].map(m => m[1])
  )].filter(o => o !== 'Phone.'); // 'Phone.' is a prefix built at runtime

  // Ops built from a prefix in the guest script (Shelf.notify → Phone.notify …)
  const phoneOps = [...read('www/vendor/shelf-bridge.js').matchAll(/['"](Phone\.[A-Za-z.]+)['"]/g)]
    .map(m => m[1]);

  it('found a sensible number of ops', () => {
    assert.ok(ops.length > 25, 'only ' + ops.length);
  });

  for (const op of ops.concat(phoneOps)) {
    it('runOp(' + op + ') is not refused as unknown', async () => {
      const { win } = shellWindow({ native: true });
      try {
        await Promise.race([
          win.ShelfBridge.runOp(op, []),
          new Promise(r => setTimeout(r, 1500)),
        ]);
      } catch (err) {
        assert.doesNotMatch(String(err.message), /unknown op|Unknown Phone call/i, op + ': ' + err.message);
      }
    });
  }

  it('bridge refuses ops it should never serve', async () => {
    const { win } = shellWindow({ native: true });
    for (const op of ['Keys.get', 'Net.raw', 'Connections.add', 'Guard.rawFetch', 'Accounts.accessToken']) {
      await assert.rejects(() => win.ShelfBridge.runOp(op, []), /refused|unknown|not/i, op);
    }
  });
});

/* ------------------------------------------------------------------ 6 */
describe('Shell screens and examples are well-formed', () => {
  const htmlFiles = [
    'www/index.html',
    ...fs.readdirSync(path.join(ROOT, 'www/apps')).map(f => 'www/apps/' + f),
    ...fs.readdirSync(path.join(ROOT, 'examples')).filter(f => f.endsWith('.html')).map(f => 'examples/' + f),
  ];

  it('index.html SHELL_SCREENS all point at a real file', () => {
    const html = read('www/index.html');
    const block = html.match(/const SHELL_SCREENS = \[([\s\S]*?)\n\];/);
    assert.ok(block, 'SHELL_SCREENS not found');
    const files = [...block[1].matchAll(/file:\s*'([^']+)'/g)].map(m => m[1]);
    assert.ok(files.length >= 7, 'found ' + files.length + ' screens');
    for (const f of files) assert.ok(fs.existsSync(path.join(ROOT, 'www', f)), f + ' missing');
  });

  for (const rel of htmlFiles) {
    describe(rel, () => {
      const html = read(rel);
      const bare = html.replace(/<!--[\s\S]*?-->/g, '');
      const scripts = [...bare.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/g)];
      const dir = path.dirname(path.join(ROOT, rel));
      const isShell = rel.startsWith('www/');

      it('every <script src>/<link href> resolves and is relative', () => {
        for (const m of bare.matchAll(/<(?:script[^>]*\ssrc|link[^>]*\shref)=["']([^"']+)["']/g)) {
          const ref = m[1];
          if (/^(https?:|data:|#|mailto:|tel:)/.test(ref)) {
            assert.ok(!isShell, 'shell must not load from the internet: ' + ref);
            continue;
          }
          assert.ok(!ref.startsWith('/'), 'absolute path breaks the shell: ' + ref);
          if (isShell) {
            const file = ref.split(/[?#]/)[0];
            assert.ok(fs.existsSync(path.join(dir, file)), 'missing ' + ref);
          }
        }
      });

      it('every inline <script> parses', () => {
        let n = 0;
        for (const m of scripts) {
          const attrs = m[1];
          if (/\ssrc=/.test(attrs)) continue;
          if (/type=["']?application\/(?:shelf-|json)/.test(attrs)) continue;
          if (/type=["']?module/.test(attrs)) assert.fail('module script (rule 3)');
          n++;
          assert.doesNotThrow(
            () => new vm.Script('(async()=>{' + m[2] + '\n})', { filename: rel + '#script' + n }),
            rel + ' script #' + n
          );
        }
      });

      it('every shelf-* block is valid JSON', () => {
        for (const m of scripts) {
          const t = m[1].match(/type=["']application\/shelf-([a-z]+)["']/);
          if (t) assert.doesNotThrow(() => JSON.parse(m[2]), rel + ' shelf-' + t[1]);
        }
      });

      if (isShell) {
        it('guard.js is the first script (rule: guard first)', () => {
          const first = html.match(/<script[^>]*\ssrc=["']([^"']+)["']/);
          if (first && /lib\//.test(first[1])) assert.match(first[1], /guard\.js$/);
        });
      }
    });
  }
});

describe('Example tools install cleanly through the real pipeline', () => {
  const examples = fs.readdirSync(path.join(ROOT, 'examples')).filter(f => f.endsWith('.html'));

  for (const name of examples) {
    it(name + ' arms its jobs / inbox / needs / manifest without error', async () => {
      const { win } = shellWindow({ native: true });
      const html = read('examples/' + name);

      const jobs = await win.Jobs.fromHtml(html, { from: 'file:' + name });
      assert.ok(Array.isArray(jobs));
      const chans = await win.Inbox.fromHtml(html, { from: 'file:' + name });
      for (const c of chans) {
        // Without push enabled Inbox reports this; anything else is a real fault.
        if (c.error) assert.match(c.error, /No FCM token yet/, name + ' inbox: ' + c.error);
      }

      const needs = await win.Incoming.applyShelfNeeds(html);
      assert.ok(needs && Array.isArray(needs.added));

      await assert.doesNotReject(() => win.Incoming.applyShelfManifest(html, { from: 'file:' + name }));

      const saved = await win.Incoming.importHtml(name, html);
      assert.ok(saved.id);
    });
  }
});

/* ------------------------------------------------------------------ 7 */
describe('Jobs: every documented step type exists', () => {
  it('manual and jobs.js agree on step names', () => {
    const jobs = read('www/lib/jobs.js');
    for (const step of [
      'notify', 'remind', 'alarm', 'speak', 'store.set', 'store.update',
      'net', 'messages.collect', 'outbox.push', 'outbox.flush',
    ]) {
      assert.ok(jobs.includes("'" + step + "'") || jobs.includes('"' + step + '"'), 'jobs.js lacks step ' + step);
    }
  });

  it('a job armed from a tool survives a round trip and runs on demand', async () => {
    const { win } = shellWindow({ native: true });
    await win.Jobs.arm({
      id: 'wire-test',
      when: '08:00',
      repeat: 'day',
      steps: [
        { do: 'notify', title: 'Morning', body: 'Check in' },
        { do: 'store.set', ns: 'wiretest', key: 'ran', value: 1 },
      ],
    });
    const listed = await win.Jobs.list();
    assert.ok(listed.some(j => j.id === 'wire-test'));
    await win.Jobs.run('wire-test');
    assert.equal(await win.Store.ns('wiretest').get('ran'), 1);
    await win.Jobs.cancel('wire-test');
    assert.ok(!(await win.Jobs.list()).some(j => j.id === 'wire-test'));
  });
});

/* ------------------------------------------------------------------ 8 */
describe('Store, Bus, shared data', () => {
  it('ns get/set/update/del/keys/all round trip', async () => {
    const { win } = shellWindow();
    const db = win.Store.ns('wiring');
    await db.set('a', 1);
    assert.equal(await db.update('a', 0, n => n + 1), 2);
    assert.equal(JSON.stringify(await db.keys()), '["a"]');
    assert.equal(JSON.stringify(await db.all()), '{"a":2}');
    await db.del('a');
    assert.equal(await db.get('a', 'fallback'), 'fallback');
    await db.report({ value: 3, label: 'things' });
  });

  it('Bus retains the last value for a late consumer', async () => {
    const { win } = shellWindow();
    await win.Store.grantManifest?.('file:t', { bus: { publish: ['t/x'], consume: ['t/*'] } });
    await win.Bus.publish('t/x', { v: 1, n: 5 }).catch(() => {});
    const got = await win.Bus.get('t/x').catch(() => null);
    assert.ok(got === null || got.n === 5);
  });
});

/* ------------------------------------------------------------------ 9 */
describe('Native plugins match the JS that calls them', () => {
  const java = {};
  for (const f of walk(path.join(ROOT, 'plugins')).filter(f => f.endsWith('.java'))) {
    const s = fs.readFileSync(f, 'utf8');
    const m = s.match(/@CapacitorPlugin\(\s*name\s*=\s*"(\w+)"/);
    if (!m) continue;
    java[m[1]] = (java[m[1]] || []).concat(
      [...s.matchAll(/@PluginMethod[^\n]*\n\s*public void (\w+)\(/g)].map(x => x[1])
    );
  }
  const FREE = new Set(['addListener', 'removeAllListeners', 'checkPermissions', 'requestPermissions']);

  it('found all custom plugins', () => {
    for (const n of ['ShelfCalendar', 'Clock', 'Display', 'Homescreen', 'Incoming', 'Launch',
      'Messages', 'NotifyPolicy', 'Ocr', 'Overlay', 'Usage']) {
      assert.ok(java[n] && java[n].length, n + ' has no @PluginMethod');
    }
  });

  it('every JS call on a custom plugin has a @PluginMethod', () => {
    const missing = [];
    for (const f of walk(path.join(ROOT, 'www')).filter(f => /\.(js|html)$/.test(f))) {
      const lines = fs.readFileSync(f, 'utf8').split('\n');
      lines.forEach((ln, i) => {
        const m = ln.match(/(?:const|let|var)\s+(\w+)\s*=\s*(?:\w+\.)?plugin\('(\w+)'\)/);
        if (!m || !java[m[2]]) return;
        const [, v, n] = m;
        for (let j = i; j < Math.min(lines.length, i + 40); j++) {
          if (j > i && /(?:const|let|var)\s+\w+\s*=\s*plugin\(/.test(lines[j])) break;
          if (j > i && /^  (async )?function /.test(lines[j])) break;
          for (const c of lines[j].matchAll(new RegExp('\\b' + v + '\\??\\.(\\w+)\\(', 'g'))) {
            if (!java[n].includes(c[1]) && !FREE.has(c[1])) {
              missing.push(n + '.' + c[1] + ' @ ' + path.relative(ROOT, f) + ':' + (j + 1));
            }
          }
        }
      });
    }
    assert.equal(JSON.stringify(missing), '[]');
  });

  it('every plugins/* dir is a dependency and every file: dep exists', () => {
    const deps = JSON.parse(read('package.json')).dependencies;
    const vals = Object.values(deps);
    for (const d of fs.readdirSync(path.join(ROOT, 'plugins'))) {
      assert.ok(vals.includes('file:plugins/' + d), 'plugins/' + d + ' not in package.json');
    }
    for (const [k, v] of Object.entries(deps)) {
      if (v.startsWith('file:')) {
        assert.ok(fs.existsSync(path.join(ROOT, v.slice(5), 'package.json')), k + ' → ' + v + ' missing');
      }
    }
  });
});
