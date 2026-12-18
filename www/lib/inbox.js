/* ============================================================
   inbox.js — inbound door (FCM) shared by every tool.
   Classic script. Exposes window.Inbox.

   The shell holds one push connection. Tools subscribe to named
   channels (secrets, like ntfy topics). External callers and
   Cloud Functions POST to shelf_fn /push or /ping; this module
   shows a notification, audits metadata, and stashes a short
   record for tools to read when open.

       await Inbox.subscribe('pi');
       const recent = await Inbox.recent('pi');
       Inbox.on(msg => { ... });

   HTML: <script type="application/shelf-inbox">{ "channel":"pi" }</script>
   ============================================================ */
(function () {
  'use strict';

  function shelfAudit() {
    return window.__ShelfAudit || null;
  }

  const NS = '_inbox';
  const BODY_CAP = 500;
  const STASH_CAP = 100;
  const CHANNEL_RE = /^[a-z0-9][a-z0-9\-_.]{0,63}$/i;

  const listeners = [];
  let wired = false;
  let token = null;

  // Capture before ToolAPI.lockParent fences Store.ns('_…').
  const shellMakeNs =
    window.Store && typeof Store.__ns === 'function' ? Store.__ns : null;
  function db() {
    if (shellMakeNs) return shellMakeNs(NS);
    return Store.ns(NS);
  }

  // Captured at load: ToolAPI.lockParent swaps window.Capacitor for a facade
  // so a same-origin tool cannot reach Plugins (CapacitorHttp, SecureStorage, …).
  const CAP0 = window.Capacitor;
  function cap() {
    return CAP0 || window.Capacitor;
  }

  function plugin(name) {
    return (cap() && cap().Plugins && cap().Plugins[name]) || null;
  }

  function normalizeChannel(channel) {
    const c = String(channel || '').trim().toLowerCase();
    if (!CHANNEL_RE.test(c)) {
      throw new Error(
        'Channel must be 1–64 chars: letters, numbers, - _ .'
      );
    }
    return c;
  }

  function byteLen(s) {
    try {
      return new Blob([String(s || '')]).size;
    } catch (_) {
      return String(s || '').length;
    }
  }

  async function getChannels() {
    const list = await db().get('channels', []);
    return Array.isArray(list) ? list.slice() : [];
  }

  async function setChannels(list) {
    await db().set('channels', list);
  }

  async function getToken() {
    if (token) return token;
    token = await db().get('token', null);
    return token;
  }

  async function setToken(t) {
    token = t || null;
    if (token) await db().set('token', token);
    else await db().del('token');
  }

  function pushPlugin() {
    return plugin('PushNotifications');
  }

  /**
   * Inbound push only works when google-services.json was compiled into the
   * build (CI secret SHELF_GOOGLE_SERVICES_JSON → SECRETS.fcm). Without it
   * FirebaseApp never initialises and register() throws on a native thread,
   * which no try/catch here can see — it takes the whole app down. So the
   * answer is to not knock on that door unless the build can answer.
   */
  function pushConfigured() {
    return !!(window.SECRETS && SECRETS.fcm);
  }

  const NO_FCM_REASON =
    'This build has no Firebase config, so inbound push is off. ' +
    'Set SHELF_GOOGLE_SERVICES_JSON in the build, then install the new release.';

  async function ensureRegistered() {
    const PN = pushPlugin();
    if (!PN) {
      return { ok: false, reason: 'PushNotifications plugin not available' };
    }
    if (!pushConfigured()) {
      return { ok: false, reason: NO_FCM_REASON };
    }
    try {
      if (PN.requestPermissions) {
        const perm = await PN.requestPermissions();
        const receive = perm && (perm.receive || perm.display || perm);
        if (receive && receive !== 'granted' && receive !== 'prompt') {
          /* still try register — some devices report oddly */
        }
      }
      if (PN.register) await PN.register();
    } catch (err) {
      return { ok: false, reason: (err && err.message) || String(err) };
    }
    /* token arrives async via registration listener */
    const t = await getToken();
    return { ok: true, token: t };
  }

  async function syncTopic(channel, op) {
    const t = await getToken();
    if (!t) {
      return { ok: false, reason: 'No FCM token yet. Open Connect → Inbound and enable push.' };
    }
    if (!window.Net || !window.SERVICES || !SERVICES.shelf_fn) {
      return { ok: false, reason: 'shelf_fn service missing' };
    }
    try {
      await Net.call('shelf_fn', '/topic', {
        body: { channel, token: t, op: op === 'unsubscribe' ? 'unsubscribe' : 'subscribe' },
      });
      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        reason: (err && err.message) || String(err),
      };
    }
  }

  async function resyncAll() {
    const channels = await getChannels();
    const t = await getToken();
    if (!t || !channels.length) return { synced: 0, errors: [] };
    const errors = [];
    let synced = 0;
    for (const ch of channels) {
      const r = await syncTopic(ch, 'subscribe');
      if (r.ok) synced++;
      else errors.push({ channel: ch, reason: r.reason });
    }
    return { synced, errors };
  }

  function envelopeFromPush(notification) {
    const data = (notification && notification.data) || {};
    const title =
      data.title ||
      (notification && notification.title) ||
      '';
    const body =
      data.body ||
      (notification && notification.body) ||
      '';
    return {
      channel: data.channel || 'unknown',
      kind: data.kind || 'push',
      title: String(title).slice(0, 100),
      body: String(body).slice(0, BODY_CAP),
      app: data.app ? String(data.app).slice(0, 80) : '',
      at: Date.now(),
    };
  }

  async function stash(msg) {
    const all = await db().get('recent', []);
    const list = Array.isArray(all) ? all.slice() : [];
    list.unshift(msg);
    while (list.length > STASH_CAP) list.pop();
    await db().set('recent', list);
  }

  async function handleIncoming(notification, { fromTap } = {}) {
    const msg = envelopeFromPush(notification);
    const bytes = byteLen(JSON.stringify(msg));

    if (shelfAudit()) {
      shelfAudit().write({
        kind: 'inbox',
        action: fromTap ? 'tap' : 'receive',
        target: msg.channel,
        dir: 'in',
        in: bytes,
        ok: true,
        note: msg.kind || '',
      });
    }

    await stash(msg);

    /* Foreground: show a local notification so it matches closed-app behaviour. */
    if (!fromTap && window.Phone && Phone.notify && msg.title) {
      try {
        await Phone.notify(msg.title, msg.body || '');
      } catch (_) {}
    }

    for (const fn of listeners.slice()) {
      try { fn(msg); } catch (_) {}
    }

    if (window.Store) {
      try {
        db(); /* ensure ns exists */
      } catch (_) {}
    }
    try {
      const inboxDb = db();
      if (typeof inboxDb.send === 'function') {
        await inboxDb.send({ kind: 'inbox', payload: msg });
      }
    } catch (_) {}

    return msg;
  }

  function wireNative() {
    if (wired) return;
    const PN = pushPlugin();
    if (!PN || !PN.addListener) return;
    wired = true;

    PN.addListener('registration', async (ev) => {
      const t = ev && ev.value;
      if (!t) return;
      await setToken(t);
      if (shelfAudit()) {
        shelfAudit().write({
          kind: 'inbox',
          action: 'register',
          target: 'fcm',
          dir: 'local',
          ok: true,
        });
      }
      await resyncAll();
    });

    PN.addListener('registrationError', (err) => {
      if (shelfAudit()) {
        shelfAudit().write({
          kind: 'inbox',
          action: 'register',
          target: 'fcm',
          dir: 'local',
          ok: false,
          note: String((err && err.error) || err || '').slice(0, 160),
        });
      }
    });

    PN.addListener('pushNotificationReceived', async (ev) => {
      try {
        await handleIncoming(ev && ev.notification ? ev.notification : ev);
      } catch (_) {}
    });

    PN.addListener('pushNotificationActionPerformed', async (ev) => {
      try {
        const n = ev && ev.notification;
        await handleIncoming(n, { fromTap: true });
      } catch (_) {}
    });
  }

  /** Call once from the shell home / Connect. Safe to call again. */
  async function init() {
    wireNative();
    return ensureRegistered();
  }

  async function subscribe(channel) {
    const ch = normalizeChannel(channel);
    wireNative();
    await ensureRegistered();
    const list = await getChannels();
    if (!list.includes(ch)) {
      list.push(ch);
      await setChannels(list);
    }
    const sync = await syncTopic(ch, 'subscribe');
    if (shelfAudit()) {
      shelfAudit().write({
        kind: 'inbox',
        action: 'subscribe',
        target: ch,
        dir: 'out',
        ok: !!sync.ok,
        note: sync.ok ? '' : String(sync.reason || '').slice(0, 160),
      });
    }
    if (!sync.ok) {
      const err = new Error(
        sync.reason ||
        'Could not subscribe. Add the Shelf functions key under Connect → Advanced.'
      );
      err.partial = true; /* channel saved locally */
      throw err;
    }
    return { channel: ch };
  }

  async function unsubscribe(channel) {
    const ch = normalizeChannel(channel);
    const list = (await getChannels()).filter(c => c !== ch);
    await setChannels(list);
    const sync = await syncTopic(ch, 'unsubscribe');
    if (shelfAudit()) {
      shelfAudit().write({
        kind: 'inbox',
        action: 'unsubscribe',
        target: ch,
        dir: 'out',
        ok: !!sync.ok,
        note: sync.ok ? '' : String(sync.reason || '').slice(0, 160),
      });
    }
    return { channel: ch, synced: !!sync.ok };
  }

  async function list() {
    return getChannels();
  }

  async function recent(channel, { limit = 20 } = {}) {
    const all = await db().get('recent', []);
    const list = Array.isArray(all) ? all : [];
    const ch = channel ? String(channel).trim().toLowerCase() : null;
    const filtered = ch ? list.filter(m => m && m.channel === ch) : list;
    return filtered.slice(0, Math.max(1, Math.min(100, limit | 0 || 20)));
  }

  function on(fn) {
    if (typeof fn !== 'function') return () => {};
    listeners.push(fn);
    return () => {
      const i = listeners.indexOf(fn);
      if (i >= 0) listeners.splice(i, 1);
    };
  }

  async function status() {
    const PN = pushPlugin();
    const channels = await getChannels();
    const t = await getToken();
    let perm = 'unavailable';
    if (PN && PN.checkPermissions) {
      try {
        const p = await PN.checkPermissions();
        perm = (p && (p.receive || p.display)) || 'unknown';
      } catch (_) {
        perm = 'unknown';
      }
    }
    return {
      available: !!PN,
      configured: pushConfigured(),
      reason: pushConfigured() ? '' : NO_FCM_REASON,
      permission: perm,
      token: t ? (t.slice(0, 12) + '…') : null,
      hasToken: !!t,
      channels,
      base: (window.SERVICES && SERVICES.shelf_fn && SERVICES.shelf_fn.base) || '',
    };
  }

  function curlExample(channel, { ping = true } = {}) {
    const ch = channel || 'pi';
    const base = (window.SERVICES && SERVICES.shelf_fn && SERVICES.shelf_fn.base) ||
      'https://us-central1-<project>.cloudfunctions.net';
    const path = ping ? '/ping' : '/push';
    return (
      'curl -sS -X POST "' + base + path + '" \\\n' +
      '  -H "Content-Type: application/json" \\\n' +
      '  -H "X-Shelf-Fn-Key: YOUR_KEY" \\\n' +
      '  -d \'{"channel":"' + ch + '","title":"Pi online","body":"boot"}\''
    );
  }

  /** Pull application/shelf-inbox blocks and subscribe. */
  async function fromHtml(html, { from } = {}) {
    if (!html) return [];
    const re = /<script[^>]*type=["']application\/shelf-inbox["'][^>]*>([\s\S]*?)<\/script>/gi;
    const out = [];
    let m;
    while ((m = re.exec(html))) {
      let spec;
      try { spec = JSON.parse(m[1]); } catch (_) { continue; }
      if (!spec || !spec.channel) continue;
      try {
        await subscribe(spec.channel);
        out.push({ channel: normalizeChannel(spec.channel), from: from || null });
      } catch (err) {
        out.push({
          channel: String(spec.channel),
          from: from || null,
          error: (err && err.message) || String(err),
        });
      }
    }
    return out;
  }

  window.Inbox = {
    init,
    subscribe,
    unsubscribe,
    list,
    recent,
    on,
    status,
    curlExample,
    fromHtml,
    resyncAll,
    /** test helper */
    _handleIncoming: handleIncoming,
  };
})();
