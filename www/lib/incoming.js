/* ============================================================
   incoming.js — route opened HTML files and shares from other apps.
   Exposes window.Incoming. Load after store.js and phone.js.

   Tools declare a share handler in HTML (like shelf-job):

     <script type="application/shelf-share">
     { "accept": ["text/plain", "text/*"], "auto": true }
     </script>

   auto: true — open this tool immediately when a matching share arrives.
   accept — mime patterns; default accepts everything.
   ============================================================ */
(function () {
  'use strict';

  const MAX = 2 * 1024 * 1024;

  function appsDb() { return Store.ns('_apps'); }
  function shellDb() { return Store.ns('_shell'); }

  function uid() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }

  function parseShelfShare(html) {
    if (!html) return [];
    const re = /<script[^>]*type=["']application\/shelf-share["'][^>]*>([\s\S]*?)<\/script>/gi;
    const out = [];
    let m;
    while ((m = re.exec(html))) {
      const raw = m[1].trim();
      if (!raw) continue;
      try { out.push(JSON.parse(raw)); } catch (_) {}
    }
    return out;
  }

  function mimeMatches(pattern, mime) {
    const p = String(pattern || '*/*').toLowerCase();
    const m = String(mime || '*/*').toLowerCase();
    if (p === '*/*') return true;
    if (p.endsWith('/*')) return m.startsWith(p.slice(0, -1));
    return p === m;
  }

  function payloadMime(payload) {
    if (payload.mime) return payload.mime;
    if (payload.kind === 'html') return 'text/html';
    return 'text/plain';
  }

  function accepts(spec, payload) {
    const list = spec && spec.accept;
    const patterns = Array.isArray(list) ? list : (list ? [list] : ['*/*']);
    const mime = payloadMime(payload);
    return patterns.some(p => mimeMatches(p, mime));
  }

  async function files() {
    return appsDb().get('files', []);
  }

  /** Same overwrite-by-name rules as My files. */
  async function importHtml(name, html) {
    if (!html || !html.trim()) throw new Error('Nothing to import.');
    if (html.length > MAX) throw new Error('Too large. Keep each tool under about 2 MB.');

    name = name || 'untitled.html';
    const all = await files();
    const now = Date.now();
    let i = all.findIndex(f => f.name === name);
    let id;

    if (i >= 0) {
      id = all[i].id;
      all[i] = { ...all[i], name, html, added: now };
    } else {
      id = uid();
      all.unshift({ id, name, html, added: now });
    }
    await appsDb().set('files', all);

    let jobsArmed = 0;
    try {
      if (window.Jobs) {
        const jobs = await Jobs.fromHtml(html, { from: 'file:' + name });
        jobsArmed = jobs.length;
      }
    } catch (_) {}

    return { id, name, updated: i >= 0, jobsArmed };
  }

  async function findHandlers(payload) {
    const all = await files();
    const handlers = [];
    for (const f of all) {
      const blocks = parseShelfShare(f.html);
      if (!blocks.length) continue;
      for (const spec of blocks) {
        if (accepts(spec, payload)) handlers.push({ file: f, spec });
      }
    }
    return handlers;
  }

  async function stashShare(payload) {
    await shellDb().set('pendingShare', { ...payload, at: Date.now() });
  }

  function runPath(id, { share = false } = {}) {
    let p = 'apps/run.html?id=' + encodeURIComponent(id);
    if (share) p += '&share=1';
    return p;
  }

  async function deliverToTool(id, payload) {
    await stashShare(payload);
    return runPath(id, { share: true });
  }

  async function route(payload) {
    if (!payload || !payload.kind) return null;

    if (payload.kind === 'html' && payload.text) {
      const r = await importHtml(payload.name || 'opened.html', payload.text);
      return runPath(r.id);
    }

    if (payload.kind === 'backup' && payload.text) {
      await shellDb().set('pendingBackup', { text: payload.text, name: payload.name, at: Date.now() });
      return 'index.html?restore=1';
    }

    const handlers = await findHandlers(payload);
    const auto = handlers.filter(h => h.spec && h.spec.auto);
    if (auto.length === 1) return deliverToTool(auto[0].file.id, payload);
    if (handlers.length === 1) return deliverToTool(handlers[0].file.id, payload);

    await shellDb().set('pendingIncoming', { ...payload, at: Date.now() });
    return 'apps/incoming.html';
  }

  async function consumeShare() {
    const share = await shellDb().get('pendingShare', null);
    if (share) await shellDb().del('pendingShare');
    return share;
  }

  async function handlePayload(payload) {
    const path = await route(payload);
    if (!path) return null;
    if (window.Phone && Phone.goShelfPath) Phone.goShelfPath(path);
    else location.href = path.includes('/apps/') && /\/apps\//.test(location.pathname)
      ? '../' + path : path;
    return path;
  }

  function wireNative() {
    const cap = window.Capacitor && Capacitor.Plugins && Capacitor.Plugins.Incoming;
    if (!cap) return;

    (async () => {
      try {
        if (cap.consume) {
          const pending = await cap.consume();
          if (pending && pending.kind) await handlePayload(pending);
        }
      } catch (_) {}
    })();

    if (cap.addListener) {
      try {
        const p = cap.addListener('incoming', ev => {
          if (ev && ev.kind) handlePayload(ev);
        });
        if (p && typeof p.then === 'function') p.catch(() => {});
      } catch (_) {}
    }
  }

  const Incoming = {
    parseShelfShare,
    accepts,
    importHtml,
    findHandlers,
    route,
    deliverToTool,
    consumeShare,
    handlePayload,
  };

  window.Incoming = Incoming;

  try { wireNative(); } catch (_) {}
})();
