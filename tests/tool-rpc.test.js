'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { baseWindow, loadLibs } = require('./helpers/load');

function load() {
  const win = baseWindow();
  loadLibs(win, ['www/lib/tool-rpc.js']);
  return win.ToolRPC;
}

/** A sealed-api stand-in plus a host and guest wired through queued channels. */
function rig(extra) {
  const R = load();
  const log = [];
  const subs = [];
  const api = Object.assign({
    Phone: {
      isNative: true,
      copy: async (t) => { log.push(['copy', t]); return { ok: true, n: String(t).length }; },
      boom: async () => { const e = new Error('nope'); e.code = 'permission_denied'; throw e; },
      onThing: (fn) => { subs.push(fn); const off = () => { subs.splice(subs.indexOf(fn), 1); log.push(['off']); }; return off; },
      metresBetween: () => 'host-version',
      deep: { a: { b: { c: async () => 'deep' } } },
    },
    Store: {
      ns: (name) => {
        log.push(['ns', name]);
        if (String(name).charAt(0) === '_') throw new Error('Tools cannot use shell namespaces.');
        return { get: async (k, f) => { log.push(['get', name, k]); return f === undefined ? null : f; },
                 set: async (k, v) => { log.push(['set', name, k, v]); return v; },
                 secret: async () => 'x' };
      },
    },
    Bus: { on: (n, fn) => { subs.push(fn); return () => { subs.splice(subs.indexOf(fn), 1); log.push(['bus-off']); }; } },
    Net: { call: async () => 1, services: () => ['a', 'b'], has: (id) => id === 'a' },
    Guard: { hosts: () => ['h.example'] },
    SERVICES: { svc: { base: 'https://x', builtinKey: 'AIzaSECRET', name: 'S' } },
    Keys: { has: async () => true },
  }, extra || {});
  const toGuest = [];
  const toHost = [];
  const host = R.createHost(api, m => toGuest.push(m));
  const shape = R.describe(api);
  const guest = R.createGuest(m => toHost.push(m), shape);
  async function pump() {
    for (let i = 0; i < 20; i++) {
      await new Promise(r => setImmediate(r));
      while (toHost.length) await host.handle(toHost.shift());
      while (toGuest.length) guest.handle(toGuest.shift());
    }
  }
  return { R, api: guest.api, host, guest, log, subs, pump, toHost, toGuest, shape };
}

describe('ToolRPC: calls', () => {
  it('round-trips a call and its result', async () => {
    const r = rig();
    const p = r.api.Phone.copy('hello');
    await r.pump();
    assert.equal(JSON.stringify(await p), '{"ok":true,"n":5}');
    assert.equal(JSON.stringify(r.log), '[["copy","hello"]]');
  });

  it('carries errors with message and code', async () => {
    const r = rig();
    const p = r.api.Phone.boom();
    p.catch(() => {});
    await r.pump();
    await assert.rejects(() => p, e => e.message === 'nope' && e.code === 'permission_denied');
  });

  it('reaches nested paths and copies plain values', async () => {
    const r = rig();
    assert.equal(r.api.Phone.isNative, true);
    const p = r.api.Phone.deep.a.b.c();
    await r.pump();
    assert.equal(await p, 'deep');
  });

  it('keeps pure helpers synchronous on the guest', () => {
    const r = rig();
    assert.equal(r.api.Phone.metresBetween({ lat: 0, lng: 0 }, { lat: 0, lng: 0 }), 0);
    assert.equal(JSON.stringify(r.api.Net.services()), '["a","b"]');
    assert.equal(r.api.Net.has('a'), true);
    assert.equal(r.api.Net.has('zzz'), false);
    assert.equal(JSON.stringify(r.api.Guard.hosts()), '["h.example"]');
  });
});

describe('ToolRPC: the host refuses anything it did not expose', () => {
  async function hostReply(r, msg) {
    const out = [];
    const host = r.R.createHost(r.apiObj, m => out.push(m));
    await host.handle(msg);
    return out[0];
  }

  it('rejects prototype tricks, unknown paths and non-functions', async () => {
    const r = rig();
    r.apiObj = {
      Phone: { copy: async () => 'ok', isNative: true },
    };
    for (const path of [
      ['__proto__', 'constructor'], ['Phone', '__proto__'], ['Phone', 'constructor', 'constructor'],
      ['Phone', 'toString'], ['Phone', 'hasOwnProperty'], ['Nope', 'x'], ['Phone', 'isNative'],
      [], ['Phone', 'copy', 'call'], ['a', 'b', 'c', 'd', 'e', 'f'], [5], ['Phone', {}],
    ]) {
      const m = await hostReply(r, { t: 'call', id: 1, path, args: [] });
      assert.equal(m.ok, false, JSON.stringify(path));
    }
    const ok = await hostReply(r, { t: 'call', id: 2, path: ['Phone', 'copy'], args: [] });
    assert.equal(ok.ok, true);
  });

  it('ignores malformed messages', async () => {
    const r = rig();
    for (const m of [null, 5, 'x', {}, { t: 'zzz' }, { t: 'call' }, { t: 'call', id: 1 }, { t: 'fn', id: 1, fn: 99 }]) {
      await r.host.handle(m);
    }
    assert.ok(true);
  });

  it('Store.ns only lets listed db methods through', async () => {
    const r = rig();
    r.apiObjForNs = { Store: { ns: () => ({ get: async () => 1, secret: async () => 'x' }) } };
    const out = [];
    const host = r.R.createHost(r.apiObjForNs, m => out.push(m));
    for (const path of [['Store', 'ns', 'secret'], ['Store', 'ns'], ['Store', 'ns', 'get', 'x']]) {
      await host.handle({ t: 'call', id: 1, path, args: ['mine'] });
    }
    assert.equal(out.every(m => m.ok === false), true);
    assert.equal(out.length, 3);
  });
});

describe('ToolRPC: callbacks and subscriptions', () => {
  it('Bus.on returns an off that works before and after the host answers', async () => {
    const r = rig();
    const seen = [];
    const off = r.api.Bus.on('x', v => seen.push(v));
    assert.equal(typeof off, 'function');
    await r.pump();
    assert.equal(r.subs.length, 1);
    r.subs[0]({ n: 1 });          // host fires the callback
    await r.pump();
    assert.equal(JSON.stringify(seen), '[{"n":1}]');
    off();
    await r.pump();
    assert.equal(r.subs.length, 0);
    assert.ok(r.log.some(l => l[0] === 'bus-off'));
  });

  it('off() called immediately still cancels the subscription', async () => {
    const r = rig();
    const off = r.api.Bus.on('x', () => {});
    off();
    await r.pump();
    assert.equal(r.subs.length, 0);
  });

  it('the subscription can be awaited for its handle', async () => {
    const r = rig();
    const p = r.api.Phone.onThing(() => {});
    const handle = p.then ? new Promise(res => { p.then(res); r.pump(); }) : null;
    const h = await handle;
    assert.equal(typeof h, 'function');
  });

  it('a result handle works once and then is gone', async () => {
    const r = rig();
    const off = r.api.Phone.onThing(() => {});
    await r.pump();
    off(); await r.pump();
    off(); await r.pump();
    assert.equal(r.log.filter(l => l[0] === 'off').length, 1);
  });

  it('caps live callbacks so a tool cannot grow host memory forever', async () => {
    const r = rig();
    let thrown = 0;
    for (let i = 0; i < 700; i++) {
      try { r.api.Bus.on('x', () => {}); } catch (_) { thrown++; }
    }
    assert.ok(thrown > 0);
  });
});

describe('ToolRPC: Store.ns on the guest', () => {
  it('returns a db object synchronously; calls go to the host', async () => {
    const r = rig();
    const db = r.api.Store.ns('todo');
    assert.equal(typeof db.get, 'function');
    const p = db.set('k', { a: 1 });
    await r.pump();
    await p;
    assert.ok(r.log.some(l => l[0] === 'set' && l[1] === 'todo'));
    const g = db.get('k', 7);
    await r.pump();
    assert.equal(await g, 7);
  });

  it('throws at once for shell namespaces and bad names', () => {
    const r = rig();
    for (const n of ['_apps', '', 'a:b', 5, null]) assert.throws(() => r.api.Store.ns(n), /namespace|Namespace/i);
  });

  it('update runs on the guest as get, fn, set', async () => {
    const r = rig();
    const db = r.api.Store.ns('c');
    const p = db.update('n', 0, v => v + 1);
    await r.pump();
    await p;
    assert.ok(r.log.some(l => l[0] === 'set' && l[2] === 'n' && l[3] === 1));
  });
});

describe('ToolRPC: what the guest is told', () => {
  it('SERVICES is a copy with builtinKey removed', () => {
    const r = rig();
    assert.equal(JSON.stringify(r.shape).includes('AIzaSECRET'), false);
    assert.equal(r.api.SERVICES.svc.name, 'S');
    assert.equal(r.api.SERVICES.svc.builtinKey, undefined);
  });

  it('guestScript is one inline script with no </script> breakout', () => {
    const R = load();
    const html = R.guestScript({ tree: {}, services: [], hosts: [] }, { app: 'file:a</script><b>.html' });
    assert.equal((html.match(/<\/script>/g) || []).length, 1);
    assert.ok(html.startsWith('<script>'));
  });

  it('isolatedDoc inlines guard + css and carries a no-network CSP', () => {
    const R = load();
    const doc = R.isolatedDoc({
      shape: { tree: {}, services: [], hosts: [] }, app: 'file:a.html',
      guardJs: 'var G=1;</script><img src=x>', css: 'a{}</style><b>', html: '<p>tool</p>',
    });
    assert.match(doc, /connect-src 'none'/);
    assert.match(doc, /<p>tool<\/p>/);
    assert.equal(doc.includes('</script><img'), false);
    assert.equal(doc.includes('</style><b>'), false);
    assert.equal(doc.includes('src="../lib'), false);
    assert.equal(R.SANDBOX.includes('allow-same-origin'), false);
    assert.match(R.SANDBOX, /allow-scripts/);
  });
});

describe('ToolRPC.attach: only the tool frame is heard', () => {
  it('accepts messages from the frame window and nothing else', async () => {
    const R = load();
    const sent = [];
    const frameWin = { postMessage: (m, o) => sent.push([m, o]) };
    const frame = { contentWindow: frameWin };
    const listeners = [];
    const win = { addEventListener: (t, f) => listeners.push(f), removeEventListener() {} };
    const calls = [];
    R.attach(win, frame, { Phone: { copy: async (x) => { calls.push(x); return 1; } } });
    const fire = (source, data) => listeners[0]({ source, data });
    fire({}, { t: 'call', id: 1, path: ['Phone', 'copy'], args: ['evil'] });
    fire(null, { t: 'call', id: 2, path: ['Phone', 'copy'], args: ['evil'] });
    fire(win, { t: 'call', id: 3, path: ['Phone', 'copy'], args: ['evil'] });
    await new Promise(r => setImmediate(r));
    assert.equal(calls.length, 0);
    fire(frameWin, { t: 'call', id: 4, path: ['Phone', 'copy'], args: ['good'] });
    await new Promise(r => setImmediate(r));
    assert.equal(JSON.stringify(calls), '["good"]');
    assert.equal(sent.length, 1);
    assert.equal(sent[0][1], '*'); // an opaque-origin frame can only be addressed with *
  });

  it('stop() removes the listener', () => {
    const R = load();
    let removed = 0;
    const win = { addEventListener() {}, removeEventListener() { removed++; } };
    R.attach(win, { contentWindow: {} }, {}).stop();
    assert.equal(removed, 1);
  });
});

describe('ToolRPC wiring in the runners', () => {
  const fs = require('fs');
  const path = require('path');
  const read = f => fs.readFileSync(path.resolve(__dirname, '..', f), 'utf8');

  it('run.html and jobs.js set the sandbox attribute from ToolRPC.SANDBOX', () => {
    for (const f of ['www/apps/run.html', 'www/lib/jobs.js']) {
      const s = read(f);
      assert.match(s, /setAttribute\('sandbox', ToolRPC\.SANDBOX\)/, f);
      assert.equal(/allow-same-origin/.test(s), false, f);
    }
  });

  it('the flag is read before the parent is locked', () => {
    const run = read('www/apps/run.html');
    assert.ok(run.indexOf('await ToolRPC.enabled()') < run.indexOf('ToolAPI.lockParent()'));
    const jobs = read('www/lib/jobs.js');
    assert.ok(jobs.indexOf('await ToolRPC.enabled()') < jobs.indexOf('ToolAPI.lockParent()'));
  });

  it('is off unless the shell flag is exactly true', async () => {
    const R = load();
    const win = baseWindow();
    loadLibs(win, ['www/lib/tool-rpc.js']);
    win.Store = { ns: () => ({ get: async () => 'yes' }) };
    assert.equal(await win.ToolRPC.enabled(), false);
    win.Store = { ns: () => ({ get: async () => true }) };
    assert.equal(await win.ToolRPC.enabled(), true);
    win.Store = { ns: () => { throw new Error('fenced'); } };
    assert.equal(await win.ToolRPC.enabled(), false);
    assert.ok(R);
  });
});

describe('examples/github-pull.html in sandbox mode', () => {
  const fs = require('fs');
  const path = require('path');
  const html = fs.readFileSync(path.resolve(__dirname, '../examples/github-pull.html'), 'utf8');

  it('uses no shell namespace and awaits the parser', () => {
    assert.equal(/_apps/.test(html), false);
    assert.match(html, /await Incoming\.parseShelfSource\(/);
  });

  it('its parse call works when the parser is async over messages', async () => {
    const win = baseWindow();
    loadLibs(win, ['www/lib/incoming.js', 'www/lib/tool-rpc.js']);
    const R = win.ToolRPC;
    const api = { Incoming: { parseShelfSource: win.Incoming.parseShelfSource, pullGithub: async s => ({ name: s.path, updated: true }) } };
    const toGuest = [], toHost = [];
    const host = R.createHost(api, m => toGuest.push(m));
    const guest = R.createGuest(m => toHost.push(m), R.describe(api));
    const pump = async () => { for (let i = 0; i < 10; i++) { await new Promise(r => setImmediate(r)); while (toHost.length) await host.handle(toHost.shift()); while (toGuest.length) guest.handle(toGuest.shift()); } };
    const doc = html.replace('owner/your-tools', 'me/tools');
    const p = guest.api.Incoming.parseShelfSource(doc);
    await pump();
    const src = await p;
    assert.equal(src.owner, 'me');
    const q = guest.api.Incoming.pullGithub(src);
    await pump();
    assert.equal((await q).updated, true);
  });
});
