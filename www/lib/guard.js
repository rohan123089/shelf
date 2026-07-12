/* ============================================================
   guard.js — nothing leaves this app without going through it.
   Exposes window.Guard. Load FIRST, before everything else.

   The rule is that apps don't reach outside on their own. They ask
   the shell, the shell makes the call, the shell writes it down.

   This file is what makes that true instead of merely written down.
   It replaces fetch, XMLHttpRequest, sendBeacon, WebSocket and
   EventSource with versions that refuse to talk to any host the
   shell doesn't know about. A pasted-in tracking script, a CDN link
   someone forgot to strip, an app quietly phoning home — all of it
   stops here, and gets a line in the log saying it tried.

   Loading anything locally still works exactly as before. Only
   calls leaving the phone are checked.

   To let a new host through, put its service in lib/services.js —
   that's what makes a host known. Nothing else needs doing.
   ============================================================ */
(function () {
  'use strict';

  const realFetch = window.fetch ? window.fetch.bind(window) : null;
  const RealXHROpen = XMLHttpRequest.prototype.open;
  const RealXHRSend = XMLHttpRequest.prototype.send;
  const RealWS = window.WebSocket;
  const RealES = window.EventSource;
  const realBeacon = navigator.sendBeacon && navigator.sendBeacon.bind(navigator);

  const extra = new Set();

  /** Hosts the shell is allowed to talk to. Comes from services.js. */
  function known() {
    const hosts = new Set(extra);
    for (const svc of Object.values(window.SERVICES || {})) {
      if (!svc.base) continue;
      try { hosts.add(new URL(svc.base).host); } catch (_) {}
    }
    return hosts;
  }

  function isLocal(url) {
    try {
      const u = new URL(url, location.href);
      if (u.origin === location.origin) return true;
      return ['capacitor:', 'file:', 'blob:', 'data:'].includes(u.protocol) ||
             ['localhost', '127.0.0.1'].includes(u.hostname);
    } catch (_) {
      return true;                        // relative path, can't be external
    }
  }

  function refuse(url, how) {
    const h = Audit.host(url);
    Audit.write({
      kind: 'blocked',
      action: how,
      target: h,
      dir: 'out',
      ok: false,
      note: 'Direct call out of the app — refused.',
    });
    const e = new Error(
      `Blocked: this app tried to reach ${h} on its own.\n` +
      `Apps don't make outside calls directly — use Net.call('<service>', ...) instead. ` +
      `If ${h} should be reachable, add it to lib/services.js.`
    );
    e.blocked = h;
    return e;
  }

  const allowed = url => isLocal(url) || known().has(Audit.host(url));

  /* ---------- fetch ---------- */
  window.fetch = function (input, init) {
    const url = typeof input === 'string' ? input : (input && input.url) || '';
    if (Guard.enforce && !allowed(url)) return Promise.reject(refuse(url, 'fetch'));
    return realFetch(input, init);
  };

  /* ---------- XMLHttpRequest ---------- */
  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    this.__url = url;
    return RealXHROpen.call(this, method, url, ...rest);
  };
  XMLHttpRequest.prototype.send = function (...args) {
    if (Guard.enforce && !allowed(this.__url)) throw refuse(this.__url, 'xhr');
    return RealXHRSend.apply(this, args);
  };

  /* ---------- sockets and streams ---------- */
  if (RealWS) {
    window.WebSocket = function (url, protocols) {
      if (Guard.enforce && !allowed(url)) throw refuse(url, 'websocket');
      return new RealWS(url, protocols);
    };
    window.WebSocket.prototype = RealWS.prototype;
  }

  if (RealES) {
    window.EventSource = function (url, cfg) {
      if (Guard.enforce && !allowed(url)) throw refuse(url, 'eventsource');
      return new RealES(url, cfg);
    };
    window.EventSource.prototype = RealES.prototype;
  }

  if (realBeacon) {
    navigator.sendBeacon = function (url, data) {
      if (Guard.enforce && !allowed(url)) { refuse(url, 'beacon'); return false; }
      return realBeacon(url, data);
    };
  }

  const Guard = {
    /** Set false only while debugging. It should ship true. */
    enforce: true,

    /** The unguarded fetch. net.js uses this — it's the one path that's allowed out. */
    rawFetch: realFetch,

    /** Hosts allowed without a full service entry. Rare — prefer services.js. */
    allow(...hosts) { hosts.flat().forEach(h => extra.add(h)); },

    /** Everywhere this app is currently permitted to reach. */
    hosts() { return [...known()].sort(); },
  };

  window.Guard = Guard;
})();
