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

  /** Put every saved connection into SERVICES. Runs once at page load. */
  async function load() {
    try {
      const saved = await db().get('list', {});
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
