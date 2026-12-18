/* ============================================================
   guard.js — nothing leaves this app without going through it.
   Exposes window.Guard. Load FIRST, before everything else.

   The rule is that apps don't reach outside on their own. They ask
   the shell, the shell makes the call, the shell writes it down.

   This file is what makes that true instead of merely written down.
   It replaces fetch, XMLHttpRequest, sendBeacon, WebSocket and
   EventSource with versions that refuse every non-local URL.
   Outside hosts — even ones listed in SERVICES — must go through
   Net.call (which uses CapacitorHttp / the unguarded raw fetch).

   Loading anything locally still works exactly as before.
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

  /** Hosts registered as services (for diagnostics / Activity). */
  function known() {
    const hosts = new Set(extra);
    for (const svc of Object.values(window.SERVICES || {})) {
      if (!svc.base) continue;
      try { hosts.add(new URL(svc.base).host); } catch (_) {}
    }
    return hosts;
  }

  /** Normalize fetch/XHR/WS inputs to a URL string. */
  function urlOf(input) {
    if (input == null) return '';
    if (typeof input === 'string') return input;
    if (typeof URL !== 'undefined' && input instanceof URL) return input.href;
    if (typeof input === 'object') {
      if (typeof input.url === 'string') return input.url;     // Request
      if (typeof input.href === 'string') return input.href;   // URL-like
    }
    try { return String(input); } catch (_) { return ''; }
  }

  function isLocal(url) {
    try {
      const u = new URL(url, location.href);
      if (u.origin === location.origin) return true;
      // Same-origin is handled above (Capacitor serves the app from localhost).
      // Other localhost ports/hosts are NOT local: they'd bypass Net.call.
      return ['capacitor:', 'file:', 'blob:', 'data:'].includes(u.protocol);
    } catch (_) {
      // Unparseable → refuse. Never treat parse failure as local.
      return false;
    }
  }

  function refuse(url, how) {
    const audit = window.__ShelfAudit;
    const h = (audit && audit.host) ? audit.host(url) : String(url).slice(0, 60);
    if (audit && typeof audit.write === 'function') {
      try {
        audit.write({
          kind: 'blocked',
          action: how,
          target: h,
          dir: 'out',
          ok: false,
          note: 'Direct call out of the app — refused.',
        });
      } catch (_) { /* logging must never break the refuse path */ }
    }
    const e = new Error(
      `Blocked: this app tried to reach ${h} on its own.\n` +
      `Apps don't make outside calls directly — use Net.call('<service>', ...) instead. ` +
      `If ${h} should be reachable, add it under Connect → Connections.`
    );
    e.blocked = h;
    return e;
  }

  // True one-door: only same-origin / local schemes pass the patched APIs.
  // Known service hosts still go out via Net.call → CapacitorHttp / rawFetch.
  const allowed = url => isLocal(url);

  /* ---------- fetch ---------- */
  window.fetch = function (input, init) {
    const url = urlOf(input);
    if (Guard.enforce && !allowed(url)) return Promise.reject(refuse(url, 'fetch'));
    return realFetch(input, init);
  };

  /* ---------- XMLHttpRequest ---------- */
  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    this.__url = urlOf(url);
    return RealXHROpen.call(this, method, url, ...rest);
  };
  XMLHttpRequest.prototype.send = function (...args) {
    if (Guard.enforce && !allowed(this.__url)) throw refuse(this.__url, 'xhr');
    return RealXHRSend.apply(this, args);
  };

  /* ---------- sockets and streams ---------- */
  if (RealWS) {
    window.WebSocket = function (url, protocols) {
      const u = urlOf(url);
      if (Guard.enforce && !allowed(u)) throw refuse(u, 'websocket');
      return new RealWS(url, protocols);
    };
    window.WebSocket.prototype = RealWS.prototype;
    ['CONNECTING', 'OPEN', 'CLOSING', 'CLOSED'].forEach(k => { window.WebSocket[k] = RealWS[k]; });
  }

  if (RealES) {
    window.EventSource = function (url, cfg) {
      const u = urlOf(url);
      if (Guard.enforce && !allowed(u)) throw refuse(u, 'eventsource');
      return new RealES(url, cfg);
    };
    window.EventSource.prototype = RealES.prototype;
  }

  if (realBeacon) {
    navigator.sendBeacon = function (url, data) {
      const u = urlOf(url);
      if (Guard.enforce && !allowed(u)) { refuse(u, 'beacon'); return false; }
      return realBeacon(url, data);
    };
  }

  const Guard = {
    /** Set false only while debugging. It should ship true. */
    enforce: true,

    /** The unguarded fetch. net.js uses this — never exposed inside a loaded tool. */
    rawFetch: null,

    /** Hosts allowed without a full service entry. Rare — prefer services.js. */
    allow(...hosts) { hosts.flat().forEach(h => extra.add(h)); },

    /** Everywhere this app currently lists as a service host (diagnostics). */
    hosts() { return [...known()].sort(); },

    /** Test helpers / ToolAPI. */
    urlOf,
    isLocal,
    allowed,
  };

  // Loaded tools set __app = file:… before this script runs (run.html shim).
  // They must not receive the unguarded fetch handle.
  const inTool = String(window.__app || '').indexOf('file:') === 0;
  if (!inTool) {
    Guard.rawFetch = realFetch;
    window.__ShelfRawFetch = realFetch;
  }
  window.Guard = Guard;
})();
