/* ============================================================
   keys.js — where API keys live.
   Classic script. Exposes window.Keys.

   Keys go in the phone's own encrypted store (Android Keystore),
   NOT in Store/IndexedDB. IndexedDB is plain text on disk — fine
   for volunteer hours, wrong for a key that spends money.

   Apps almost never call this directly. They call Net.call(),
   which pulls the key itself. Keys is here for the settings
   screen and for the rare app that needs to check.
   ============================================================ */
(function () {
  'use strict';

  const cap = () => window.Capacitor;
  const plugin = n => (cap() && cap().Plugins && cap().Plugins[n]) || null;

  /* ---- adapter over whichever secure-storage plugin is installed ----
     If the plugin's API ever shifts, this is the only place to fix. */
  const secure = (() => {
    const P = plugin('SecureStoragePlugin') || plugin('SecureStorage');
    if (!P) return null;
    return {
      async get(k) {
        try {
          const r = await P.get({ key: k });
          return r && (r.value !== undefined ? r.value : r.data);
        } catch (_) { return null; }        // plugin throws when the key isn't there
      },
      set: (k, v) => P.set({ key: k, value: String(v) }),
      del: k => (P.remove ? P.remove({ key: k }) : P.delete({ key: k })),
    };
  })();

  /* ---- fallback for testing in a laptop browser ----
     Deliberately noisy. This is not encrypted and is not for real keys. */
  const insecure = {
    get: k => Promise.resolve(sessionStorage.getItem('key:' + k)),
    set: (k, v) => { sessionStorage.setItem('key:' + k, v); return Promise.resolve(); },
    del: k => { sessionStorage.removeItem('key:' + k); return Promise.resolve(); },
  };

  const vault = secure || insecure;

  if (!secure) {
    console.warn('[Keys] No encrypted store here — this is a browser. Keys are kept in memory for this tab only and are NOT protected. Use the real app for real keys.');
  }

  const Keys = {
    secure: !!secure,

    /** The key the user typed, or the one built into the app, or null. */
    async get(serviceId) {
      const own = await vault.get(serviceId);
      if (own) return own;
      const svc = (window.SERVICES || {})[serviceId];
      return (svc && svc.builtinKey) || null;
    },

    async set(serviceId, value) {
      const v = String(value || '').trim();
      if (!v) throw new Error('That key is empty.');
      await vault.set(serviceId, v);
      // The fact of it, never the value of it.
      Audit.write({ kind: 'key', action: 'saved', target: serviceId, dir: 'local' });
      return true;
    },

    async clear(serviceId) {
      await vault.del(serviceId);
      Audit.write({ kind: 'key', action: 'removed', target: serviceId, dir: 'local' });
    },

    async has(serviceId) {
      return !!(await Keys.get(serviceId));
    },

    /** True if this service works without the user doing anything. */
    isBuiltIn(serviceId) {
      const svc = (window.SERVICES || {})[serviceId];
      return !!(svc && svc.builtinKey);
    },

    /**
     * Use this at the top of anything that needs a key. It throws a message
     * you can show the user, instead of a confusing 401 five steps later.
     */
    async require(serviceId) {
      const key = await Keys.get(serviceId);
      if (key) {
        Audit.write({ kind: 'key', action: 'used', target: serviceId, dir: 'local' });
        return key;
      }
      const svc = (window.SERVICES || {})[serviceId] || {};
      const err = new Error(`${svc.label || serviceId} needs a key. Add one in Keys.`);
      err.missingKey = serviceId;
      throw err;
    },

    /** For the settings screen. [{id, label, ...svc, present, builtin}] */
    async list() {
      const out = [];
      for (const [id, svc] of Object.entries(window.SERVICES || {})) {
        const auth = svc.auth || { in: 'none' };
        // OAuth → Accounts. shellOnly → Guard allow-list only.
        if (svc.shellOnly || auth.in === 'oauth') continue;
        out.push({
          id,
          ...svc,
          builtin: Keys.isBuiltIn(id),
          present: !!(await vault.get(id)) || Keys.isBuiltIn(id),
          userSet: !!(await vault.get(id)),
        });
      }
      return out;
    },
  };

  window.Keys = Keys;
})();
