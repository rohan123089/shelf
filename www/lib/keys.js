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

  // Captured at load: ToolAPI.lockParent swaps window.Capacitor for a facade
  // so a same-origin tool cannot reach Plugins (CapacitorHttp, SecureStorage, …).
  const CAP0 = window.Capacitor;
  const cap = () => CAP0 || window.Capacitor;
  // The real SERVICES object, captured at load. While a tool is open the global
  // is a read-only view that hides builtinKey from the tool; the shell still
  // has to find that key to attach it to Net.call.
  const SVC0 = window.SERVICES;
  const realServices = () => SVC0 || window.SERVICES || {};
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

  function authOf(svc) {
    return (svc && svc.auth) || { in: 'none' };
  }

  /** Whether this service belongs on the quiet Keys list or only under Advanced. */
  function isAdvancedService(id, svc) {
    if (svc.advanced) return true;
    const auth = authOf(svc);
    if (auth.optional) return true;
    return false;
  }

  const Keys = {
    secure: !!secure,

    /** The key the user typed, or the one built into the app, or null. */
    async get(serviceId) {
      const own = await vault.get(serviceId);
      if (own) return own;
      const svc = realServices()[serviceId];
      return (svc && svc.builtinKey) || null;
    },

    async set(serviceId, value) {
      const v = String(value || '').trim();
      if (!v) throw new Error('That key is empty.');
      await vault.set(serviceId, v);
      // The fact of it, never the value of it.
      if (window.__ShelfAudit) {
        window.__ShelfAudit.write({ kind: 'key', action: 'saved', target: serviceId, dir: 'local' });
      }
      return true;
    },

    async clear(serviceId) {
      await vault.del(serviceId);
      if (window.__ShelfAudit) {
        window.__ShelfAudit.write({ kind: 'key', action: 'removed', target: serviceId, dir: 'local' });
      }
    },

    async has(serviceId) {
      return !!(await Keys.get(serviceId));
    },

    /** True if this service works without the user doing anything. */
    isBuiltIn(serviceId) {
      const svc = realServices()[serviceId];
      return !!(svc && svc.builtinKey);
    },

    /**
     * Use this at the top of anything that needs a key. It throws a message
     * you can show the user, instead of a confusing 401 five steps later.
     */
    async require(serviceId) {
      const key = await Keys.get(serviceId);
      if (key) {
        if (window.__ShelfAudit) {
          window.__ShelfAudit.write({ kind: 'key', action: 'used', target: serviceId, dir: 'local' });
        }
        return key;
      }
      const svc = (window.SERVICES || {})[serviceId] || {};
      const err = new Error(
        `${svc.label || serviceId} needs a key. ` +
        `Open Connect → Advanced (or Keys), paste it for "${serviceId}", then try again.`
      );
      err.missingKey = serviceId;
      throw err;
    },

    /**
     * For the Keys / Connect screens.
     * Default list: pasteable keys that are not oauth, not none, not builtin-only, not advanced/optional.
     * Pass { advanced: true } to include optional + AI paste rows.
     */
    async list({ advanced = false } = {}) {
      const out = [];
      for (const [id, svc] of Object.entries(window.SERVICES || {})) {
        const auth = authOf(svc);
        if (svc.shellOnly || auth.in === 'oauth') continue;
        if (auth.in === 'none') continue;
        if (Keys.isBuiltIn(id)) continue;
        if (!advanced && isAdvancedService(id, svc)) continue;
        out.push({
          id,
          ...svc,
          builtin: false,
          present: !!(await vault.get(id)),
          userSet: !!(await vault.get(id)),
          advanced: isAdvancedService(id, svc),
        });
      }
      return out;
    },

    /** What a loaded tool may see — never get/set/clear/require. */
    forTool() {
      return {
        has: Keys.has,
        isBuiltIn: Keys.isBuiltIn,
      };
    },
  };

  // Net / Accounts keep working after ToolAPI seals window.Keys.
  window.__ShelfKeyVault = {
    get: (...a) => Keys.get(...a),
    set: (...a) => Keys.set(...a),
    clear: (...a) => Keys.clear(...a),
    require: (...a) => Keys.require(...a),
  };
  window.Keys = Keys;
})();
