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
   ============================================================ */
(function () {
  'use strict';

  const db = () => (Store.__ns || Store.ns)('_jobs');
  const KEY = 'list';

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
      const BR = window.Capacitor && Capacitor.Plugins && Capacitor.Plugins.BackgroundRunner;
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
      if (window.Audit) {
        Audit.write({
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
    if (window.__ShelfAudit || window.Audit) {
      (window.__ShelfAudit || Audit).write({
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
      const BR = window.Capacitor && Capacitor.Plugins && Capacitor.Plugins.BackgroundRunner;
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
    return results;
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
      if (window.Audit) {
        Audit.write({
          kind: 'phone', action: 'job-arm', target: job.id, dir: 'local',
          note: (job.from || '') + ' · next ' + new Date(job.nextRun).toLocaleString(),
        });
      }
      return job;
    },

    async cancel(id) {
      const list = (await all()).filter(j => j.id !== id);
      await saveAll(list);
      if (window.Audit) {
        Audit.write({ kind: 'phone', action: 'job-cancel', target: id, dir: 'local' });
      }
    },

    list: all,
    run,
    runDue,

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
})();
