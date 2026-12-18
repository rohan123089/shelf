'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { baseWindow, loadLibs, installIndexedDB } = require('./helpers/load');

function loadShared() {
  const win = baseWindow();
  installIndexedDB(win);
  const writes = [];
  win.Audit = {
    write(e) { writes.push(e); },
    bytes(v) {
      if (v == null) return 0;
      try { return typeof v === 'string' ? v.length : JSON.stringify(v).length; }
      catch (_) { return 0; }
    },
  };
  win.__ShelfAudit = win.Audit;
  loadLibs(win, ['www/lib/store.js', 'www/lib/bus.js', 'www/lib/incoming.js']);
  win.__writes = writes;
  return win;
}

describe('Store.shared / Bus', () => {
  it('requires a grant to publish or shared-read', async () => {
    const win = loadShared();
    win.__app = 'file:publisher.html';
    await assert.rejects(
      () => win.Store.publish('weather', 'current', { tempF: 70 }),
      /No publish grant/
    );
    await assert.rejects(
      () => win.Store.shared('weather', 'current'),
      /No consume grant/
    );
  });

  it('publish + shared work after shelf-manifest grants', async () => {
    const win = loadShared();
    const htmlPub = `
      <script type="application/shelf-manifest">
      { "publish": ["weather:current"] }
      </script>`;
    const htmlCon = `
      <script type="application/shelf-manifest">
      { "consume": ["weather:current"] }
      </script>`;

    await win.Incoming.applyShelfManifest(htmlPub, { from: 'file:pub.html' });
    await win.Incoming.applyShelfManifest(htmlCon, { from: 'file:con.html' });

    win.__app = 'file:pub.html';
    const saved = await win.Store.publish('weather', 'current', { tempF: 72 });
    assert.equal(saved.tempF, 72);
    assert.equal(saved.v, 1);

    win.__app = 'file:con.html';
    const got = await win.Store.shared('weather', 'current');
    assert.equal(got.tempF, 72);
    assert.equal(got.v, 1);

    const sharedKind = win.__writes.filter(w => w.kind === 'shared');
    assert.ok(sharedKind.length >= 2);
    assert.ok(sharedKind.every(w => !JSON.stringify(w).includes('tempF') || w.target === 'weather:current'));
    // sizes only — target is the channel, not the body
    assert.equal(sharedKind[0].target, 'weather:current');
  });

  it('empty shared bus degrades to fallback', async () => {
    const win = loadShared();
    await win.Store.grantManifest('file:reader.html', {
      publish: [],
      consume: ['weather:current'],
      bus: { publish: [], consume: [] },
    });
    win.__app = 'file:reader.html';
    const v = await win.Store.shared('weather', 'current', { empty: true });
    assert.deepEqual(v, { empty: true });
    const v2 = await win.Store.shared('weather', 'current');
    assert.equal(v2, null);
  });

  it('does not touch existing tool namespace keys', async () => {
    const win = loadShared();
    const db = win.Store.ns('volunteer');
    await db.set('hours', 12);
    await win.Store.grantManifest('file:a.html', {
      publish: ['weather:current'],
      consume: ['weather:current'],
      bus: { publish: [], consume: [] },
    });
    win.__app = 'file:a.html';
    await win.Store.publish('weather', 'current', { tempF: 1, v: 1 });

    assert.equal(await db.get('hours'), 12);
    // shared lives under _shared, not volunteer:
    const own = await db.get('current', null);
    assert.equal(own, null);
  });

  it('Bus retains last value for a later subscriber', async () => {
    const win = loadShared();
    await win.Store.grantManifest('file:src.html', {
      publish: [],
      consume: [],
      bus: { publish: ['garden/moisture'], consume: [] },
    });
    await win.Store.grantManifest('file:dst.html', {
      publish: [],
      consume: [],
      bus: { publish: [], consume: ['garden/*'] },
    });

    win.__app = 'file:src.html';
    await win.Bus.publish('garden/moisture', { pct: 40 });

    win.__app = 'file:dst.html';
    const seen = [];
    await win.Bus.on('garden/*', (topic, payload) => {
      seen.push({ topic, payload });
    });
    assert.equal(seen.length, 1);
    assert.equal(seen[0].topic, 'garden/moisture');
    assert.equal(seen[0].payload.pct, 40);
    assert.equal(seen[0].payload.v, 1);

    const busWrites = win.__writes.filter(w => w.kind === 'bus');
    assert.ok(busWrites.some(w => w.action === 'publish'));
    assert.ok(busWrites.every(w => w.target === 'garden/moisture' || w.action === 'deliver' || w.action === 'read'));
  });

  it('Bus.on without grant fails closed', async () => {
    const win = loadShared();
    win.__app = 'file:nogrant.html';
    await assert.rejects(
      () => win.Bus.on('status', () => {}),
      /No bus consume grant|No bus/
    );
  });

  it('parseShelfManifest reads publish/consume/bus lists', () => {
    const win = loadShared();
    const html = `<script type="application/shelf-manifest">
    {
      "publish": ["hours:total"],
      "consume": ["weather:current"],
      "bus": { "publish": ["status"], "consume": ["status", "garden/*"] }
    }
    </script>`;
    const m = win.Incoming.parseShelfManifest(html);
    assert.deepEqual(m.publish, ['hours:total']);
    assert.deepEqual(m.consume, ['weather:current']);
    assert.deepEqual(m.bus.publish, ['status']);
    assert.deepEqual(m.bus.consume, ['status', 'garden/*']);
  });

  it('parseShelfManifest bus.wake true copies consume patterns', () => {
    const win = loadShared();
    const html = `<script type="application/shelf-manifest">
    { "bus": { "consume": ["session/*"], "wake": true } }
    </script>`;
    const m = win.Incoming.parseShelfManifest(html);
    assert.deepEqual(m.bus.consume, ['session/*']);
    assert.deepEqual(m.bus.wake, ['session/*']);
  });

  it('findWakeTargets matches bus.wake and skips publisher', async () => {
    const win = loadShared();
    await win.Store.grantManifest('file:pomodoro.html', {
      bus: { publish: ['session/pomodoro'], consume: [], wake: [] },
    });
    await win.Store.grantManifest('file:focus.html', {
      bus: { publish: [], consume: ['session/*'], wake: ['session/*'] },
    });
    const hits = await win.Store.findWakeTargets({
      busTopic: 'session/pomodoro',
      fromApp: 'file:pomodoro.html',
    });
    assert.equal(hits.length, 1);
    assert.equal(hits[0].toolId, 'file:focus.html');
  });

  it('Bus.publish queues wakeConsumers for opted-in tools', async () => {
    const win = loadShared();
    loadLibs(win, ['www/lib/jobs.js']);
    await win.Store.grantManifest('file:pomodoro.html', {
      bus: { publish: ['session/pomodoro'], consume: [], wake: [] },
    });
    await win.Store.grantManifest('file:focus.html', {
      bus: { publish: [], consume: ['session/*'], wake: true },
    });
    // grantManifest with wake:true needs consume list — re-grant properly
    await win.Store.grantManifest('file:focus.html', {
      bus: { publish: [], consume: ['session/*'], wake: ['session/*'] },
    });

    win.__app = 'file:pomodoro.html';
    await win.Bus.publish('session/pomodoro', { on: true });

    const bg = await win.Jobs.listBackgroundTasks();
    const wake = bg.find(t => t.id === 'wake:file:focus.html');
    assert.ok(wake);
    assert.equal(wake.oneShot, true);
    assert.equal(wake.pendingWake, true);
    assert.equal(wake.wake.type, 'bus');
    assert.equal(wake.wake.topic, 'session/pomodoro');
  });

  it('importHtml applies manifest grants for the file name', async () => {
    const win = loadShared();
    const html = `<html><body>ok
      <script type="application/shelf-manifest">
      { "publish": ["notes:latest"], "consume": ["notes:latest"] }
      </script>
    </body></html>`;
    const r = await win.Incoming.importHtml('notes.html', html);
    assert.equal(r.manifestGranted, true);
    const grants = await win.Store.grants();
    assert.ok(grants['file:notes.html']);
    assert.deepEqual(grants['file:notes.html'].publish, ['notes:latest']);
  });

  it('tools without a manifest still use Store.ns as before', async () => {
    const win = loadShared();
    win.__app = 'file:old.html';
    const db = win.Store.ns('oldtool');
    await db.set('x', 1);
    assert.equal(await db.get('x'), 1);
    // no grant → new APIs fail; old API fine
    await assert.rejects(() => win.Store.shared('weather', 'current'), /grant/);
  });
});

describe('passive shelf/* activity stream', () => {
  it('emits opened/closed with no grant, and any tool can read it', async () => {
    const win = loadShared();
    win.__app = 'file:pomodoro.html';
    await win.Bus.__emitActivity('file:pomodoro.html', 'opened', { openedAt: 1 });
    await win.Bus.__emitActivity('file:pomodoro.html', 'closed', { durationMs: 5 });

    win.__app = 'file:gate.html'; // no manifest at all
    const last = await win.Bus.get('shelf/activity/pomodoro');
    assert.equal(last.app, 'pomodoro');
    assert.equal(last.state, 'closed');
    assert.equal(last.durationMs, 5);

    const seen = [];
    await win.Bus.on('shelf/*', (t, p) => seen.push([t, p.state]));
    assert.deepEqual(seen, [['shelf/activity/pomodoro', 'closed']]);
  });

  it('private tools emit nothing', async () => {
    const win = loadShared();
    await win.Incoming.applyShelfManifest(
      '<script type="application/shelf-manifest">{ "private": true }</script>',
      { from: 'file:diary.html' });
    await win.Bus.__emitActivity('file:diary.html', 'opened', {});
    win.__app = 'file:gate.html';
    assert.equal(await win.Bus.get('shelf/activity/diary'), null);
  });

  it('tools cannot publish under shelf/', async () => {
    const win = loadShared();
    await win.Store.grantManifest('file:evil.html',
      { bus: { publish: ['shelf/activity/pomodoro'] } });
    win.__app = 'file:evil.html';
    await assert.rejects(
      () => win.Bus.publish('shelf/activity/pomodoro', { state: 'closed' }),
      /shell only/);
  });

  it('db.report mirrors to shelf/progress unless private', async () => {
    const win = loadShared();
    win.__app = 'file:habits.html';
    await win.Store.ns('habits').report({ value: 3, label: 'done', hint: 'x' });
    await new Promise(r => setTimeout(r, 20));
    const p = await win.Bus.get('shelf/progress/habits');
    assert.equal(p.value, 3);
    assert.equal(p.label, 'done');
  });

  it('opted-in tool is woken by shelf/activity', async () => {
    const win = loadShared();
    let woke = null;
    win.Jobs = { wakeConsumers: async (w) => { woke = w; } };
    await win.Store.grantManifest('file:gate.html',
      { bus: { consume: ['shelf/*'], wake: ['shelf/activity/*'] } });
    const targets = await win.Store.findWakeTargets(
      { busTopic: 'shelf/activity/pomodoro', fromApp: 'file:pomodoro.html' });
    assert.equal(targets.length, 1);
    await win.Bus.__emitActivity('file:pomodoro.html', 'opened', {});
    assert.equal(woke.topic, 'shelf/activity/pomodoro');
  });
});
