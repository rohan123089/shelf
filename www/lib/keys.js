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
  // While a tool is open, window.Capacitor is a facade with no nativePromise, which the
  // plugin proxies look up at call time. Route shell plugin calls through the real bridge.
  const viaReal = (name, p) => (!p || !CAP0 || typeof CAP0.nativePromise !== 'function') ? p : new Proxy(p, {
    get: (t, k) => (typeof t[k] === 'function' && !/^(addListener|removeListener|removeAllListeners)$/.test(String(k)))
      ? (o) => CAP0.nativePromise(name, String(k), o)
      : (typeof t[k] === 'function' ? t[k].bind(t) : t[k]),
  });
  const plugin = n => viaReal(n, (cap() && cap().Plugins && cap().Plugins[n]) || null);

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
      const svc = (window.SERVICES || {})[serviceId];
      return (svc && svc.builtinKey) || null;
    },

    async set(serviceId, value) {
      // Pastes arrive with quotes, a "Bearer " prefix, or a trailing newline.
      let v = String(value || '').trim().replace(/^(["'`])(.*)\1$/s, '$2').trim();
      v = v.replace(/^bearer\s+/i, '');
      if (!v) throw new Error('That key is empty.');
      if (/\s/.test(v)) throw new Error('That key has spaces or line breaks in it. Paste only the key.');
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
        if (window.__ShelfAudit) {
          window.__ShelfAudit.write({ kind: 'key', action: 'used', target: serviceId, dir: 'local' });
        }
        return key;
      }
      const svc = (window.SERVICES || {})[serviceId] || {};
      const err = new Error(
        `${svc.label || serviceId} needs a key. ` +
        `Open Connect → Keys (or Keys), paste it for "${serviceId}", then try again.`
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
        const stored = !!(await vault.get(id));
        out.push({
          id,
          ...svc,
          builtin: false,
          present: stored,
          userSet: stored,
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
