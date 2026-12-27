/* ============================================================
   tool-rpc.js — run a loaded tool in a real sandbox.

   The default runner puts a tool in a same-origin iframe and seals the
   globals it can see. That is a consent layer, not a wall: same-origin
   code can still reach parent.* things we forgot (parent.androidBridge).

   Isolated mode (opt-in, Store.ns('_shell') key `isolatedTools`) puts the
   tool in <iframe sandbox="allow-scripts allow-modals">, with NO
   allow-same-origin. The frame gets an opaque origin: it cannot touch
   parent, localStorage, IndexedDB or the Capacitor bridge. Its only way
   out is postMessage, and this file is both ends of that pipe:

     host  (parent window)  resolves a call path against the SEALED API for
                            that tool — the same facades as before, with the
                            tool's identity bound — and replies.
     guest (inside frame)   rebuilds Store / Phone / Net / … as thin proxies
                            from a shape snapshot, so tool code is unchanged.

   Identity is not claimed in the message: the host only listens to
   `ev.source === frame.contentWindow`, which a page cannot forge.

   Behaviour that differs from the default runner (also in AGENTS.md):
     • Store.ns(...).update is get → fn → set on the tool side.
     • Functions passed in (Bus.on, Store.on, Phone.on*) become callbacks;
       the call returns `off`, which can also be awaited for the handle.
     • Incoming.parse* and Audit.bytes/host are async here.
     • localStorage / IndexedDB / cookies do not exist for the tool; use Store.
   Classic script, no deps. Exposes window.ToolRPC.
   ============================================================ */
(function () {
  'use strict';

  /* ---------- pieces that also run INSIDE the frame ----------
     These two functions are copied into the srcdoc with toString():
     they must not reference anything outside themselves. */

  function makeCodec(send, cap, once) {
    var table = new Map();
    var next = 1;
    var NODES = 20000;

    function plain(v) {
      var p = Object.getPrototypeOf(v);
      return p === Object.prototype || p === null;
    }

    function encode(v, ids, depth, budget) {
      depth = depth || 0;
      budget = budget || { n: NODES };
      if (typeof v === 'function') {
        if (table.size >= cap) throw new Error('Too many live callbacks.');
        var id = next++;
        table.set(id, { fn: v, once: once });
        if (ids) ids.push(id);
        return { __shelfFn: id };
      }
      if (v === null || typeof v !== 'object') return v;
      if (depth > 8 || --budget.n < 0) return undefined;
      if (Array.isArray(v)) {
        var arr = [];
        for (var i = 0; i < v.length; i++) arr.push(encode(v[i], ids, depth + 1, budget));
        return arr;
      }
      if (!plain(v)) return v;
      var out = {};
      var ks = Object.keys(v);
      for (var j = 0; j < ks.length; j++) {
        if (ks[j] === '__proto__') continue;
        out[ks[j]] = encode(v[ks[j]], ids, depth + 1, budget);
      }
      return out;
    }

    function decode(v, depth) {
      depth = depth || 0;
      if (v === null || typeof v !== 'object' || depth > 8) return v;
      if (Array.isArray(v)) return v.map(function (x) { return decode(x, depth + 1); });
      var ks = Object.keys(v);
      if (ks.length === 1 && ks[0] === '__shelfFn' && typeof v.__shelfFn === 'number') {
        var fid = v.__shelfFn;
        return function () {
          var args = [];
          for (var i = 0; i < arguments.length; i++) args.push(arguments[i]);
          try { send({ t: 'fn', fn: fid, args: encode(args) }); } catch (_) {}
        };
      }
      if (Object.getPrototypeOf(v) !== Object.prototype && Object.getPrototypeOf(v) !== null) return v;
      var out = {};
      for (var j = 0; j < ks.length; j++) {
        if (ks[j] === '__proto__') continue;
        out[ks[j]] = decode(v[ks[j]], depth + 1);
      }
      return out;
    }

    function runLocal(id, args) {
      var e = table.get(id);
      if (!e) return;
      if (e.once) table.delete(id);
      try { e.fn.apply(null, Array.isArray(args) ? decode(args) : []); } catch (_) {}
    }

    function release(ids) {
      if (!Array.isArray(ids)) return;
      for (var i = 0; i < ids.length; i++) table.delete(ids[i]);
    }

    return { encode: encode, decode: decode, runLocal: runLocal, release: release, table: table };
  }

  /** Builds Store / Phone / … inside the frame from a shape snapshot. */
  function guestFactory(send, shape) {
    var codec = makeCodec(send, 500, false);
    var seq = 0;
    var pending = new Map();
    var TIMEOUT = 120000;

    function fail(m) {
      var e = new Error((m && m.message) || 'Shelf call failed.');
      if (m && m.name) e.name = m.name;
      if (m && m.code) e.code = m.code;
      if (m && m.operation) e.operation = m.operation;
      return e;
    }

    function rpc(path, args, ids) {
      return new Promise(function (resolve, reject) {
        var id = ++seq;
        var wire;
        try { wire = codec.encode(args, ids); } catch (e) { reject(e); return; }
        var timer = setTimeout(function () {
          if (pending.delete(id)) reject(new Error('Shelf did not answer ' + path.join('.') + '.'));
        }, TIMEOUT);
        if (timer && timer.unref) timer.unref();
        pending.set(id, { resolve: resolve, reject: reject, timer: timer });
        try { send({ t: 'call', id: id, path: path, args: wire }); }
        catch (e) { clearTimeout(timer); pending.delete(id); reject(e); }
      });
    }

    function subscribe(path, args) {
      var ids = [];
      var handle = null;
      var cancelled = false;
      var wire;
      // Encode now so a full callback table throws at the call site.
      codec.encode(args.filter(function (a) { return typeof a === 'function'; }), ids);
      var p = rpc(path, args, ids).then(function (h) {
        handle = h;
        if (cancelled && typeof h === 'function') h();
        return h;
      });
      p.catch(function () {});
      var off = function () {
        cancelled = true;
        if (typeof handle === 'function') handle();
        codec.release(ids);
      };
      off.then = function (a, b) { return p.then(a, b); };
      return off;
    }

    function proxyFn(path) {
      return function () {
        var args = [];
        var hasFn = false;
        for (var i = 0; i < arguments.length; i++) {
          args.push(arguments[i]);
          if (typeof arguments[i] === 'function') hasFn = true;
        }
        return hasFn ? subscribe(path, args) : rpc(path, args);
      };
    }

    function build(node, path) {
      if (node === 'f') return proxyFn(path);
      if (node && Object.prototype.hasOwnProperty.call(node, '$v')) return node.$v;
      var out = {};
      var o = (node && node.o) || {};
      Object.keys(o).forEach(function (k) {
        if (k === '__proto__') return;
        out[k] = build(o[k], path.concat(k));
      });
      return out;
    }

    var api = {};
    Object.keys(shape.tree || {}).forEach(function (k) {
      if (k === '__proto__') return;
      api[k] = build(shape.tree[k], [k]);
    });

    /* Store.ns must hand back a db object at once. */
    var DB = ['get', 'set', 'del', 'keys', 'all', 'report', 'send'];
    api.Store = api.Store || {};
    api.Store.ns = function (name) {
      if (typeof name !== 'string' || !name || name.charAt(0) === '_' || name.indexOf(':') >= 0) {
        throw new Error('Namespace must be a name with no colon or leading underscore, e.g. "mytool".');
      }
      var db = { name: name };
      DB.forEach(function (m) {
        db[m] = function () {
          var a = [name];
          for (var i = 0; i < arguments.length; i++) a.push(arguments[i]);
          return rpc(['Store', 'ns', m], a);
        };
      });
      db.update = function (key, fallback, fn) {
        return db.get(key, fallback).then(function (cur) { return fn(cur); })
          .then(function (next) { return db.set(key, next); });
      };
      return db;
    };

    /* Pure helpers stay synchronous. */
    api.Phone = api.Phone || {};
    api.Phone.metresBetween = function (a, b) {
      var R = 6371000, rad = function (d) { return d * Math.PI / 180; };
      var dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
      var h = Math.pow(Math.sin(dLat / 2), 2) +
        Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.pow(Math.sin(dLng / 2), 2);
      return Math.round(2 * R * Math.asin(Math.sqrt(h)));
    };
    var services = shape.services || [];
    var hosts = shape.hosts || [];
    api.Net = api.Net || {};
    api.Net.services = function () { return services.slice(); };
    api.Net.has = function (id) { return services.indexOf(id) >= 0; };
    api.Guard = api.Guard || {};
    api.Guard.enforce = true;
    api.Guard.hosts = function () { return hosts.slice(); };

    function handle(m) {
      if (!m || typeof m !== 'object') return;
      if (m.t === 'ret') {
        var p = pending.get(m.id);
        if (!p) return;
        pending.delete(m.id);
        clearTimeout(p.timer);
        if (m.ok) p.resolve(codec.decode(m.value)); else p.reject(fail(m.error));
      } else if (m.t === 'fn') {
        codec.runLocal(m.fn, m.args);
      }
    }

    return { api: api, handle: handle };
  }

  /* ---------- host side ---------- */

  const BAD = { __proto__: 1, constructor: 1, prototype: 1 };
  const DB_METHODS = ['get', 'set', 'del', 'keys', 'all', 'report', 'send'];
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

  function errorOut(err, op) {
    const e = err || {};
    const out = { message: String(e.message || err || 'Shelf call failed.').slice(0, 2000) };
    if (e.name && e.name !== 'Error') out.name = String(e.name).slice(0, 60);
    if (e.code) out.code = String(e.code).slice(0, 60);
    out.operation = String(e.operation || op || '').slice(0, 120);
    return out;
  }

  function createHost(api, send) {
    const codec = makeCodec(send, 1000, true);

    function safeSend(m, id) {
      try { send(m); return; } catch (_) {}
      try { send(JSON.parse(JSON.stringify(m))); return; } catch (_) {}
      try { send({ t: 'ret', id, ok: false, error: { message: 'Result could not be sent.' } }); } catch (_) {}
    }

    function resolve(path, args) {
      if (!Array.isArray(path) || path.length < 1 || path.length > 5) throw new Error('Unknown call.');
      for (const k of path) {
        if (typeof k !== 'string' || !k || BAD[k]) throw new Error('Unknown call.');
      }
      if (path[0] === 'Store' && path[1] === 'ns') {
        if (path.length !== 3 || DB_METHODS.indexOf(path[2]) < 0) throw new Error('Unknown call.');
        if (!api.Store || typeof api.Store.ns !== 'function') throw new Error('Unknown call.');
        const db = api.Store.ns(args[0]);
        const fn = db && own(db, path[2]) ? db[path[2]] : null;
        if (typeof fn !== 'function') throw new Error('Unknown call.');
        return () => fn.apply(db, args.slice(1));
      }
      let parent = api;
      let cur = api;
      for (const k of path) {
        if (cur === null || typeof cur !== 'object' || !own(cur, k)) throw new Error('Unknown call.');
        parent = cur;
        cur = cur[k];
      }
      if (typeof cur !== 'function') throw new Error('Unknown call.');
      return () => cur.apply(parent, args);
    }

    async function handle(msg) {
      if (!msg || typeof msg !== 'object') return;
      if (msg.t === 'fn') { codec.runLocal(msg.fn, msg.args); return; }
      if (msg.t !== 'call' || typeof msg.id !== 'number') return;
      const id = msg.id;
      const op = Array.isArray(msg.path) ? msg.path.join('.') : '';
      try {
        let args = codec.decode(msg.args);
        if (!Array.isArray(args)) args = [];
        if (args.length > 50) throw new Error('Too many arguments.');
        const run = resolve(msg.path, args);
        const value = await run();
        safeSend({ t: 'ret', id, ok: true, value: codec.encode(value) }, id);
      } catch (err) {
        safeSend({ t: 'ret', id, ok: false, error: errorOut(err, op) }, id);
      }
    }

    return { handle, codec };
  }

  /* ---------- the shape the guest is built from ---------- */

  function jsonable(v) {
    try { JSON.stringify(v); return true; } catch (_) { return false; }
  }

  function walk(o, depth) {
    const out = {};
    for (const k of Object.keys(o)) {
      if (BAD[k]) continue;
      let v;
      try { v = o[k]; } catch (_) { continue; }
      if (typeof v === 'function') out[k] = 'f';
      else if (v === undefined) continue;
      else if (v !== null && typeof v === 'object' && !Array.isArray(v)) {
        if (depth < 5) out[k] = { o: walk(v, depth + 1) };
      } else if (jsonable(v)) out[k] = { $v: v };
    }
    return out;
  }

  function cleanServices(src) {
    const out = {};
    for (const id of Object.keys(src || {})) {
      const svc = src[id];
      if (!svc || typeof svc !== 'object') continue;
      const c = {};
      for (const k of Object.keys(svc)) {
        if (k === 'builtinKey' || typeof svc[k] === 'function') continue;
        c[k] = svc[k];
      }
      try { out[id] = JSON.parse(JSON.stringify(c)); } catch (_) {}
    }
    return out;
  }

  function describe(api) {
    const tree = {};
    for (const k of Object.keys(api || {})) {
      if (BAD[k]) continue;
      const v = api[k];
      if (k === 'SERVICES') { tree[k] = { $v: cleanServices(v) }; continue; }
      if (typeof v === 'function') tree[k] = 'f';
      else if (v && typeof v === 'object') tree[k] = { o: walk(v, 1) };
    }
    let services = [];
    let hosts = [];
    try { services = api.Net && api.Net.services ? api.Net.services() : []; } catch (_) {}
    try { hosts = api.Guard && api.Guard.hosts ? api.Guard.hosts() : []; } catch (_) {}
    return { tree, services: Array.isArray(services) ? services : [], hosts: Array.isArray(hosts) ? hosts : [] };
  }

  /* ---------- wiring ---------- */

  /** No allow-same-origin: that one word is the whole point. */
  const SANDBOX = 'allow-scripts allow-modals';

  function attach(win, frame, api) {
    const host = createHost(api, (m) => {
      const w = frame.contentWindow;
      // An opaque-origin frame can only be addressed with '*'. The target is
      // our own iframe's window object, not a URL, so nothing else receives it.
      if (w) w.postMessage(m, '*');
    });
    function onMessage(ev) {
      if (!ev || !frame.contentWindow || ev.source !== frame.contentWindow) return;
      host.handle(ev.data);
    }
    win.addEventListener('message', onMessage);
    return { host, stop() { win.removeEventListener('message', onMessage); } };
  }

  const lit = (v) => JSON.stringify(v).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');

  function guestScript(shape, opts) {
    opts = opts || {};
    return (
      '<script>(function(){' +
      makeCodec.toString() + ';' + guestFactory.toString() + ';' +
      'var g=guestFactory(function(m){parent.postMessage(m,"*");},' + lit(shape) + ');' +
      'window.addEventListener("message",function(e){if(e.source===parent)g.handle(e.data);});' +
      'var a=g.api;for(var k in a)window[k]=a[k];' +
      'window.__app=' + lit(String(opts.app || 'file:tool')) + ';' +
      'window.__shelfBackgroundMode=' + (opts.background ? 'true' : 'false') + ';' +
      'window.__shelfWake=' + lit(opts.wake && typeof opts.wake === 'object' ? opts.wake : null) + ';' +
      '})();</' + 'script>'
    );
  }

  /* Runs INSIDE the tool frame (inlined via toString). The system back button belongs to
     the tool: the shell posts it in and this walks back through whatever the tool can go
     back from, most specific first, and otherwise does nothing. It never leaves the tool;
     only Shelf's own control (the grab bar) does that.
       1. a "shelfback" event the tool can claim (preventDefault)
       2. an open <dialog>
       3. history this document created itself (hash steps), never an earlier entry
       4. an on-screen back or close control: [data-shelf-back], [data-back], #back, .back,
          aria-label/title "Back" or "Close", or a button that reads Back / Close / <- / x   */
  function frameBack() {
    // Only history THIS document made counts. The frame's session history can still hold the
    // previous tool's entries, so "can go back" must never mean "any earlier entry".
    var nav = window.navigation, hasNav = !!(nav && nav.currentEntry);
    var baseIdx = hasNav ? nav.currentEntry.index : 0;
    var depth = 0, going = false, loaded = false;
    addEventListener('load', function () { setTimeout(function () { loaded = true; }, 0); });
    addEventListener('hashchange', function () {
      if (going) { going = false; if (depth > 0) depth--; }
      else if (loaded) depth++;           // before load a hash change is a replace, not a step
    });
    addEventListener('message', function (e) {
      if (e.source !== parent || !e.data || e.data.__shelfBack !== 1) return;
      if (dispatchEvent(new Event('shelfback', { cancelable: true })) === false) return;
      try {
        var dlg = document.querySelector('dialog[open]');
        if (dlg && dlg.close) { dlg.close(); return; }
      } catch (_) {}
      try {
        if (hasNav ? nav.currentEntry.index > baseIdx : depth > 0) {
          going = true; setTimeout(function () { going = false; }, 400);
          history.back();
          return;
        }
      } catch (_) {}
      try {
        var usable = function (el) {
          if (el.disabled) return false;
          var r = el.getBoundingClientRect(), s = getComputedStyle(el);
          if (!(r.width > 0 && r.height > 0) || s.visibility === 'hidden') return false;
          // a link that would navigate away is not a "back" inside the tool
          var h = el.tagName === 'A' ? el.getAttribute('href') : null;
          return !(h && !/^(#|javascript:)/i.test(h));
        };
        var tryClick = function (list) {
          for (var i = list.length - 1; i >= 0; i--) if (usable(list[i])) { list[i].click(); return true; }
          return false;
        };
        var sels = ['[data-shelf-back]', '[data-back]', '#back', '.back',
          '[aria-label="Back" i]', '[title="Back" i]', '[aria-label="Close" i]', '[title="Close" i]'];
        for (var k = 0; k < sels.length; k++) if (tryClick(document.querySelectorAll(sels[k]))) return;
        var words = /^(\u2190|\u2039|\u2190 back|\u2039 back|back|close|\u00d7|\u2715)$/i;
        var all = [].filter.call(document.querySelectorAll('button,a,[role=button]'), function (el) {
          return words.test((el.textContent || '').trim());
        });
        tryClick(all);
      } catch (_) {}
    });
  }

  /* Runs INSIDE the tool frame (inlined via toString). Tells the runner what colour the
     tool has at the very top and very bottom of the screen, so the phone's status and
     navigation bars can match it. Samples what is actually painted there (a header, a
     tab bar) before falling back to the page background. Colours only, nothing else. */
  function frameBars() {
    var solid = function (c) {
      var m = /^rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)(?:[,\s/]+([\d.]+%?))?\s*\)$/i.exec(c || '');
      if (!m) return null;
      var a = m[4] === undefined ? 1 : parseFloat(m[4]);
      if (/%$/.test(m[4] || '')) a /= 100;
      return a < 0.5 ? null : 'rgb(' + m[1] + ',' + m[2] + ',' + m[3] + ')';
    };
    var at = function (y) {
      var el = null;
      try { el = document.elementFromPoint(Math.max(1, innerWidth / 2), y); } catch (_) {}
      for (; el; el = el.parentElement) {
        var c = solid(getComputedStyle(el).backgroundColor);
        if (c) return c;
      }
      // the canvas: html's colour, or body's when html has none (it propagates)
      return solid(getComputedStyle(document.documentElement).backgroundColor) ||
        solid(document.body && getComputedStyle(document.body).backgroundColor) || 'rgb(255,255,255)';
    };
    var last = '', timer = 0;
    function send() {
      timer = 0;
      var top = at(2), bot = at(Math.max(2, innerHeight - 2)), k = top + '|' + bot;
      if (k === last) return;
      last = k;
      try { parent.postMessage({ __shelfBars: 1, top: top, bottom: bot }, '*'); } catch (_) {}
    }
    var later = function () { if (!timer) timer = setTimeout(send, 120); };
    addEventListener('load', function () { later(); setTimeout(send, 600); });
    addEventListener('resize', later);
    addEventListener('scroll', later, { passive: true });
    addEventListener('transitionend', later, true);
    addEventListener('click', later, true);
    document.addEventListener('DOMContentLoaded', function () {
      if (window.MutationObserver) {
        new MutationObserver(later).observe(document.documentElement,
          { attributes: true, attributeFilter: ['class', 'style', 'data-theme'], subtree: true, childList: true });
      }
      later();
    });
  }

  /* Fit, adapt and back: a tool owns the whole screen, so make sure its page fits it.
     CSS keeps media and wide blocks inside the width; the script shrinks a
     page that is still wider than the screen (a desktop-width layout) to fit,
     and re-checks on rotate/resize. It only ever shrinks, never past 50%. */
  function fitSnippet() {
    return (
      '<style>html{-webkit-text-size-adjust:100%;text-size-adjust:100%}' +
      'body{overflow-wrap:break-word}' +
      'img,video,svg,iframe,table,pre,textarea{max-width:100%}img,video{height:auto}</style>' +
      '<script>(function(){var d=document.documentElement,t,lw=0,lc=0;' +
      'function fit(){var z=d.style.zoom;d.style.zoom="";var w=d.clientWidth,b=document.body,' +
      's=Math.max(d.scrollWidth,b?b.scrollWidth:0);' +
      'if(s===lw&&w===lc){d.style.zoom=z;return;}lw=s;lc=w;' +
      'if(w&&s>w+1)d.style.zoom=Math.max(.5,w/s);}' +
      'function later(){clearTimeout(t);t=setTimeout(fit,120);}' +
      'addEventListener("load",function(){fit();setTimeout(fit,400);' +
      'if(window.ResizeObserver&&document.body)new ResizeObserver(later).observe(document.body);});' +
      'addEventListener("resize",later);addEventListener("orientationchange",later);' +
      '(' + frameBack.toString() + ')();' +
      '(' + frameBars.toString() + ')();' +
      '})();</' + 'script>'
    );
  }

  const noClose = (s, tag) => String(s || '').replace(new RegExp('</(' + tag + ')', 'gi'), '<\\/$1');

  /** The whole srcdoc. Everything is inline: an opaque origin cannot load ../lib/*. */
  function isolatedDoc(o) {
    const csp =
      '<meta http-equiv="Content-Security-Policy" content="' +
      "default-src 'none'; base-uri 'none'; form-action 'none'; frame-src 'none'; " +
      "object-src 'none'; worker-src 'none'; connect-src 'none'; font-src 'none'; " +
      "img-src data: blob:; media-src data: blob:; " +
      "style-src 'unsafe-inline'; script-src 'unsafe-inline';" +
      '">';
    const guard = o.guardJs ? '<script>' + noClose(o.guardJs, 'script') + '</' + 'script>' : '';
    const css = '<style>' + noClose(o.css, 'style') + '</style>' +
      // html{background:none}: shell.css paints html, which stops a tool's body background
      // from filling the screen. A tool's own html rule still wins (it comes later).
      '<style>html{background:none}html,body{max-width:none!important;margin:0!important;' +
      'padding:0!important;min-height:100%;}</style>' +
      fitSnippet();
    return csp + guestScript(o.shape, o) + (o.extraScript || '') + guard + css + (o.html || '');
  }

  const cache = {};
  async function fetchText(href) {
    if (!cache[href]) cache[href] = fetch(href).then(r => r.text());
    return cache[href];
  }

  async function enabled() {
    try {
      const S = window.Store;
      const db = (S.__ns || S.ns)('_shell');
      return (await db.get('isolatedTools', false)) === true;
    } catch (_) { return false; }
  }

  window.ToolRPC = {
    createHost, createGuest: guestFactory, describe, attach, guestScript, isolatedDoc, fitSnippet,
    fetchText, enabled, SANDBOX,
  };
})();
