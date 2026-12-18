'use strict';

/**
 * The docs are the product for a builder AI: whatever MANUAL, the prompts, the
 * starter tool and AGENTS.md tell it to call has to exist at runtime.
 *
 *  - HTML-tool docs are checked against the surface a loaded tool really gets
 *    (ToolAPI.lockParent → ToolAPI.seal, the order run.html uses).
 *  - Live-site docs are checked against vendor/shelf-bridge.js.
 */

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { ROOT, baseWindow, loadLibs, installIndexedDB } = require('./helpers/load');

const GLOBALS = [
  'Store', 'Bus', 'Net', 'Keys', 'Accounts', 'Connections', 'Phone', 'Jobs',
  'Inbox', 'Incoming', 'Outbox', 'Hub', 'Shelf', 'Share', 'SERVICES',
];
const REF = new RegExp('\\b(' + GLOBALS.join('|') + ')\\.([A-Za-z_]\\w*)(?:\\.([A-Za-z_]\\w*))?', 'g');

function toolSurface() {
  const win = baseWindow();
  installIndexedDB(win);
  win.SECRETS = {};
  win.Capacitor = { isNativePlatform: () => false, Plugins: {} };
  win.__ShelfAudit = { write() {}, around: async (_e, fn) => fn(), bytes: () => 0 };
  loadLibs(win, [
    'www/lib/store.js', 'www/lib/bus.js', 'www/lib/audit.js', 'www/lib/services.js',
    'www/lib/connections.js', 'www/lib/keys.js', 'www/lib/accounts.js', 'www/lib/net.js',
    'www/lib/phone.js', 'www/lib/jobs.js', 'www/lib/outbox.js', 'www/lib/hub.js',
    'www/lib/inbox.js', 'www/lib/incoming.js', 'www/lib/tool-api.js', 'www/lib/manual.js',
  ]);
  win.__app = 'file:contract.html';
  win.ToolAPI.lockParent();
  win.ToolAPI.shimScript('contract.html');
  const api = win.__shelfHandoff();
  return { win, api };
}

function refsIn(text) {
  const out = new Set();
  let m;
  REF.lastIndex = 0;
  while ((m = REF.exec(text))) out.add(m[1] + '.' + m[2] + (m[3] ? '.' + m[3] : ''));
  return [...out];
}

function resolve(root, ref) {
  const [g, a, b] = ref.split('.');
  let v = root[g];
  if (v == null) return false;
  v = v[a];
  if (v === undefined) return false;
  if (b && (v == null || v[b] === undefined)) return false;
  return true;
}

/** Code fences (```js / ```html) from a markdown file. */
function fences(md) {
  return [...md.matchAll(/```(?:js|javascript|html)\n([\s\S]*?)```/g)].map(m => m[1]);
}

describe('docs name only things a loaded tool can call', () => {
  it('every Global.method in a MANUAL tool entry exists on the sealed tool surface', () => {
    const { win, api } = toolSurface();
    const bad = [];
    for (const e of win.MANUAL) {
      if (e.for === 'live') continue; // bridge-only; checked below
      for (const ref of refsIn(e.call)) {
        if (!resolve(api, ref)) bad.push(e.id + ': ' + ref);
      }
    }
    assert.deepEqual(bad, [], 'MANUAL promises calls a loaded tool does not have:\n' + bad.join('\n'));
  });

  it('the starter tool only uses things a loaded tool has', () => {
    const { api } = toolSurface();
    const html = fs.readFileSync(path.join(ROOT, 'examples/starter.html'), 'utf8');
    const bad = refsIn(html).filter(ref => !resolve(api, ref));
    assert.deepEqual(bad, []);
  });

  it('every example tool only uses calls a loaded tool has (or says why not)', () => {
    const { api } = toolSurface();
    const bad = [];
    for (const f of fs.readdirSync(path.join(ROOT, 'examples')).filter(n => n.endsWith('.html'))) {
      const html = fs.readFileSync(path.join(ROOT, 'examples', f), 'utf8');
      // Hosted-site examples talk to the bridge object, not the tool surface.
      if (/shelf-bridge\.js/.test(html)) continue;
      for (const ref of refsIn(html)) {
        if (ref.startsWith('SERVICES.')) continue;               // ids come from shelf-need at save time
        if (f === 'capability-selftest.html' && ref === 'Phone.secure') continue; // asserts it is absent
        if (f === 'focus-reason.html' && ref === 'Shelf.goBack') continue;        // feature-detected, has a fallback
        if (!resolve(api, ref)) bad.push(f + ': ' + ref);
      }
    }
    assert.deepEqual(bad, [], 'examples call APIs a loaded tool does not have:\n' + bad.join('\n'));
  });

  it('code fences in www/AGENTS.md use only tool-callable APIs', () => {
    const { api } = toolSurface();
    // Fences that show the shell side or a live-site page, not a My files tool.
    const SHELL_OR_LIVE = [
      /Shelf\.(ready|authCredential|isEmbedded|store\(|net\()/, // live bridge
      /SHELF_AI\./,                                              // shell screen code
    ];
    const md = fs.readFileSync(path.join(ROOT, 'www/AGENTS.md'), 'utf8');
    const bad = [];
    for (const block of fences(md)) {
      if (SHELL_OR_LIVE.some(re => re.test(block))) continue;
      for (const ref of refsIn(block)) {
        if (!resolve(api, ref)) bad.push(ref);
      }
    }
    assert.deepEqual(bad, [], 'AGENTS.md examples name APIs a loaded tool does not have');
  });

  it('live-site capability text names only methods the bridge defines', () => {
    const win = baseWindow();
    win.location = { href: 'https://site.example/' };
    win.addEventListener = () => {};
    win.removeEventListener = () => {};
    win.parent = win;
    loadLibs(win, ['www/vendor/shelf-bridge.js', 'www/lib/manual.js']);
    assert.equal(typeof win.Shelf.ready, 'function');
    const text = win.SHELF_AI.capabilityAppendix(true);
    const bad = [];
    const seen = new Set();
    for (const m of text.matchAll(/\bShelf\.([A-Za-z_]\w*)(?:\.([A-Za-z_]\w*))?/g)) {
      seen.add(m[1] + (m[2] ? '.' + m[2] : ''));
    }
    for (const ref of seen) {
      const [a, b] = ref.split('.');
      const v = win.Shelf[a];
      if (v === undefined || (b && (v == null || v[b] === undefined))) bad.push('Shelf.' + ref);
    }
    assert.deepEqual(bad, [], 'live-site capabilities name bridge methods that do not exist');
  });

  it('live-site appendix leaves out My-files-only capabilities and keeps bridge ones', () => {
    const { win } = toolSurface();
    const live = win.SHELF_AI.capabilityAppendix(true);
    const html = win.SHELF_AI.capabilityAppendix(false);
    // Entries flagged live:false must not leak into the live packet (the packet's own
    // header names them in prose on purpose, so check entry titles, not loose words).
    const mine = win.MANUAL.filter(e => e.live === false);
    assert.ok(mine.length > 10, 'expected the My-files-only entries to be flagged');
    for (const e of mine) {
      assert.ok(!live.includes('\n' + e.title + '\n'), 'live appendix leaks: ' + e.id);
      assert.ok(html.includes('\n' + e.title + '\n'), 'tool appendix lost: ' + e.id);
    }
    for (const kept of ['Shelf.authCredential', 'Shelf.notify', 'Shelf.net(', 'Shelf.inboxSubscribe']) {
      assert.ok(live.includes(kept), 'live appendix should mention ' + kept);
    }
    assert.ok(!html.includes('Shelf.authCredential'), 'tool appendix must not offer the bridge-only credential call');
    assert.ok(!live.includes('Phone.isNative'), 'bridge isNative is always false — live text must use embedded');
  });
});

describe('builder prompts are self-contained and current', () => {
  it('SHELF_AI.starterHtml() is exactly examples/starter.html', () => {
    const { win } = toolSurface();
    const file = fs.readFileSync(path.join(ROOT, 'examples/starter.html'), 'utf8').replace(/\n+$/, '');
    assert.equal(win.SHELF_AI.starterHtml(), file);
  });

  it('the HTML-tool prompt carries the runtime facts and the starter', () => {
    const { win } = toolSurface();
    const p = win.SHELF_AI.htmlTool();
    for (const needle of [
      'CSP blocks',
      '<form action>',
      'Store.ns(',
      'try/catch',
      'PLAIN TEXT',
      'JSON only',
      'STARTER',
      "const db = Store.ns('starter')",
      '__shelfBackgroundMode',
    ]) {
      assert.ok(p.includes(needle), 'HTML-tool prompt is missing: ' + needle);
    }
    assert.ok(!/Read www\/AGENTS\.md and follow it exactly/.test(p),
      'a pasted prompt cannot rely on the builder AI reading a repo file');
  });

  it('the live prompt tells the builder how to detect Shelf and what does not cross', () => {
    const { win } = toolSurface();
    const p = win.SHELF_AI.liveWebsite();
    for (const needle of ['info.embedded', 'isNative', 'NOT over the bridge', 'Shelf.authCredential']) {
      assert.ok(p.includes(needle), 'live prompt is missing: ' + needle);
    }
  });

  it('the fix-hang prompt covers the other first-time traps, not only fetch', () => {
    const { win } = toolSurface();
    const p = win.SHELF_AI.fixHang();
    for (const needle of ['localStorage', 'remote <script src>', 'plain text', 'Net.call']) {
      assert.ok(p.includes(needle), 'fix-hang prompt is missing: ' + needle);
    }
  });
});
