/* ============================================================
   incoming.js — route opened HTML files and shares from other apps.
   Exposes window.Incoming. Load after store.js, phone.js, and net.js.

   Tools declare a share handler in HTML (like shelf-job):

     <script type="application/shelf-share">
     { "accept": ["text/plain", "text/*"], "auto": true }
     </script>

   auto: true — open this tool immediately when a matching share arrives.
   accept — mime patterns; default accepts everything.

   Tools (or My files) can pull HTML from GitHub or any https page:

     <script type="application/shelf-source">
     { "repo": "owner/name", "path": "tools/foo.html", "ref": "main" }
     </script>

     <script type="application/shelf-source">
     { "url": "https://example.com/tools/foo.html" }
     </script>

   A tool that needs a custom API declares it (Shelf adds the connection when
   you save the file under My files — you still paste any key under Connect):

     <script type="application/shelf-need">
     { "id": "canvas", "label": "Canvas",
       "base": "https://school.instructure.com/api/v1",
       "auth": { "in": "header", "name": "Authorization", "prefix": "Bearer " },
       "help": "Canvas → Account → New Access Token" }
     </script>

   A tool can get a home-screen widget by declaring one. It shows the tool's
   db.report() (set "ns" to the Store namespace) or whatever it passes to
   Phone.widgetSet; tapping it opens the tool:

     <script type="application/shelf-widget">
     { "label": "Volunteer", "ns": "volunteer" }
     </script>

     await Incoming.pullGithub('https://github.com/owner/name/blob/main/tools/foo.html');
     await Incoming.pullHttp('https://example.com/tools/foo.html');
     await Incoming.pullSource(urlOrSource);
   ============================================================ */
(function () {
  'use strict';

  // Captured at load: ToolAPI.lockParent swaps window.Capacitor for a facade
  // so a same-origin tool cannot reach Plugins (CapacitorHttp, SecureStorage, …).
  const CAP0 = window.Capacitor;
  const capNow = () => CAP0 || window.Capacitor;

  const MAX = 2 * 1024 * 1024;
  // Capture before ToolAPI hides the raw shell adapter from same-origin tools.
  const netRaw = window.__ShelfNetRaw || (window.Net && Net.raw);
  // Same reason: a loaded tool seals window.Phone, the shell must keep its own door.
  const launcher = window.__ShelfLauncher || null;

  // Capture before ToolAPI.lockParent swaps window.Store for the fenced tool copy.
  const shellMakeNs = window.Store && typeof Store.__ns === 'function' ? Store.__ns : null;
  const shellNs = name => (shellMakeNs || window.Store.__ns || window.Store.ns)(name);
  function appsDb() { return shellNs('_apps'); }
  function shellDb() { return shellNs('_shell'); }
  const shellStore = window.Store;

  function uid() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }

  function parseScriptBlocks(html, type) {
    if (!html) return [];
    const re = new RegExp(
      '<script[^>]*type=["\']' + type.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '["\'][^>]*>([\\s\\S]*?)<\\/script>',
      'gi'
    );
    const out = [];
    let m;
    while ((m = re.exec(html))) {
      const raw = m[1].trim();
      if (!raw) continue;
      try { out.push(JSON.parse(raw)); } catch (_) {}
    }
    return out;
  }

  function parseShelfShare(html) {
    return parseScriptBlocks(html, 'application/shelf-share');
  }

  /**
   * application/shelf-widget → { label, ns } or null. `{}` is enough.
   * label: shown on the widget (defaults to the tool name).
   * ns: Store namespace whose db.report() the widget mirrors automatically.
   */
  function parseShelfWidget(html) {
    const blocks = parseScriptBlocks(html, 'application/shelf-widget');
    if (!blocks.length) return null;
    const raw = blocks[0];
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const label = String(raw.label || '').trim().slice(0, 40);
    const ns = String(raw.ns || '').trim().toLowerCase();
    return { label, ns: /^[a-z0-9_-]+$/.test(ns) && ns.charAt(0) !== '_' ? ns : '' };
  }

  /** First application/shelf-source block, normalized, or null. */
  function parseShelfSource(html) {
    const blocks = parseScriptBlocks(html, 'application/shelf-source');
    if (!blocks.length) return null;
    return normalizeSource(blocks[0]);
  }

  /**
   * Connections this HTML file asks Shelf to open.
   * Accepts one object, an array, or several script blocks.
   * Tools never call Connections.add — My files applies these on save.
   */
  function parseShelfNeed(html) {
    const blocks = parseScriptBlocks(html, 'application/shelf-need');
    const out = [];
    for (const block of blocks) {
      const list = Array.isArray(block) ? block : [block];
      for (const raw of list) {
        if (!raw || typeof raw !== 'object') continue;
        const id = String(raw.id || '').trim();
        const label = String(raw.label || id || '').trim();
        const base = String(raw.base || '').trim();
        if (!id || !base) continue;
        const auth = raw.auth && typeof raw.auth === 'object'
          ? raw.auth
          : { in: 'none' };
        const need = {
          id,
          label: label || id,
          base,
          auth,
        };
        if (raw.test) need.test = raw.test;
        if (raw.help) need.help = String(raw.help);
        if (raw.hint) need.hint = String(raw.hint);
        if (raw.headers) need.headers = raw.headers;
        out.push(need);
      }
    }
    return out;
  }

  /**
   * How this tool's tile looks on the home screen. Presentation only:
   * short plain strings, validated here, never rendered as HTML.
   *   { "icon": "⏱", "color": "#C45C26", "title": "Focus", "note": "Pomodoro" }
   */
  function normalizeTile(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const clip = (v, n) => Array.from(String(v == null ? '' : v).replace(/[\u0000-\u001f<>]/g, '').trim()).slice(0, n).join('');
    const tile = {};
    const icon = clip(raw.icon, 3);
    if (icon) tile.icon = icon;
    const c = String(raw.color || '').trim();
    if (/^#[0-9a-f]{6}$/i.test(c)) tile.color = c.toUpperCase();
    else if (/^#[0-9a-f]{3}$/i.test(c)) tile.color = ('#' + c.slice(1).split('').map(x => x + x).join('')).toUpperCase();
    const title = clip(raw.title, 28);
    if (title) tile.title = title;
    const note = clip(raw.note, 24);
    if (note) tile.note = note;
    return Object.keys(tile).length ? tile : null;
  }

  function parseShelfTile(html) {
    const blocks = parseScriptBlocks(html, 'application/shelf-tile');
    return blocks.length ? normalizeTile(blocks[0]) : null;
  }

  /**
   * A live site sets its own tile through the bridge (Shelf.tile). The bridge
   * only passes the id of the site it is bound to, so a site can style only
   * its own box.
   */
  async function setTile(id, raw) {
    const tile = normalizeTile(raw);
    const all = await files();
    const i = all.findIndex(f => f.id === id);
    if (i < 0) throw new Error('That site is not in My files.');
    if (JSON.stringify(all[i].tile || null) !== JSON.stringify(tile)) {
      if (tile) all[i].tile = tile; else delete all[i].tile;
      await appsDb().set('files', all);
    }
    return tile;
  }

  /**
   * Cross-tool doors this HTML asks Shelf to open.
   * publish / consume — Store.publish / Store.shared channels ("ns:key").
   * bus.publish / bus.consume — Bus topics (and patterns like "garden/*").
   */
  const KNOWN_POWERS = ['overlayPanel', 'control', 'settings', 'overlay', 'launch', 'notifyPolicy', 'usage'];

  function parseShelfManifest(html) {
    const blocks = parseScriptBlocks(html, 'application/shelf-manifest');
    if (!blocks.length) return null;
    const raw = blocks[0];
    if (!raw || typeof raw !== 'object') return null;
    const publish = Array.isArray(raw.publish)
      ? raw.publish.map(s => String(s).trim()).filter(Boolean)
      : [];
    const consume = Array.isArray(raw.consume)
      ? raw.consume.map(s => String(s).trim()).filter(Boolean)
      : [];
    const busRaw = raw.bus && typeof raw.bus === 'object' ? raw.bus : {};
    const busPublish = Array.isArray(busRaw.publish)
      ? busRaw.publish.map(s => String(s).trim()).filter(Boolean)
      : [];
    const busConsume = Array.isArray(busRaw.consume)
      ? busRaw.consume.map(s => String(s).trim()).filter(Boolean)
      : [];
    // Opt-in headless wake when someone publishes a matching bus topic / shared channel.
    // bus.wake: true → wake on all bus.consume patterns; or string[] of patterns.
    // wake / sharedWake: true → all consume channels; or string[] of "ns:key".
    let busWake = [];
    if (busRaw.wake === true) busWake = busConsume.slice();
    else if (Array.isArray(busRaw.wake)) {
      busWake = busRaw.wake.map(s => String(s).trim()).filter(Boolean);
    }
    let sharedWake = [];
    if (raw.wake === true || raw.sharedWake === true) sharedWake = consume.slice();
    else if (Array.isArray(raw.wake)) {
      sharedWake = raw.wake.map(s => String(s).trim()).filter(Boolean);
    } else if (Array.isArray(raw.sharedWake)) {
      sharedWake = raw.sharedWake.map(s => String(s).trim()).filter(Boolean);
    }
    const isPrivate = raw.private === true;
    const powers = Array.isArray(raw.powers)
      ? raw.powers.map(s => String(s).trim()).filter(p => KNOWN_POWERS.indexOf(p) >= 0)
      : [];
    if (!isPrivate && !publish.length && !consume.length && !busPublish.length && !busConsume.length &&
        !busWake.length && !sharedWake.length && !powers.length) {
      return null;
    }
    return {
      powers,
      publish,
      consume,
      bus: { publish: busPublish, consume: busConsume, wake: busWake },
      wake: sharedWake,
      private: isPrivate,
    };
  }

  /**
   * Record grants from shelf-manifest when a file is saved under My files.
   * Existing tools with no manifest keep working — this is additive only.
   */
  async function applyShelfManifest(html, { from, confirmPowers } = {}) {
    const manifest = parseShelfManifest(html);
    if (!manifest) return null;
    if (!shellStore || !shellStore.grantManifest) return null;
    const toolId = from || (window.__app ? String(window.__app) : '');
    if (!toolId) return null;

    // Powers are declared by the file but granted by the person: anything the
    // tool did not already hold is put to the confirm hook (My files). With no
    // hook (background pulls, tests) a new power is simply not granted.
    const requested = manifest.powers || [];
    let approved = [];
    if (requested.length) {
      let held = [];
      try {
        const prev = (await shellStore.grants())[toolId];
        held = (prev && Array.isArray(prev.powers)) ? prev.powers : [];
      } catch (_) {}
      approved = requested.filter(p => held.indexOf(p) >= 0);
      const fresh = requested.filter(p => held.indexOf(p) < 0);
      const confirm = confirmPowers || powerConfirm;
      if (fresh.length && typeof confirm === 'function') {
        let ok = false;
        try { ok = !!(await confirm(String(toolId).replace(/^file:/, ''), fresh)); } catch (_) {}
        if (ok) approved = approved.concat(fresh);
      }
    }
    return shellStore.grantManifest(toolId, Object.assign({}, manifest, { powers: approved }));
  }

  /** Shell screens (My files) set this; never exposed to tools. fn(toolName, powers) → bool. */
  let powerConfirm = null;
  function setPowerConfirm(fn) { powerConfirm = typeof fn === 'function' ? fn : null; }

  /**
   * Add any shelf-need connections that are not already present.
   * Never overwrites a built-in service. Skips ids the user already added.
   */
  async function applyShelfNeeds(html) {
    const needs = parseShelfNeed(html);
    if (!needs.length || !window.Connections) {
      return { added: [], skipped: [], missingKey: [] };
    }
    await Connections.ready;
    const added = [];
    const skipped = [];
    const missingKey = [];
    for (const need of needs) {
      const existing = (window.SERVICES || {})[need.id];
      if (existing) {
        skipped.push(need.id);
        const auth = need.auth || { in: 'none' };
        if (auth.in !== 'none' && window.Keys && !(await Keys.has(need.id))) {
          missingKey.push(need.id);
        }
        continue;
      }
      try {
        await Connections.add({
          id: need.id,
          label: need.label,
          base: need.base,
          auth: need.auth || { in: 'none' },
          test: need.test,
          help: need.help || '',
          hint: need.hint || '',
          headers: need.headers,
        });
        added.push(need.id);
        const auth = need.auth || { in: 'none' };
        if (auth.in !== 'none') missingKey.push(need.id);
      } catch (err) {
        skipped.push(need.id);
      }
    }
    return { added, skipped, missingKey };
  }

  function normalizeSource(raw) {
    if (!raw || typeof raw !== 'object') return null;

    if (raw.kind === 'http' && raw.url) {
      try { return parseHttpUrl(raw.url); } catch (_) { return null; }
    }

    if (raw.url) {
      try { return parseGithubUrl(raw.url); } catch (_) {
        try { return parseHttpUrl(raw.url); } catch (_) { return null; }
      }
    }

    let owner = raw.owner;
    let repo = raw.repo;
    if (!owner && typeof raw.repo === 'string' && raw.repo.includes('/')) {
      const parts = raw.repo.split('/');
      owner = parts[0];
      repo = parts[1];
    }
    const path = String(raw.path || '').replace(/^\/+/, '');
    if (!owner || !repo || !path) return null;
    return {
      kind: 'github',
      owner: String(owner),
      repo: String(repo),
      path,
      ref: String(raw.ref || raw.branch || 'main'),
    };
  }

  /**
   * Parse a GitHub file URL or short form owner/repo:path[@ref].
   * Accepts blob/raw/raw.githubusercontent.com links.
   */
  function parseGithubUrl(input) {
    const s = String(input || '').trim();
    if (!s) throw new Error('Paste a GitHub file URL.');

    let m = s.match(
      /^https?:\/\/raw\.githubusercontent\.com\/([^/]+)\/([^/]+)\/([^/]+)\/(.+?)\/?$/i
    );
    if (m) return { kind: 'github', owner: m[1], repo: m[2], ref: m[3], path: m[4] };

    m = s.match(
      /^https?:\/\/(?:www\.)?github\.com\/([^/]+)\/([^/]+)\/(?:blob|raw)\/([^/]+)\/(.+?)\/?$/i
    );
    if (m) return { kind: 'github', owner: m[1], repo: m[2], ref: m[3], path: m[4] };

    m = s.match(/^([^/\s]+)\/([^/\s@:]+)(?:@([^:\s]+))?:(.+)$/);
    if (m) {
      return {
        kind: 'github',
        owner: m[1],
        repo: m[2],
        ref: m[3] || 'main',
        path: m[4].replace(/^\/+/, ''),
      };
    }

    throw new Error(
      'Need a GitHub file link (…/blob/main/file.html) or owner/repo:path/file.html.'
    );
  }

  /** Full https URL for a hosted HTML tool. */
  function parseHttpUrl(input) {
    const s = String(input || '').trim();
    if (!s) throw new Error('Paste an https link to an HTML page.');
    let u;
    try { u = new URL(s); } catch (_) {
      throw new Error('That does not look like a URL.');
    }
    if (u.protocol !== 'https:') {
      throw new Error('Only https links. http sends the page in the clear.');
    }
    return { kind: 'http', url: u.href, host: u.host };
  }

  function looksLikeGithubUrl(s) {
    return /github\.com\//i.test(s) || /raw\.githubusercontent\.com\//i.test(s) ||
      /^[^/\s]+\/[^/\s@:]+(?:@[^:\s]+)?:.+$/.test(String(s || '').trim());
  }

  function decodeGithubContent(content) {
    const b64 = String(content || '').replace(/\s/g, '');
    const bin = atob(b64);
    if (typeof TextDecoder === 'undefined') return bin;
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder('utf-8').decode(bytes);
  }

  function encodeGithubPath(path) {
    return String(path)
      .split('/')
      .filter(Boolean)
      .map(encodeURIComponent)
      .join('/');
  }

  /** So relative css/js on the hosted page resolve to that site. */
  function withBaseHref(html, pageUrl) {
    if (!html || /<base\s/i.test(html)) return html;
    try {
      const u = new URL(pageUrl);
      const dir = u.href.replace(/[^/]*$/, '');
      const tag = '<base href="' + dir.replace(/"/g, '&quot;') + '">';
      if (/<head[^>]*>/i.test(html)) return html.replace(/<head[^>]*>/i, m => m + '\n' + tag);
      return tag + '\n' + html;
    } catch (_) {
      return html;
    }
  }

  /**
   * Open the page's origin in Guard so relative assets can load.
   * User-visible on Connections; same rules as adding a host there.
   */
  async function ensureOriginConnection(pageUrl) {
    if (!window.Connections) return null;
    await Connections.ready;
    let u;
    try { u = new URL(pageUrl); } catch (_) { return null; }
    const host = u.host;
    const known = Connections.all().some(c => {
      try { return new URL(c.base).host === host; } catch (_) { return false; }
    });
    if (known) return null;

    let id = 'site-' + host.replace(/[^a-z0-9]+/gi, '-').replace(/^-+|-+$/g, '').toLowerCase();
    if (!id || id === 'site-') id = 'site-host';
    id = id.slice(0, 48);
    const base = u.origin;
    try {
      await Connections.add({
        id,
        label: host,
        base,
        auth: { in: 'none' },
        auto: true,
        help: 'Added when you pulled a hosted page into My files, so that site can load its own files.',
      });
      return id;
    } catch (err) {
      if (/already/i.test(err.message || '')) return null;
      try {
        await Connections.add({
          id: id + '-' + Date.now().toString(36).slice(-4),
          label: host,
          base,
          auth: { in: 'none' },
          auto: true,
          help: 'Added when you pulled a hosted page into My files.',
        });
      } catch (_) {}
      return null;
    }
  }

  /**
   * Fetch one file via the github service. Returns { html, name, source, sha }.
   * Private repos need Connect → GitHub (or a baked-in update token).
   */
  async function fetchGithubFile(source) {
    const src = typeof source === 'string' ? parseGithubUrl(source) : normalizeSource(source);
    if (!src || src.kind === 'http' || !src.owner) {
      throw new Error('GitHub source needs owner, repo, and path.');
    }
    if (!window.Net) throw new Error('Net did not load.');

    const data = await Net.call(
      'github',
      `/repos/${encodeURIComponent(src.owner)}/${encodeURIComponent(src.repo)}/contents/${encodeGithubPath(src.path)}`,
      { params: { ref: src.ref || 'main' } }
    );

    if (Array.isArray(data)) {
      throw new Error('That path is a folder. Point at one .html file.');
    }
    if (!data || data.type !== 'file') {
      throw new Error('Not a file on GitHub.');
    }
    if (!data.content) {
      throw new Error('File is too large to pull this way (about 1 MB max). Keep the tool smaller.');
    }

    const html = decodeGithubContent(data.content);
    const name =
      (data.name && /\.html?/i.test(data.name) && data.name) ||
      src.path.split('/').pop() ||
      'tool.html';

    return {
      html,
      name,
      source: { kind: 'github', owner: src.owner, repo: src.repo, path: src.path, ref: src.ref || 'main' },
      sha: data.sha || null,
    };
  }

  /** Fetch a hosted HTML page (https). Uses Net.raw so CORS does not apply on the phone. */
  async function fetchHttpFile(source) {
    const src = typeof source === 'string' ? parseHttpUrl(source) : normalizeSource(source);
    if (!src || src.kind !== 'http') throw new Error('Need an https link to an HTML page.');
    if (!window.Net) throw new Error('Net did not load.');

    const run = () => netRaw(src.url, { method: 'GET' });
    const data = window.Audit && Audit.around
      ? await Audit.around({
          kind: 'net', action: 'get', target: 'url ' + src.host, dir: 'in',
        }, run)
      : await run();

    let html = data;
    if (html && typeof html === 'object') {
      throw new Error('That link returned data, not an HTML page. Point at a .html file.');
    }
    html = String(html == null ? '' : html);
    if (!html.trim()) throw new Error('That page was empty.');
    if (html.length > MAX) throw new Error('Too large. Keep each tool under about 2 MB.');

    html = withBaseHref(html, src.url);
    await ensureOriginConnection(src.url);

    let name = 'hosted.html';
    try {
      const path = new URL(src.url).pathname;
      const base = path.split('/').filter(Boolean).pop() || '';
      if (/\.html?/i.test(base)) name = base;
      else if (base) name = base.replace(/[^\w.-]+/g, '-') + '.html';
    } catch (_) {}

    return {
      html,
      name,
      source: { kind: 'http', url: src.url, host: src.host },
    };
  }

  /** Fetch from GitHub and save into My files (same overwrite-by-name rules). */
  async function pullGithub(source, { id } = {}) {
    const file = await fetchGithubFile(source);
    return importHtml(file.name, file.html, { id, source: file.source });
  }

  /** Fetch a hosted https page and save into My files. */
  async function pullHttp(source, { id } = {}) {
    const file = await fetchHttpFile(source);
    return importHtml(file.name, file.html, { id, source: file.source });
  }

  /** GitHub file, https page, or shelf-source object. */
  async function pullSource(source, opts) {
    if (typeof source === 'string') {
      if (looksLikeGithubUrl(source)) return pullGithub(source, opts);
      return pullHttp(source, opts);
    }
    const src = normalizeSource(source);
    if (!src) throw new Error('Need a GitHub source or an https link.');
    if (src.kind === 'http') return pullHttp(src, opts);
    return pullGithub(src, opts);
  }

  /** Repos the signed-in GitHub user can see (needs Connect → GitHub). */
  async function listGithubRepos({ perPage = 30 } = {}) {
    if (!window.Accounts || !(await Accounts.has('github'))) {
      throw new Error('Sign in with GitHub under Connect first.');
    }
    const data = await Net.call('github', '/user/repos', {
      params: { sort: 'updated', per_page: perPage, affiliation: 'owner,collaborator,organization_member' },
    });
    if (!Array.isArray(data)) throw new Error('Could not list GitHub repos.');
    return data.map(r => ({
      fullName: r.full_name,
      name: r.name,
      private: !!r.private,
      defaultBranch: r.default_branch || 'main',
      owner: r.owner && r.owner.login,
    }));
  }

  /**
   * List .html files under a path in a repo (Contents API).
   * path '' = repo root. Folders returned too so the UI can drill in.
   */
  async function listGithubHtml(owner, repo, { path = '', ref } = {}) {
    if (!owner || !repo) throw new Error('Need owner and repo.');
    const branch = ref || 'main';
    const apiPath = path
      ? `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${encodeGithubPath(path)}`
      : `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents`;
    const data = await Net.call('github', apiPath, { params: { ref: branch } });

    if (!Array.isArray(data)) {
      if (data && data.type === 'file' && /\.html?/i.test(data.name || '')) {
        return {
          ref: branch,
          dirs: [],
          files: [{ name: data.name, path: data.path, source: { owner, repo, path: data.path, ref: branch } }],
        };
      }
      throw new Error('That path is not a folder of files.');
    }

    const dirs = [];
    const files = [];
    for (const item of data) {
      if (item.type === 'dir') dirs.push({ name: item.name, path: item.path });
      else if (item.type === 'file' && /\.html?/i.test(item.name || '')) {
        files.push({
          name: item.name,
          path: item.path,
          source: { owner, repo, path: item.path, ref: branch },
        });
      }
    }
    dirs.sort((a, b) => a.name.localeCompare(b.name));
    files.sort((a, b) => a.name.localeCompare(b.name));
    return { ref: branch, dirs, files };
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

  /** Same overwrite-by-name rules as My files. Optional source sticks for later pulls. */
  async function importHtml(name, html, { id: preferId, source } = {}) {
    if (!html || !html.trim()) throw new Error('Nothing to import.');
    if (html.length > MAX) throw new Error('Too large. Keep each tool under about 2 MB.');

    name = name || 'untitled.html';
    const all = await files();
    const now = Date.now();
    let i = -1;
    if (preferId) i = all.findIndex(f => f.id === preferId);
    if (i < 0) i = all.findIndex(f => f.name === name);

    const tile = parseShelfTile(html);
    const fromHtml = parseShelfSource(html);
    const nextSource = source || fromHtml || (i >= 0 ? all[i].source : null) || null;

    let id;
    if (i >= 0) {
      id = all[i].id;
      all[i] = { ...all[i], name, html, added: now };
      if (tile) all[i].tile = tile;
      else delete all[i].tile;
      if (nextSource) all[i].source = nextSource;
      else delete all[i].source;
    } else {
      id = uid();
      const entry = { id, name, html, added: now };
      if (tile) entry.tile = tile;
      if (nextSource) entry.source = nextSource;
      all.unshift(entry);
    }
    await appsDb().set('files', all);

    let jobsArmed = 0;
    try {
      if (window.Jobs) {
        const jobs = await Jobs.fromHtml(html, { from: 'file:' + name });
        jobsArmed = jobs.length;
      }
    } catch (_) {}

    let inboxChannels = 0;
    try {
      if (window.Inbox && Inbox.fromHtml) {
        const ch = await Inbox.fromHtml(html, { from: 'file:' + name });
        inboxChannels = ch.filter(c => !c.error).length;
      }
    } catch (_) {}

    let needs = { added: [], skipped: [], missingKey: [] };
    try {
      needs = await applyShelfNeeds(html);
    } catch (_) {}

    let manifest = null;
    try {
      manifest = await applyShelfManifest(html, { from: 'file:' + name });
    } catch (_) {}

    let widget = null;
    try {
      widget = parseShelfWidget(html);
      await syncLauncher();
    } catch (_) {}

    return {
      id,
      name,
      updated: i >= 0,
      widget: !!widget,
      jobsArmed,
      inboxChannels,
      source: nextSource,
      needsAdded: needs.added,
      needsSkipped: needs.skipped,
      needsMissingKey: needs.missingKey,
      manifestGranted: !!manifest,
    };
  }

  /* ---------- launcher: home-screen widgets + phone search ---------- */

  function toolLabel(f) {
    return String(f.name || '').replace(/\.html?$/i, '') || String(f.name || 'tool');
  }

  function toolPath(f) {
    return (f.type === 'hosted' ? 'apps/run-hosted.html?id=' : 'apps/run.html?id=') +
      encodeURIComponent(f.id);
  }

  /** Is the tool list published to the launcher's search? On unless turned off. */
  async function searchEnabled() {
    const prefs = await shellDb().get('launcherPrefs', {});
    return !(prefs && prefs.search === false);
  }

  async function setSearchEnabled(on) {
    const prefs = (await shellDb().get('launcherPrefs', {})) || {};
    prefs.search = !!on;
    await shellDb().set('launcherPrefs', prefs);
    return syncLauncher();
  }

  /**
   * Tell the phone which tools have a widget and which are searchable.
   * Safe to call any time; a plain browser or an older build just returns null.
   * Search lists recently opened tools first, because Android caps how many
   * shortcuts one app may publish.
   */
  async function syncLauncher() {
    if (!launcher) return null;
    const all = await files();
    const recent = (await shellDb().get('toolRecent', {})) || {};
    const ordered = all.slice().sort((a, b) =>
      ((recent[b.id] || 0) - (recent[a.id] || 0)) || ((b.added || 0) - (a.added || 0))
    );

    const widgets = [];
    for (const f of all) {
      if (f.type === 'hosted') continue;
      const spec = parseShelfWidget(f.html);
      if (!spec) continue;
      widgets.push({
        tool: f.name,
        id: f.id,
        label: spec.label || toolLabel(f),
        ns: spec.ns,
        path: toolPath(f),
      });
    }

    const out = { widgets: null, search: null };
    try { out.widgets = await launcher.widgetSync(widgets); } catch (_) {}
    try {
      if (await searchEnabled()) {
        out.search = await launcher.searchSync(
          ordered.map(f => ({ id: f.id, label: toolLabel(f), path: toolPath(f) }))
        );
      } else {
        out.search = await launcher.searchClear();
      }
    } catch (_) {}
    return out;
  }

  /** Remember that a tool was just opened (search ranking), then republish. */
  async function markOpened(id) {
    if (!id) return;
    const recent = (await shellDb().get('toolRecent', {})) || {};
    recent[id] = Date.now();
    const keep = Object.keys(recent).sort((a, b) => recent[b] - recent[a]).slice(0, 60);
    const next = {};
    for (const k of keep) next[k] = recent[k];
    await shellDb().set('toolRecent', next);
    syncLauncher().catch(() => {});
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

  const shareListeners = [];

  /** Live share callback while a tool (or shell) is open. Returns unsubscribe. */
  function onShare(fn) {
    if (typeof fn !== 'function') return () => {};
    shareListeners.push(fn);
    return () => {
      const i = shareListeners.indexOf(fn);
      if (i >= 0) shareListeners.splice(i, 1);
    };
  }

  function wireNative() {
    const cap = (capNow() && capNow().Plugins && capNow().Plugins.Incoming);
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
          if (!ev || !ev.kind) return;
          for (const fn of shareListeners.slice()) {
            try { fn(ev); } catch (_) {}
          }
          handlePayload(ev);
        });
        if (p && typeof p.then === 'function') p.catch(() => {});
      } catch (_) {}
    }
  }

  const Incoming = {
    parseShelfShare,
    parseShelfSource,
    parseShelfNeed,
    parseShelfTile,
    normalizeTile,
    setTile,
    applyShelfNeeds,
    parseShelfManifest,
    applyShelfManifest,
    setPowerConfirm,
    parseGithubUrl,
    parseHttpUrl,
    fetchGithubFile,
    fetchHttpFile,
    pullGithub,
    pullHttp,
    pullSource,
    listGithubRepos,
    listGithubHtml,
    ensureOriginConnection,
    /** Register a live https site to open in Shelf with the bridge (Firebase, etc.). */
    async addHostedSite(url, { name, id: preferId } = {}) {
      const src = parseHttpUrl(url);
      await ensureOriginConnection(src.url);
      const u = new URL(src.url);
      const all = await files();
      const now = Date.now();
      let display = name;
      if (!display) display = u.host;

      let i = -1;
      if (preferId) i = all.findIndex(f => f.id === preferId);
      if (i < 0) i = all.findIndex(f => f.type === 'hosted' && f.url === src.url);

      let id;
      const entry = {
        type: 'hosted',
        name: display,
        url: u.href,
        origin: u.origin,
        html: '',
        added: now,
        grants: [], // a site never keeps bridge grants across re-adding or a changed address
      };
      if (i >= 0) {
        id = all[i].id;
        all[i] = { ...all[i], ...entry };
      } else {
        id = uid();
        all.unshift({ id, ...entry });
      }
      await appsDb().set('files', all);
      try { await syncLauncher(); } catch (_) {}
      return { id, name: display, url: u.href, origin: u.origin, updated: i >= 0 };
    },
    accepts,
    parseShelfWidget,
    syncLauncher,
    markOpened,
    searchEnabled,
    setSearchEnabled,
    importHtml,
    findHandlers,
    route,
    deliverToTool,
    consumeShare,
    onShare,
    handlePayload,
  };

  window.Incoming = Incoming;

  try { wireNative(); } catch (_) {}
})();
