/* ============================================================
   connections.js — services you add from the phone.
   Exposes window.Connections. Load after services.js, before net.js.

   services.js holds the connections that ship with the app.
   This holds the ones you add later, from the Connections screen,
   without a computer.

   Both end up in the same place: window.SERVICES. Which means a
   connection you add on the phone immediately gets
     · a slot on the Keys screen
     · permission to be reached (guard.js reads SERVICES)
     · a line in the log every time it's called
   with nothing else to wire up.

   Adding a connection is the ONLY way to open a new host. That's
   deliberate: every host this app can reach is either in
   services.js or on the Connections screen. There is no third
   place to look.
   ============================================================ */
(function () {
  'use strict';

  const NS = '_connections';
  const DAY = 864e5;
  /** Connections the shell added on its own (e.g. a pulled page's host) lapse
   *  after this long without a call. Ones you add yourself never do. */
  const AUTO_TTL = 30 * DAY;

  let resolveReady;
  const ready = new Promise(r => { resolveReady = r; });

  // Capture before ToolAPI.lockParent swaps window.Store for the fenced tool copy.
  const shellMakeNs = window.Store && typeof Store.__ns === 'function' ? Store.__ns : null;
  function db() { return (shellMakeNs || window.Store.__ns || window.Store.ns)(NS); }

  function host(base) {
    try { return new URL(base).host; } catch (_) { return null; }
  }

  /** Reject anything that isn't a real https endpoint. */
  function check(conn) {
    if (!conn.id || !/^[a-z][a-z0-9-]*$/.test(conn.id))
      throw new Error('The id must be lowercase letters, numbers and dashes.');
    if (window.SERVICES[conn.id] && !window.SERVICES[conn.id].userAdded)
      throw new Error(`"${conn.id}" is already built in. Pick another id.`);
    if (!conn.label) throw new Error('Give it a name.');

    const h = host(conn.base);
    if (!h) throw new Error('That address does not look like a URL.');
    if (!/^https:/.test(conn.base))
      throw new Error('Only https. An http connection sends your key in the clear.');

    const auth = conn.auth || { in: 'none' };
    if (!['none', 'header', 'query'].includes(auth.in))
      throw new Error('Auth must be none, header or query.');
    if (auth.in !== 'none' && !auth.name)
      throw new Error('Name the header or the parameter the key goes in.');

    return h;
  }

  /** The fields a connection may carry. Anything else is dropped. */
  function pick(id, c) {
    const o = { id, label: c.label, base: c.base, auth: c.auth || { in: 'none' } };
    for (const k of ['headers', 'test', 'help', 'hint']) if (c[k]) o[k] = c[k];
    return o;
  }

  /** Put every saved connection into SERVICES. Runs once at page load. */
  async function load() {
    try {
      const saved = await db().get('list', {});
      const now = Date.now();
      const lapsed = Object.entries(saved).filter(([, c]) =>
        c.auto && now - (c.lastUsed || c.added || 0) > AUTO_TTL);
      if (lapsed.length) {
        for (const [id, c] of lapsed) {
          delete saved[id];
          if (window.__ShelfAudit) {
            window.__ShelfAudit.write({
              kind: 'conn', action: 'expired', target: host(c.base) || id, dir: 'local',
              note: `${c.label} — added automatically, unused for 30 days, no longer reachable`,
            });
          }
        }
        await db().set('list', saved);
      }
      for (const [id, conn] of Object.entries(saved)) {
        // Built-ins win. Leave a conflicting Store entry alone (no wipe) so
        // remove() can clean it up later without deleting the built-in.
        if (window.SERVICES[id] && !window.SERVICES[id].userAdded) continue;
        window.SERVICES[id] = { ...conn, userAdded: true };
      }
    } catch (_) { /* an empty registry is a fine registry */ }
    resolveReady();
  }

  const Connections = {

    /** Wait for this before any call. net.js does it for you. */
    ready,

    async add(conn) {
      const h = check(conn);

      const saved = await db().get('list', {});
      saved[conn.id] = {
        label: conn.label,
        base: conn.base.replace(/\/$/, ''),
        auth: conn.auth || { in: 'none' },
        headers: conn.headers || undefined,
        test: conn.test || undefined,
        help: conn.help || '',
        hint: conn.hint || '',
        added: Date.now(),
        auto: conn.auto ? true : undefined,
      };
      await db().set('list', saved);

      window.SERVICES[conn.id] = { ...saved[conn.id], userAdded: true };

      // Opening a new door is itself an event worth recording.
      if (window.__ShelfAudit) {
        window.__ShelfAudit.write({
          kind: 'conn', action: 'added', target: h, dir: 'local',
          note: `${conn.label} — this app may now reach ${h}`,
        });
      }

      return saved[conn.id];
    },

    /** Record that a connection was just used. Only automatic ones care. */
    async touch(id) {
      const svc = window.SERVICES[id];
      if (!svc || !svc.userAdded || !svc.auto) return;
      if (Date.now() - (svc.lastUsed || 0) < DAY) return;   // at most once a day
      svc.lastUsed = Date.now();
      const saved = await db().get('list', {});
      if (saved[id]) { saved[id].lastUsed = svc.lastUsed; await db().set('list', saved); }
    },

    async remove(id) {
      const saved = await db().get('list', {});
      const gone = saved[id];
      if (!gone) return;

      delete saved[id];
      await db().set('list', saved);

      // Only drop a user overlay — never wipe a built-in that won at load.
      if (window.SERVICES[id] && window.SERVICES[id].userAdded) {
        delete window.SERVICES[id];
      }

      if (window.__ShelfKeyVault) await __ShelfKeyVault.clear(id);
      else if (window.Keys) await Keys.clear(id);   // the key goes with it

      if (window.__ShelfAudit) {
        window.__ShelfAudit.write({
          kind: 'conn', action: 'removed', target: host(gone.base) || id, dir: 'local',
          note: `${gone.label} — no longer reachable`,
        });
      }
    },

    /**
     * Everything added from the phone, as a plain object you can save to a
     * file. Hosts and auth SHAPE only — never a key. Safe to commit.
     */
    async exportFile() {
      const saved = await db().get('list', {});
      const connections = Object.entries(saved).map(([id, c]) => pick(id, c));
      return { app: 'shelf-connections', version: 1, at: new Date().toISOString(), connections };
    },

    /**
     * Load a file made by exportFile(). Additive: built-ins and ids already
     * present are skipped, bad entries are reported, nothing is overwritten.
     * Each entry goes through the same checks as a hand-added connection and
     * is logged the same way. Keys are not in the file; paste them again.
     */
    async importFile(file) {
      const list = file && file.app === 'shelf-connections' && Array.isArray(file.connections)
        ? file.connections : null;
      if (!list) throw new Error('That is not a Shelf connections file.');
      const added = [], skipped = [], failed = [];
      for (const raw of list) {
        const id = raw && raw.id;
        if (id && window.SERVICES[id]) { skipped.push(id); continue; }
        try { await Connections.add(pick(id, raw)); added.push(id); }
        catch (err) { failed.push({ id: id || '?', error: err.message }); }
      }
      return { added, skipped, failed };
    },

    /** The services.js entry for a connection, ready to paste in. */
    asCode(id) {
      const c = window.SERVICES[id];
      if (!c) throw new Error(`No connection called "${id}".`);
      const e = pick(id, c);
      const lit = v => JSON.stringify(v).replace(/"([a-z_]+)":/gi, '$1:').replace(/,/g, ', ');
      const lines = [`  ${/^[a-z_]+$/i.test(id) ? id : "'" + id + "'"}: {`,
        `    label: ${JSON.stringify(e.label)},`,
        `    base: ${JSON.stringify(e.base)},`,
        `    auth: ${lit(e.auth)},`];
      if (e.headers) lines.push(`    headers: ${lit(e.headers)},`);
      if (e.test) lines.push(`    test: ${lit(e.test)},`);
      if (e.help) lines.push(`    help: ${JSON.stringify(e.help)},`);
      if (e.hint) lines.push(`    hint: ${JSON.stringify(e.hint)},`);
      lines.push('  },');
      return lines.join('\n');
    },

    /** Only the ones added from the phone. */
    async list() {
      const saved = await db().get('list', {});
      return Object.entries(saved).map(([id, c]) => ({ id, ...c }));
    },

    /** Built-in and added, together — everywhere this app can reach. */
    all() {
      return Object.entries(window.SERVICES).map(([id, c]) => ({
        id, ...c, host: host(c.base), builtIn: !c.userAdded,
      }));
    },

    /** Read-only view for loaded tools — never add/remove. */
    forTool() {
      return {
        ready: Connections.ready,
        list: (...a) => Connections.list(...a),
        all: () => Connections.all(),
      };
    },
  };

  window.Connections = Connections;
  load();
})();
