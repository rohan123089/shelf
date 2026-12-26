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

  // Captured at load: ToolAPI.lockParent swaps window.Capacitor for a facade
  // so a same-origin tool cannot reach Plugins (CapacitorHttp, SecureStorage, …).
  const CAP0 = window.Capacitor;
  const cap = () => CAP0 || window.Capacitor;

  // The real Capacitor object, held privately. While a tool is open the page-level
  // window.Capacitor is a facade with no nativePromise, and Capacitor's plugin proxies
  // look that up at call time ("w.Capacitor.nativePromise is not a function"). Call the
  // captured real bridge directly so shell code keeps working and tools stay sealed.
  const viaReal = (name, p) => (!p || !CAP0 || typeof CAP0.nativePromise !== 'function') ? p : new Proxy(p, {
    get: (t, k) => (typeof t[k] === 'function' && !/^(addListener|removeListener|removeAllListeners)$/.test(String(k)))
      ? (o) => CAP0.nativePromise(name, String(k), o)
      : (typeof t[k] === 'function' ? t[k].bind(t) : t[k]),
  });
  const nativeHttp = (p) => viaReal('CapacitorHttp', p);
  const http = () => nativeHttp(cap() && cap().Plugins && cap().Plugins.CapacitorHttp) || null;

  // Captured at load so ToolAPI can seal window.Guard / window.Keys.
  const privateFetch =
    window.__ShelfRawFetch ||
    (window.Guard && Guard.rawFetch) ||
    (window.fetch && window.fetch.bind(window));
  const browserFetch = () => privateFetch;

  // Capture before ToolAPI hides the global adapter from same-origin tools.
  const keyVault = window.__ShelfKeyVault || window.Keys;

  // CapacitorHttp / Guard.rawFetch can omit a browser-like UA; some hosts (NWS)
  // refuse those. Only fill in when the service or caller did not already set one.
  const DEFAULT_UA = 'Shelf (local HTML tool shell)';

  function qs(params) {
    const p = new URLSearchParams(params || {}).toString();
    return p ? '?' + p : '';
  }

  function hasHeader(headers, name) {
    const want = name.toLowerCase();
    return Object.keys(headers || {}).some(k => k.toLowerCase() === want);
  }

  function withDefaultUserAgent(headers) {
    const h = { ...(headers || {}) };
    if (!hasHeader(h, 'User-Agent')) h['User-Agent'] = DEFAULT_UA;
    return h;
  }

  /** Raw request. No key, no service. Shell only — tools never get this. */
  async function raw(url, { method = 'GET', headers = {}, body = null, params = null } = {}) {
    const H = http();
    const full = url + qs(params);
    const reqHeaders = withDefaultUserAgent(
      body ? { 'Content-Type': 'application/json', ...headers } : headers
    );

    if (H) {
      const res = await H.request({
        url: full,
        method,
        headers: reqHeaders,
        data: body || undefined,
      });
      if (res.status >= 400) throw httpError(res.status, res.data, url);
      return res.data;
    }

    const f = browserFetch();
    const res = await f(full, {
      method,
      headers: reqHeaders,
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let data;
    try { data = JSON.parse(text); } catch (_) { data = text; }
    if (!res.ok) throw httpError(res.status, data, url);
    return data;
  }

  /** `url` must be the bare endpoint — never one carrying a ?key= param, since e.url reaches tools. */
  function httpError(status, data, url) {
    const detail =
      (data && data.error && (data.error.message || data.error)) ||
      (typeof data === 'string' ? data.slice(0, 200) : JSON.stringify(data).slice(0, 200));
    let message;
    // Gemini answers a bad key with 400 "API key not valid", not 401.
    const badKey = status === 400 && /api[ _-]?key/i.test(String(detail));
    if (status === 401 || status === 403 || badKey) {
      message = `That key was rejected (${status}). Check it under Connect → Keys.`;
    } else if (status === 404) {
      message = `Not found (${status}). Check the service path or model name. ${detail}`;
    } else if (status === 429) {
      message = `Rate limited (${status}). Wait a bit, then try again. ${detail}`;
    } else {
      message = `Request failed (${status}). ${detail}`;
    }
    const e = new Error(message);
    e.status = status;
    e.data = data;
    e.url = url;
    return e;
  }

  /** Instagram tools probe /oembed; Meta's path is /instagram_oembed. */
  function mapServicePath(serviceId, path) {
    if (serviceId !== 'instagram' || !path) return path;
    const mapped = [
      ['/oembed', '/instagram_oembed'],
      ['/v1/oembed', '/instagram_oembed'],
      ['/v1/media', '/instagram_oembed'],
      ['/caption', '/instagram_oembed'],
    ];
    for (const [from, to] of mapped) {
      if (path === from || path.startsWith(from + '?')) {
        return to + path.slice(from.length);
      }
    }
    return path;
  }

  function placesShortPath(path) {
    return String(path || '').replace(/^\//, '').toLowerCase();
  }

  function metresBetween(a, b) {
    if (!a || !b || a.lat == null || b.lat == null) return Infinity;
    const R = 6371000;
    const rad = d => d * Math.PI / 180;
    const dLat = rad(b.lat - a.lat);
    const dLng = rad(b.lon - a.lon);
    const h = Math.sin(dLat / 2) ** 2 +
      Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
  }

  function normalizePlace(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const name =
      (raw.displayName && (raw.displayName.text || raw.displayName)) ||
      raw.name ||
      '';
    const address = raw.formattedAddress || raw.address || '';
    const loc = raw.location || raw.geometry && raw.geometry.location || {};
    const lat = loc.latitude != null ? Number(loc.latitude)
      : loc.lat != null ? Number(loc.lat) : null;
    const lon = loc.longitude != null ? Number(loc.longitude)
      : loc.lng != null ? Number(loc.lng) : null;
    if (lat == null || lon == null || isNaN(lat) || isNaN(lon)) return null;
    return {
      name: String(name || address || 'Place'),
      address: String(address || ''),
      lat,
      lon,
    };
  }

  /**
   * Compass-friendly shortcuts on the places service:
   *   Net.call('places', 'search', { query, lat, lon }) → [{name,address,lat,lon}]
   *   Net.call('places', 'geocode', { address }) → {lat,lon,address}
   * Raw Google paths (e.g. /places:searchText) still go through normally.
   */
  async function callPlacesFriendly(shortPath, opts, doors) {
    if (shortPath === 'search') {
      const query = opts.query || opts.textQuery ||
        (opts.params && (opts.params.query || opts.params.textQuery));
      if (!query) throw new Error('places search needs query.');
      const lat = opts.lat != null ? Number(opts.lat)
        : opts.params && opts.params.lat != null ? Number(opts.params.lat) : null;
      const lon = opts.lon != null ? Number(opts.lon)
        : opts.lng != null ? Number(opts.lng)
        : opts.params && (opts.params.lon != null || opts.params.lng != null)
          ? Number(opts.params.lon != null ? opts.params.lon : opts.params.lng)
          : null;
      const body = { textQuery: String(query) };
      if (lat != null && lon != null && !isNaN(lat) && !isNaN(lon)) {
        body.locationBias = {
          circle: {
            center: { latitude: lat, longitude: lon },
            radius: Number(opts.radiusMeters) || 50000,
          },
        };
      }
      const raw = await doors.search('/places:searchText', {
        method: 'POST',
        body,
        headers: {
          'X-Goog-FieldMask':
            'places.displayName,places.formattedAddress,places.location,places.id',
        },
      });
      const list = Array.isArray(raw && raw.places) ? raw.places : [];
      const out = [];
      for (const p of list) {
        const n = normalizePlace(p);
        if (n) out.push(n);
      }
      if (lat != null && lon != null && !isNaN(lat) && !isNaN(lon)) {
        const origin = { lat, lon };
        out.sort((a, b) => metresBetween(origin, a) - metresBetween(origin, b));
      }
      return out;
    }

    if (shortPath === 'geocode') {
      const address = opts.address || opts.query ||
        (opts.params && (opts.params.address || opts.params.query));
      if (!address) throw new Error('places geocode needs address.');
      const raw = await doors.geocode(String(address));
      const results = Array.isArray(raw && raw.results) ? raw.results : [];
      const first = results[0];
      if (!first || !first.geometry || !first.geometry.location) {
        throw new Error('No geocode result for that address.');
      }
      const loc = first.geometry.location;
      return {
        lat: Number(loc.lat),
        lon: Number(loc.lng),
        address: String(first.formatted_address || address),
      };
    }

    return null;
  }

  /** Tool-facing catalog (no shellOnly hosts). */
  function services() {
    const out = [];
    for (const [id, svc] of Object.entries(window.SERVICES || {})) {
      if (svc && !svc.shellOnly) out.push(id);
    }
    return out.sort();
  }

  function has(serviceId) {
    const svc = (window.SERVICES || {})[serviceId];
    return !!(svc && !svc.shellOnly);
  }

  /**
   * Call a service from services.js. The key is looked up and attached
   * according to that service's auth rule.
   *
   *   Net.call('gemini', '/models/gemini-3.5-flash:generateContent', {
   *     method: 'POST',
   *     body: { contents: [{ parts: [{ text: 'hello' }] }] },
   *   });
   *
   * Places shortcuts for Compass-style tools:
   *   Net.call('places', 'search', { query, lat, lon })
   *   Net.call('places', 'geocode', { address })
   */
  async function call(serviceId, path = '', opts = {}) {
    // Connections added from the phone land in SERVICES asynchronously.
    if (window.Connections) await Connections.ready;

    if (serviceId === 'places') {
      const short = placesShortPath(path);
      if (short === 'search' || short === 'geocode') {
        return callPlacesFriendly(short, opts || {}, {
          search: (p, o) => callRaw('places', p, o || {}),
          geocode: (address) =>
            callRaw('geocoding', '/json', { method: 'GET', params: { address } }),
        });
      }
    }

    return callRaw(serviceId, path, opts);
  }

  async function callRaw(serviceId, path = '', opts = {}) {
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
    if (svc.auto && window.Connections && Connections.touch) Connections.touch(serviceId).catch(() => {});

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

      // places + geocoding + distance share the maps builtin / Keys.maps entry.
      if (!key && (serviceId === 'places' || serviceId === 'geocoding' || serviceId === 'distance')) {
        key = await vault.get('maps') || await vault.get('geocoding') || await vault.get('places');
      }

      if (key) {
        if (auth.in === 'header') headers[auth.name] = (auth.prefix || '') + key;
        else if (auth.in === 'query') params[auth.name] = key;
      }
    }

    const method = opts.method || (opts.body ? 'POST' : 'GET');
    const callPath = mapServicePath(serviceId, path);
    const url = svc.base + callPath;

    // Every outside call gets written down: who called, where it went,
    // how much went out, how much came back. Never the contents.
    // Prefer __ShelfAudit: lockParent seals window.Audit.write as a deny stub.
    const audit = window.__ShelfAudit;
    if (!audit || typeof audit.around !== 'function') {
      return raw(url, { method, headers, body: opts.body || null, params });
    }
    return audit.around({
      kind: 'net',
      action: method.toLowerCase(),
      target: `${serviceId} ${callPath}`.trim(),
      dir: opts.body ? 'both' : 'in',
      out: audit.bytes(opts.body),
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
    services,
    has,
    /** Shell / Incoming / Phone only. Not injected into tools. */
    raw,
    forTool() {
      return { call, test, services, has };
    },
  };

  window.__ShelfNetRaw = raw;
  window.Net = Net;
})();
