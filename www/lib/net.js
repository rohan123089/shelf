/* ============================================================
   net.js — how apps call an API.
   Classic script. Exposes window.Net. Load after keys.js + services.js.

       const r = await Net.call('openai', '/chat/completions', {
         body: { model: 'gpt-4o-mini', messages: [{ role:'user', content:'hi' }] }
       });

   The key gets attached for you. Apps never see it, never store it,
   never pass it around.

   Requests go out through the phone's own network stack, not the
   browser's — so CORS does not apply and you can call any API
   directly, with no server in the middle.

   In a laptop browser this falls back to normal fetch, where CORS
   DOES apply and some of these calls will be blocked. That's not a
   bug in your code. Test API work on the phone.
   ============================================================ */
(function () {
  'use strict';

  const cap = () => window.Capacitor;
  const http = () => (cap() && cap().Plugins && cap().Plugins.CapacitorHttp) || null;

  // Captured at load so ToolAPI can seal window.Guard / window.Keys.
  const privateFetch =
    window.__ShelfRawFetch ||
    (window.Guard && Guard.rawFetch) ||
    (window.fetch && window.fetch.bind(window));
  const browserFetch = () => privateFetch;

  // Capture before ToolAPI hides the global adapter from same-origin tools.
  const keyVault = window.__ShelfKeyVault || window.Keys;

  function qs(params) {
    const p = new URLSearchParams(params || {}).toString();
    return p ? '?' + p : '';
  }

  /** Raw request. No key, no service. Shell only — tools never get this. */
  async function raw(url, { method = 'GET', headers = {}, body = null, params = null } = {}) {
    const H = http();
    const full = url + qs(params);

    if (H) {
      const res = await H.request({
        url: full,
        method,
        headers: body ? { 'Content-Type': 'application/json', ...headers } : headers,
        data: body || undefined,
      });
      if (res.status >= 400) throw httpError(res.status, res.data, full);
      return res.data;
    }

    const f = browserFetch();
    const res = await f(full, {
      method,
      headers: body ? { 'Content-Type': 'application/json', ...headers } : headers,
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let data;
    try { data = JSON.parse(text); } catch (_) { data = text; }
    if (!res.ok) throw httpError(res.status, data, full);
    return data;
  }

  function httpError(status, data, url) {
    const detail =
      (data && data.error && (data.error.message || data.error)) ||
      (typeof data === 'string' ? data.slice(0, 200) : JSON.stringify(data).slice(0, 200));
    const e = new Error(
      status === 401 || status === 403
        ? `That key was rejected (${status}). Check it on the Keys screen.`
        : `Request failed (${status}). ${detail}`
    );
    e.status = status;
    e.data = data;
    e.url = url;
    return e;
  }

  /**
   * Call a service from services.js. The key is looked up and attached
   * according to that service's auth rule.
   *
   *   Net.call('gemini', '/models/gemini-3.5-flash:generateContent', {
   *     method: 'POST',
   *     body: { contents: [{ parts: [{ text: 'hello' }] }] },
   *   });
   */
  async function call(serviceId, path = '', opts = {}) {
    // Connections added from the phone land in SERVICES asynchronously.
    if (window.Connections) await Connections.ready;

    const svc = (window.SERVICES || {})[serviceId];
    if (!svc) {
      throw new Error(
        `No connection called "${serviceId}". ` +
        `Either use a built-in name (pubmed, openai, gmail, …), or put an ` +
        `<script type="application/shelf-need"> block in the HTML and save the file ` +
        `under My files — or add it by hand under Connect → Connections.`
      );
    }
    if (svc.shellOnly) {
      throw new Error(`"${serviceId}" is only for Shelf itself — tools cannot call it.`);
    }

    const auth = svc.auth || { in: 'none' };
    const headers = { ...(svc.headers || {}), ...(opts.headers || {}) };
    const params = { ...(svc.params || {}), ...(opts.params || {}) };
    const vault = keyVault;

    if (auth.in === 'oauth') {
      if (!window.Accounts) {
        throw new Error('Accounts did not load. Reinstall Shelf from the latest release.');
      }
      const provider = auth.provider || serviceId;
      const headerName = auth.name || 'Authorization';
      const prefix = auth.prefix || 'Bearer ';

      if (auth.optional) {
        if (await Accounts.has(provider)) {
          headers[headerName] = prefix + await Accounts.accessToken(provider);
        } else {
          // Fallback: baked PAT / Keys paste (e.g. GitHub update token).
          const key = await vault.get(serviceId);
          if (key) headers[headerName] = prefix + key;
        }
      } else {
        headers[headerName] = prefix + await Accounts.accessToken(provider);
      }
    } else if (auth.in !== 'none') {
      let key = auth.optional
        ? await vault.get(serviceId)          // fine if missing
        : await vault.require(serviceId);     // throws a message you can show

      // Unpaywall uses an email as the "key" — reuse Google profile when signed in.
      if (!key && serviceId === 'unpaywall' && window.Accounts && await Accounts.has('google')) {
        const p = await Accounts.profile('google');
        if (p && p.email) key = p.email;
      }

      if (key) {
        if (auth.in === 'header') headers[auth.name] = (auth.prefix || '') + key;
        else if (auth.in === 'query') params[auth.name] = key;
      }
    }

    const method = opts.method || (opts.body ? 'POST' : 'GET');
    const url = svc.base + path;

    // Every outside call gets written down: who called, where it went,
    // how much went out, how much came back. Never the contents.
    return (window.__ShelfAudit || Audit).around({
      kind: 'net',
      action: method.toLowerCase(),
      target: `${serviceId} ${path}`.trim(),
      dir: opts.body ? 'both' : 'in',
      out: (window.__ShelfAudit || Audit).bytes(opts.body),
    }, () => raw(url, { method, headers, body: opts.body || null, params }));
  }

  /** Used by the Test button on the Keys screen. Returns true, or throws. */
  async function test(serviceId) {
    const svc = (window.SERVICES || {})[serviceId];
    if (!svc || !svc.test) throw new Error('This service has no test set up.');
    await call(serviceId, svc.test.path, {
      method: svc.test.method || 'GET',
      params: svc.test.params,
      body: svc.test.body,
      headers: svc.test.headers,
    });
    return true;
  }

  const Net = {
    call,
    test,
    /** Shell / Incoming / Phone only. Not injected into tools. */
    raw,
    forTool() {
      return { call, test };
    },
  };

  window.__ShelfNetRaw = raw;
  window.Net = Net;
})();
