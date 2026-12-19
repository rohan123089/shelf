/* ============================================================
   jobs.js — scheduled work declared by tools, run by the shell.
   Exposes window.Jobs. Load after store.js, phone.js, net.js, keys.js.

   Tools do NOT keep a WebView alive in the background. They write
   instructions (what + when). Shelf stores them and carries them out:
     · on a background tick (≈ every 15+ minutes while backgrounded)
     · when a scheduled notification fires / is tapped
     · whenever Shelf opens (catch-up)

   Declare in a tool:

     await Jobs.arm({
       id: 'morning-ping',
       when: '08:00',
       repeat: 'day',
       steps: [
         { do: 'notify', title: 'Morning', body: 'Time to check in' },
         { do: 'store.set', ns: 'mytool', key: 'lastPing', value: Date.now() },
       ],
     });

   Or put this in the HTML file itself (loader registers it on save):

     <script type="application/shelf-job">
     { "id": "morning-ping", "when": "08:00", "repeat": "day",
       "steps": [{ "do": "notify", "title": "Morning", "body": "Check in" }] }
     </script>

   Headless re-eval (tool HTML, not a step DSL):

     await Jobs.registerBackgroundTask({
       id: 'weather-check', intervalMinutes: 360, tool: 'grove.html',
     });
     // On wake: window.__shelfBackgroundMode === true
     // Phone.notify when worth saying; then Jobs.backgroundCheckComplete()
   ============================================================ */
(function () {
  'use strict';

  // Captured at load: ToolAPI.lockParent swaps window.Capacitor for a facade
  // so a same-origin tool cannot reach Plugins (CapacitorHttp, SecureStorage, …).
  const CAP0 = window.Capacitor;
  const capNow = () => CAP0 || window.Capacitor;

  function shelfAudit() {
    return window.__ShelfAudit || null;
  }

  // Capture before ToolAPI.lockParent replaces window.Store (sealed Store has no __ns).
  // Prefer __ns (unfenced makeNs). Never close over sealed Store.ns.
  const shellMakeNs =
    window.Store && typeof Store.__ns === 'function' ? Store.__ns : null;
  const shellStore = window.Store || null;
  const shellNs = (name) => {
    if (shellMakeNs) return shellMakeNs(name);
    throw new Error('Jobs: shell Store.__ns is missing — load store.js before jobs.js.');
  };
  const db = () => shellNs('_jobs');
  const appsDb = () => shellNs('_apps');
  const KEY = 'list';
  /** Additive key under `_jobs` — does not touch armed Jobs.arm `list`. */
  const BG_KEY = 'bgTasks';
  const BG_MIN_MINUTES = 15;
  const BG_TIMEOUT_MS = 45000;

  const STEPS = new Set([
    'notify', 'remind', 'alarm', 'speak',
    'store.set', 'store.update',
    'net',
    'messages.collect',
    'outbox.push', 'outbox.flush',
  ]);

  function whenMs(when) {
    if (when == null) return Date.now();
    if (typeof when === 'number') return when;
    if (when instanceof Date) return when.getTime();
    if (typeof when === 'object' && when.everyMinutes != null) {
      const n = Math.max(15, Number(when.everyMinutes) || 15);
      return Date.now() + n * 60 * 1000;
    }
    if (typeof when === 'string' && /^\d{1,2}:\d{2}$/.test(when)) {
      const [h, m] = when.split(':').map(Number);
      const d = new Date();
      d.setHours(h, m, 0, 0);
      if (d.getTime() <= Date.now()) d.setDate(d.getDate() + 1);
      return d.getTime();
    }
    const d = new Date(when);
    if (isNaN(d)) throw new Error('Jobs: cannot read when "' + when + '"');
    return d.getTime();
  }

  function nextAfter(job, from) {
    const t = from || Date.now();
    if (job.everyMinutes) {
      return t + Math.max(15, Number(job.everyMinutes)) * 60 * 1000;
    }
    const rep = job.repeat;
    if (!rep) return null;
    const d = new Date(t);
    if (rep === 'minute') d.setMinutes(d.getMinutes() + 1);
    else if (rep === 'hour') d.setHours(d.getHours() + 1);
    else if (rep === 'day') d.setDate(d.getDate() + 1);
    else if (rep === 'week') d.setDate(d.getDate() + 7);
    else if (rep === 'month') d.setMonth(d.getMonth() + 1);
    else if (rep === 'year') d.setFullYear(d.getFullYear() + 1);
    else return null;
    return d.getTime();
  }

  function normalize(spec) {
    if (!spec || !spec.id) throw new Error('Jobs.arm needs an id.');
    let steps = Array.isArray(spec.steps) ? spec.steps.slice() : [];
    // Convenience used by cook timers: { at, notify: { title, body } }
    if (!steps.length && spec.notify) {
      const n = typeof spec.notify === 'object' ? spec.notify : {};
      steps = [{
        do: 'notify',
        title: n.title || spec.title || 'Shelf',
        body: n.body || (typeof spec.notify === 'string' ? spec.notify : ''),
      }];
    }
    for (const s of steps) {
      if (!s || !STEPS.has(s.do)) {
        throw new Error('Jobs: unknown step "' + (s && s.do) + '". Allowed: ' + [...STEPS].join(', '));
      }
    }
    let everyMinutes = null;
    let when = spec.when != null ? spec.when : spec.at;
    if (when && typeof when === 'object' && when.everyMinutes != null) {
      everyMinutes = Math.max(15, Number(when.everyMinutes) || 15);
      when = null;
    }
    const nextRun = everyMinutes
      ? Date.now() + everyMinutes * 60 * 1000
      : whenMs(when);
    return {
      id: String(spec.id),
      title: spec.title || spec.id,
      from: spec.from || (window.__app || 'tool'),
      when: when || null,
      everyMinutes,
      repeat: spec.repeat || (everyMinutes ? 'interval' : null),
      steps,
      nextRun,
      lastRun: null,
      lastError: null,
      armedAt: Date.now(),
    };
  }

  async function all() {
    return await db().get(KEY, []);
  }

  async function saveAll(list) {
    await db().set(KEY, list);
    await mirror(list);
  }

  /** Keep a copy the background runner can read (CapacitorKV). */
  async function mirror(list) {
    try {
      const BR = (capNow() && capNow().Plugins && capNow().Plugins.BackgroundRunner);
      if (BR && BR.dispatchEvent) {
        await BR.dispatchEvent({
          label: 'com.rohan.shelf.jobs',
          event: 'syncJobs',
          details: { jobs: list },
        });
      }
    } catch (_) { /* runner optional */ }
  }

  async function scheduleWake(job) {
    if (!job.nextRun || !window.Phone || !Phone.remind) return;
    // Reminder notification at nextRun so the OS wakes something.
    // Full steps also run on background tick / app open.
    try {
      const at = new Date(job.nextRun);
      await Phone.remind(job.title || 'Shelf job', at, {
        body: 'Running scheduled work from ' + (job.from || 'a tool'),
      });
    } catch (_) {}
  }

  async function runStep(step) {
    const do_ = step.do;
    if (do_ === 'notify') {
      await Phone.notify(step.title || 'Shelf', step.body || '');
      return;
    }
    if (do_ === 'remind') {
      await Phone.remind(step.title || 'Reminder', step.time || step.when || '20:00', {
        body: step.body || '',
        repeat: step.repeat || null,
      });
      return;
    }
    if (do_ === 'alarm') {
      await Phone.alarm(step.label || step.title || 'Alarm', step.time || step.when || '06:30');
      return;
    }
    if (do_ === 'speak') {
      await Phone.speak(step.text || step.body || '');
      return;
    }
    if (do_ === 'store.set') {
      if (!step.ns || String(step.ns).charAt(0) === '_') {
        throw new Error('Jobs store.set cannot use a shell namespace.');
      }
      const n = Store.ns(step.ns);
      await n.set(step.key, step.value);
      return;
    }
    if (do_ === 'store.update') {
      if (!step.ns || String(step.ns).charAt(0) === '_') {
        throw new Error('Jobs store.update cannot use a shell namespace.');
      }
      const n = Store.ns(step.ns);
      const op = step.op || 'inc';
      await n.update(step.key, step.fallback != null ? step.fallback : 0, v => {
        if (op === 'dec') return (Number(v) || 0) - 1;
        if (op === 'inc') return (Number(v) || 0) + 1;
        if (typeof step.fn === 'string' && step.fn === 'toggle') return !v;
        return step.value != null ? step.value : v;
      });
      return;
    }
    if (do_ === 'net') {
      const r = await Net.call(step.service, step.path || '', {
        method: step.method,
        params: step.params,
        body: step.body,
      });
      if (step.save && step.save.ns && step.save.key) {
        if (String(step.save.ns).charAt(0) === '_') {
          throw new Error('Jobs net save cannot use a shell namespace.');
        }
        await Store.ns(step.save.ns).set(step.save.key, r);
      }
      return r;
    }
    if (do_ === 'messages.collect') {
      if (!step.ns || String(step.ns).charAt(0) === '_') {
        throw new Error('Jobs messages.collect cannot use a shell namespace.');
      }
      const n = Store.ns(step.ns);
      const wmKey = step.watermarkKey || 'smsSinceId';
      const dataKey = step.key || 'smsDelta';
      const sinceId = await n.get(wmKey, null);
      const limit = Math.min(500, Math.max(1, Number(step.limit) || 100));
      const batch = await Phone.messages({ sinceId, limit });
      if (window.Phone && Phone.consumeMessagesDirty) {
        await Phone.consumeMessagesDirty();
      }
      if (!batch.length) return { added: 0 };
      const prev = (await n.get(dataKey, [])) || [];
      const seen = new Set(prev.map(m => m && m.id).filter(Boolean));
      const merged = prev.slice();
      let added = 0;
      let maxId = sinceId != null ? String(sinceId) : null;
      for (const m of batch) {
        if (!m || !m.id) continue;
        if (!seen.has(m.id)) {
          merged.push(m);
          seen.add(m.id);
          added++;
        }
        if (maxId == null || compareSmsId(m.id, maxId) > 0) maxId = String(m.id);
      }
      const maxKeep = Math.min(2000, Math.max(limit, Number(step.maxKeep) || 500));
      const trimmed = merged.length > maxKeep ? merged.slice(merged.length - maxKeep) : merged;
      await n.set(dataKey, trimmed);
      if (maxId != null) await n.set(wmKey, maxId);
      if (shelfAudit()) {
        shelfAudit().write({
          kind: 'phone', action: 'messages-collect', target: step.ns, dir: 'in',
          note: added + ' new',
        });
      }
      return { added, watermark: maxId };
    }
    if (do_ === 'outbox.push') {
      if (!window.Outbox) throw new Error('Outbox is not loaded.');
      const items = Array.isArray(step.items) ? step.items : [];
      return Outbox.push(items, { watermarks: step.watermarks || {} });
    }
    if (do_ === 'outbox.flush') {
      if (!window.Outbox) throw new Error('Outbox is not loaded.');
      return Outbox.flush(step.opts || {});
    }
  }

  /** Numeric SMS _ID compare (string-safe). */
  function compareSmsId(a, b) {
    const na = Number(a);
    const nb = Number(b);
    if (!isNaN(na) && !isNaN(nb)) return na - nb;
    return String(a).localeCompare(String(b), undefined, { numeric: true });
  }

  async function run(id, { reason, skipNotify } = {}) {
    const list = await all();
    const job = list.find(j => j.id === id);
    if (!job) throw new Error('No job "' + id + '".');
    if (shelfAudit()) {
      shelfAudit().write({
        kind: 'phone', action: 'job-run', target: id, dir: 'local',
        note: (reason || 'manual') + ' · ' + (job.from || ''),
      });
    }
    try {
      for (const step of job.steps || []) {
        if (skipNotify && step.do === 'notify') continue;
        await runStep(step);
      }
      job.lastRun = Date.now();
      job.lastError = null;
      job.pendingFull = false;
      job.nextRun = nextAfter(job, job.lastRun);
      if (!job.nextRun && !job.repeat && !job.everyMinutes) {
        // one-shot — remove
        await saveAll(list.filter(j => j.id !== id));
        return { ok: true, removed: true };
      }
      await saveAll(list);
      if (job.nextRun) await scheduleWake(job);
      return { ok: true, nextRun: job.nextRun };
    } catch (err) {
      job.lastError = (err && err.message) || String(err);
      job.lastRun = Date.now();
      job.nextRun = nextAfter(job, Date.now()) || job.nextRun;
      await saveAll(list);
      throw err;
    }
  }

  /** Merge schedule advances from the background runner into Store. */
  async function mergeFromBg() {
    try {
      const BR = (capNow() && capNow().Plugins && capNow().Plugins.BackgroundRunner);
      if (!BR || !BR.dispatchEvent) return;
      const out = await BR.dispatchEvent({
        label: 'com.rohan.shelf.jobs',
        event: 'pullJobs',
        details: {},
      });
      const bg = (out && out.jobs) || (out && out.result && out.result.jobs) || [];
      if (!Array.isArray(bg) || !bg.length) return;
      const list = await all();
      let changed = false;
      for (const b of bg) {
        if (!b || !b.id) continue;
        const j = list.find(x => x.id === b.id);
        if (!j) continue;
        if (b.pendingFull) {
          j.pendingFull = true;
          if (b.lastRun) j.lastRun = b.lastRun;
          if (b.nextRun != null) j.nextRun = b.nextRun;
          changed = true;
        }
      }
      if (changed) await saveAll(list);
    } catch (_) { /* runner optional */ }
  }

  async function runDue() {
    await mergeFromBg();
    const list = await all();
    const now = Date.now();
    const due = list.filter(j =>
      (j.nextRun && j.nextRun <= now) || j.pendingFull
    );
    const results = [];
    for (const j of due) {
      try {
        // Bg tick may already have notified — only finish store/net/etc.
        const skipNotify = !!j.pendingFull;
        results.push({
          id: j.id,
          ...(await run(j.id, { reason: j.pendingFull ? 'catch-up' : 'due', skipNotify })),
        });
      } catch (err) {
        results.push({ id: j.id, ok: false, error: err.message });
      }
    }
    try {
      const bg = await runDueBackgroundTasks();
      for (const r of bg) results.push(r);
    } catch (_) { /* headless wake is best-effort */ }
    return results;
  }

  /* ---------- Background tasks (headless tool HTML) ---------- */

  async function allBg() {
    return await db().get(BG_KEY, []);
  }

  async function saveBg(list) {
    await db().set(BG_KEY, list);
    await mirrorBg(list);
  }

  async function mirrorBg(list) {
    try {
      const BR = (capNow() && capNow().Plugins && capNow().Plugins.BackgroundRunner);
      if (BR && BR.dispatchEvent) {
        await BR.dispatchEvent({
          label: 'com.rohan.shelf.jobs',
          event: 'syncBgTasks',
          details: { bgTasks: list },
        });
      }
    } catch (_) { /* runner optional */ }
  }

  /** Merge pendingWake / advanced nextRun from the background runner. */
  async function mergeBgFromRunner() {
    try {
      const BR = (capNow() && capNow().Plugins && capNow().Plugins.BackgroundRunner);
      if (!BR || !BR.dispatchEvent) return;
      const out = await BR.dispatchEvent({
        label: 'com.rohan.shelf.jobs',
        event: 'pullBgTasks',
        details: {},
      });
      const bg = (out && out.bgTasks) || (out && out.result && out.result.bgTasks) || [];
      if (!Array.isArray(bg) || !bg.length) return;
      const list = await allBg();
      let changed = false;
      for (const b of bg) {
        if (!b || !b.id) continue;
        const t = list.find(x => x.id === b.id);
        if (!t) continue;
        if (b.pendingWake) {
          t.pendingWake = true;
          if (b.lastTick) t.lastTick = b.lastTick;
          if (b.nextRun != null) t.nextRun = b.nextRun;
          changed = true;
        }
      }
      if (changed) await saveBg(list);
    } catch (_) { /* runner optional */ }
  }

  function toolHintFromApp() {
    const a = window.__app;
    if (typeof a === 'string' && a.indexOf('file:') === 0) return a.slice(5);
    return null;
  }

  async function resolveToolApp(tool) {
    let hint = tool != null && String(tool).trim() ? String(tool).trim() : toolHintFromApp();
    if (!hint) {
      throw new Error(
        'Jobs.registerBackgroundTask needs a tool (My files name or id), ' +
        'or call it from an open loaded tool.'
      );
    }
    // Grants / wake targets use file:name; My files rows use id or name.
    const bare = hint.indexOf('file:') === 0 ? hint.slice(5) : hint;
    const files = await appsDb().get('files', []);
    const app = (files || []).find(f =>
      f && (f.id === hint || f.name === hint || f.id === bare || f.name === bare ||
        ('file:' + (f.name || '')) === hint || ('file:' + (f.id || '')) === hint)
    );
    if (!app) {
      throw new Error('No My files tool matching "' + hint + '". Add the HTML under My files first.');
    }
    if (app.type === 'hosted') {
      throw new Error('Background tasks need a local HTML tool, not a live site.');
    }
    if (!app.html) {
      throw new Error('Tool "' + (app.name || hint) + '" has no HTML to wake.');
    }
    return app;
  }

  function nextBgRun(intervalMinutes, from) {
    const n = Math.max(BG_MIN_MINUTES, Number(intervalMinutes) || BG_MIN_MINUTES);
    return (from || Date.now()) + n * 60 * 1000;
  }

  async function scheduleBgWake(task) {
    if (!task.nextRun || !window.Phone || !Phone.remind) return;
    try {
      const at = new Date(task.nextRun);
      await Phone.remind(task.title || task.id || 'Shelf check', at, {
        body: 'Background check for ' + (task.toolName || task.toolId || 'a tool'),
      });
    } catch (_) {}
  }

  function shellLibHref(file) {
    try {
      const path = String(location.pathname || location.href || '');
      if (/\/apps\//.test(path) || /apps\/[^/?#]+\.html/i.test(path)) {
        return '../lib/' + file;
      }
    } catch (_) {}
    return 'lib/' + file;
  }

  let activeWake = null;
  let wakePumpRunning = false;

  function finishWake(wake, result) {
    if (!wake || activeWake !== wake) return;
    activeWake = null;
    try { clearTimeout(wake.timer); } catch (_) {}
    try {
      if (wake.iframe && wake.iframe.parentNode) {
        wake.iframe.parentNode.removeChild(wake.iframe);
      }
    } catch (_) {}
    wake.iframe = null;
    try { if (wake.rpc) wake.rpc.stop(); } catch (_) {}
    wake.rpc = null;
    if (typeof wake.unlock === 'function') {
      try { wake.unlock(); } catch (_) {}
    }
    wake.unlock = null;
    try { wake.resolve(result); } catch (_) {}
  }

  /**
   * Called from headless tool HTML when the check is done.
   * Tears down the hidden iframe; safe no-op if nothing is waking.
   */
  function backgroundCheckComplete() {
    if (!activeWake) return;
    finishWake(activeWake, { ok: true, reason: 'complete' });
  }

  function auditBg(id, ok, note) {
    if (shelfAudit()) {
      shelfAudit().write({
        kind: 'jobs',
        action: 'background',
        target: id,
        dir: 'local',
        ok: ok !== false,
        note: (note || '').slice(0, 160),
      });
    }
  }

  async function wakeOne(task) {
    if (!window.ToolAPI || !ToolAPI.shimScript) {
      auditBg(task.id, false, 'ToolAPI missing');
      return { ok: false, error: 'ToolAPI is not loaded.' };
    }
    if (typeof document === 'undefined' || !document.body) {
      auditBg(task.id, false, 'no document');
      return { ok: false, error: 'No document for headless wake.' };
    }

    const app = await resolveToolApp(task.toolId || task.toolName);
    // Read before lockParent: after it, Store no longer opens shell namespaces.
    const isolated = !!(window.ToolRPC && ToolRPC.enabled && await ToolRPC.enabled());
    const prevApp = window.__app;
    window.__app = 'file:' + app.name;

    let unlock = null;
    try {
      if (ToolAPI.lockParent) {
        const u = ToolAPI.lockParent();
        if (typeof u === 'function') unlock = u;
      }
    } catch (_) { unlock = null; }

    // Isolated mode (opt-in): the tool runs in a sandboxed opaque-origin frame
    // and talks to the sealed API over postMessage. See tool-rpc.js.
    const shim = isolated ? '' : ToolAPI.shimScript(app.name, {
      background: true,
      wake: task.wake || null,
    });
    const guard = '<script src="' + shellLibHref('guard.js') + '"><\/script>';
    const csp = ToolAPI.cspMeta ? ToolAPI.cspMeta() : '';
    const css =
      '<link rel="stylesheet" href="' + shellLibHref('shell.css') + '">' +
      '<style>html,body{margin:0!important;padding:0!important;}</style>';

    const iframe = document.createElement('iframe');
    iframe.setAttribute('title', 'Shelf background');
    iframe.setAttribute('aria-hidden', 'true');
    iframe.style.cssText =
      'position:fixed;width:1px;height:1px;opacity:0;pointer-events:none;' +
      'left:-9999px;bottom:0;border:0;';

    let srcdoc = null;
    let rpc = null;
    if (isolated) {
      iframe.setAttribute('sandbox', ToolRPC.SANDBOX);
      ToolAPI.shimScript(app.name); // arms the one-shot handoff of this tool's sealed API
      const api = window.__shelfHandoff();
      const [guardJs, cssText] = await Promise.all([
        ToolRPC.fetchText(shellLibHref('guard.js')),
        ToolRPC.fetchText(shellLibHref('shell.css')),
      ]);
      srcdoc = ToolRPC.isolatedDoc({
        shape: ToolRPC.describe(api),
        app: 'file:' + app.name,
        background: true,
        wake: task.wake || null,
        guardJs,
        css: cssText,
        html: app.html || '',
      });
      rpc = ToolRPC.attach(window, iframe, api);
    } else {
      srcdoc = csp + shim + guard + css + (app.html || '');
    }

    let result;
    try {
      result = await new Promise((resolve) => {
        const wake = {
          id: task.id,
          iframe,
          unlock,
          rpc,
          timer: null,
          resolve,
        };
        activeWake = wake;
        wake.timer = setTimeout(() => {
          finishWake(wake, { ok: false, reason: 'timeout' });
        }, BG_TIMEOUT_MS);

        try {
          document.body.appendChild(iframe);
          iframe.srcdoc = srcdoc;
        } catch (err) {
          finishWake(wake, {
            ok: false,
            reason: 'error',
            error: (err && err.message) || String(err),
          });
        }
      });
    } finally {
      try { window.__app = prevApp; } catch (_) {}
      // If finishWake never ran (should not happen), unlock.
      if (activeWake && activeWake.id === task.id) {
        finishWake(activeWake, { ok: false, reason: 'error' });
      }
    }

    auditBg(
      task.id,
      result && result.ok,
      (result && result.reason) || (result && result.error) || ''
    );
    return result || { ok: false, reason: 'error' };
  }

  async function runDueBackgroundTasks() {
    await mergeBgFromRunner();
    const list = await allBg();
    const now = Date.now();
    const due = list.filter(t =>
      (t.nextRun && t.nextRun <= now) || t.pendingWake
    );
    const results = [];
    for (const t of due) {
      let outcome;
      try {
        outcome = await wakeOne(t);
      } catch (err) {
        outcome = { ok: false, error: (err && err.message) || String(err) };
        auditBg(t.id, false, outcome.error);
      }
      let fresh = await allBg();
      if (t.oneShot) {
        fresh = fresh.filter(x => x.id !== t.id);
        await saveBg(fresh);
      } else {
        const cur = fresh.find(x => x.id === t.id);
        if (cur) {
          cur.lastRun = Date.now();
          cur.lastError = outcome && outcome.ok ? null : ((outcome && (outcome.error || outcome.reason)) || 'fail');
          cur.pendingWake = false;
          cur.nextRun = nextBgRun(cur.intervalMinutes, cur.lastRun);
          cur.wake = null;
          await saveBg(fresh);
          await scheduleBgWake(cur);
        }
      }
      results.push({
        id: t.id,
        background: true,
        ok: !!(outcome && outcome.ok),
        reason: outcome && outcome.reason,
        error: outcome && outcome.error,
        nextRun: t.oneShot ? null : (fresh.find(x => x.id === t.id) || {}).nextRun,
      });
    }
    return results;
  }

  /**
   * After Bus.publish / Store.publish: headless-wake tools that opted in
   * (manifest bus.wake / wake). Does not name tools — only grant matches.
   * Runs immediately if Shelf's UI document is alive; else pendingWake until open.
   */
  async function wakeConsumers({ type, topic, channel, from } = {}) {
    if (!shellStore || !shellStore.findWakeTargets) return [];
    const targets = await shellStore.findWakeTargets({
      busTopic: type === 'bus' ? topic : null,
      sharedChannel: type === 'shared' ? channel : null,
      fromApp: from,
    });
    if (!targets.length) return [];

    const list = await allBg();
    const queued = [];
    for (const t of targets) {
      const id = 'wake:' + t.toolId;
      const wake = {
        type: type || 'bus',
        topic: topic || null,
        channel: channel || null,
        from: from || null,
        at: Date.now(),
      };
      const i = list.findIndex(x => x.id === id);
      if (i >= 0) {
        list[i].pendingWake = true;
        list[i].nextRun = Date.now();
        list[i].wake = wake;
        list[i].oneShot = true;
        list[i].toolId = t.toolId;
        list[i].toolName = t.toolName;
      } else {
        list.push({
          id,
          title: 'wake ' + (t.toolName || t.toolId),
          toolId: t.toolId,
          toolName: t.toolName,
          intervalMinutes: BG_MIN_MINUTES,
          nextRun: Date.now(),
          lastRun: null,
          lastError: null,
          pendingWake: true,
          oneShot: true,
          wake,
          from: from || 'bus',
          registeredAt: Date.now(),
        });
      }
      queued.push(t.toolId);
      auditBg(id, true, 'queue · ' + (type || '') + ' · ' + (topic || channel || ''));
    }
    await saveBg(list);

    if (typeof document !== 'undefined' && document.body) {
      pumpWakes();
    }
    return queued;
  }

  function pumpWakes() {
    if (wakePumpRunning) return;
    wakePumpRunning = true;
    Promise.resolve()
      .then(() => runDueBackgroundTasks())
      .catch(() => {})
      .then(() => { wakePumpRunning = false; });
  }

  const Jobs = {
    /**
     * Mark jobs that include a given step (or all jobs) for catch-up on next runDue.
     * Used when SMS arrives while Shelf is backgrounded / foregrounded.
     */
    async markPending({ step } = {}) {
      const list = await all();
      let changed = false;
      for (const j of list) {
        const steps = j.steps || [];
        const match = !step || steps.some(s => s && s.do === step);
        if (match) {
          j.pendingFull = true;
          changed = true;
        }
      }
      if (changed) await saveAll(list);
      return changed;
    },

    /** Register or replace a job. The HTML / tool owns what and when. */
    async arm(spec) {
      const job = normalize(spec);
      const list = await all();
      const i = list.findIndex(j => j.id === job.id);
      if (i >= 0) list[i] = job;
      else list.push(job);
      await saveAll(list);
      await scheduleWake(job);
      if (shelfAudit()) {
        shelfAudit().write({
          kind: 'phone', action: 'job-arm', target: job.id, dir: 'local',
          note: (job.from || '') + ' · next ' + new Date(job.nextRun).toLocaleString(),
        });
      }
      return job;
    },

    async cancel(id) {
      const list = (await all()).filter(j => j.id !== id);
      await saveAll(list);
      if (shelfAudit()) {
        shelfAudit().write({ kind: 'phone', action: 'job-cancel', target: id, dir: 'local' });
      }
    },

    list: all,
    run,
    runDue,

    /**
     * Register a periodic headless wake of a My files tool's HTML.
     * Does not change Jobs.arm entries. Interval floor ~15 minutes.
     */
    async registerBackgroundTask(spec) {
      if (!spec || !spec.id) throw new Error('Jobs.registerBackgroundTask needs an id.');
      const intervalMinutes = Math.max(
        BG_MIN_MINUTES,
        Number(spec.intervalMinutes != null ? spec.intervalMinutes : spec.everyMinutes) || BG_MIN_MINUTES
      );
      const app = await resolveToolApp(spec.tool);
      const task = {
        id: String(spec.id),
        title: spec.title || spec.id,
        toolId: app.id,
        toolName: app.name,
        intervalMinutes,
        nextRun: nextBgRun(intervalMinutes),
        lastRun: null,
        lastError: null,
        pendingWake: false,
        from: spec.from || (window.__app || 'tool'),
        registeredAt: Date.now(),
      };
      const list = await allBg();
      const i = list.findIndex(t => t.id === task.id);
      if (i >= 0) list[i] = task;
      else list.push(task);
      await saveBg(list);
      await scheduleBgWake(task);
      auditBg(task.id, true, 'register · ' + (task.toolName || '') + ' · every ' + intervalMinutes + 'm');
      return task;
    },

    async cancelBackgroundTask(id) {
      const list = (await allBg()).filter(t => t.id !== id);
      await saveBg(list);
      if (activeWake && activeWake.id === id) {
        finishWake(activeWake, { ok: false, reason: 'cancelled' });
      }
      auditBg(id, true, 'cancel');
    },

    backgroundCheckComplete,

    /** After Bus/Store.publish — wake tools with matching wake grants (headless). */
    wakeConsumers,

    /** Test / shell: run due headless wakes now. */
    runDueBackgroundTasks,

    listBackgroundTasks: allBg,

    /** Pull <script type="application/shelf-job"> blocks out of HTML and arm them. */
    async fromHtml(html, { from } = {}) {
      if (!html) return [];
      const re = /<script[^>]*type=["']application\/shelf-job["'][^>]*>([\s\S]*?)<\/script>/gi;
      const armed = [];
      let m;
      while ((m = re.exec(html))) {
        const raw = m[1].trim();
        if (!raw) continue;
        const spec = JSON.parse(raw);
        if (from && !spec.from) spec.from = from;
        armed.push(await Jobs.arm(spec));
      }
      return armed;
    },
  };

  window.Jobs = Jobs;
  // Let Store/Bus wake tools on publish even while ToolAPI has sealed window.Jobs.
  if (shellStore && typeof shellStore.__setWakeHandler === 'function') {
    shellStore.__setWakeHandler(wakeConsumers);
  }
})();
