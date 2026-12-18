/* ============================================================
   bridge.js — let a live https site use Shelf when opened inside it.
   Classic script. Exposes window.ShelfBridge. Load on the parent
   (run-hosted.html), not inside the remote page.

   Remote pages cannot receive Store/Phone via injection (cross-origin).
   They postMessage here; we call Phone / Store / Net / Accounts / Jobs
   and reply. Only the origin registered for that hosted app is accepted.

   Guest script for the website: vendor/shelf-bridge.js (copy into the
   Firebase / hosted project and <script src> it).
   ============================================================ */
(function () {
  'use strict';

  // Phone calls the bridge can reach, by the grant group that opens them.
  // Default deny: a live site gets only `basic` until the user approves more.
  const BASIC_PHONE = ['notify', 'tap', 'copy', 'share', 'online', 'device', 'speak', 'directions', 'showOnMap'];
  const PHONE_GROUP = [
    'remind', 'cancelReminder', 'reminders', 'alarm', 'openAlarms', 'photo', 'scan', 'listen',
    'shareFile', 'paste', 'where', 'keepAwake', 'allowSleep', 'open', 'dial', 'text', 'contacts',
    'messages', 'capture', 'addEvent', 'listEvents', 'listCalendars', 'saveFile', 'pickFile',
    'watchOrientation', 'watchHeading', 'allow', 'status',
  ];
  const POWER_PHONE = [
    'usage', 'usageActive', 'notifyMute', 'notifyUnmute', 'overlayShow', 'overlayHide',
    'launchArm', 'launchDisarm', 'launchStatus', 'launchIntercept', 'settingsOpen',
    'launchRules', 'launchRulesClear', 'launchLock', 'launchAllow', 'apps',
    'grayscale', 'grayscaleLevel', 'grayscaleMode', 'requireDoor',
  ];

  const GROUPS = {
    basic: 'Notify, copy, share, speak, directions, and its own private storage.',
    phone: 'Camera, scanner, location, contacts, messages, calendar, files you pick, reminders, alarms.',
    power: 'Screen overlays, app-launch blocking, muting notifications, usage stats, grayscale.',
    net: 'Send requests through your connected services (Net.call).',
    accounts: 'Use your connected accounts (Google sign-in credential).',
    jobs: 'Schedule background work.',
    sync: 'Outbox, hub and inbox.',
    fs: 'Read and write files in its own folder on the phone.',
    shared: 'Publish and read data shared between tools.',
  };

  const OP_GROUP = {};
  BASIC_PHONE.forEach(n => { OP_GROUP['Phone.' + n] = 'basic'; });
  PHONE_GROUP.forEach(n => { OP_GROUP['Phone.' + n] = 'phone'; });
  POWER_PHONE.forEach(n => { OP_GROUP['Phone.' + n] = 'power'; });
  OP_GROUP['Phone.isNative'] = 'basic';
  OP_GROUP['Phone.ocr.recognize'] = 'phone';
  OP_GROUP['Phone.camera.capture'] = 'phone';
  ['read', 'write', 'uri'].forEach(m => { OP_GROUP['Phone.fs.' + m] = 'fs'; });
  OP_GROUP['Net.call'] = 'net';
  OP_GROUP['Shelf.ping'] = OP_GROUP.ping = 'basic';
  OP_GROUP['Shelf.grants'] = OP_GROUP['Shelf.request'] = OP_GROUP['Shelf.tile'] = 'basic';
  OP_GROUP['Store.publish'] = OP_GROUP['Store.shared'] = 'shared';
  ['publish', 'on', 'get'].forEach(m => { OP_GROUP['Bus.' + m] = 'shared'; });
  ['has', 'connect', 'ensure', 'disconnect', 'profile', 'authCredential'].forEach(m => { OP_GROUP['Accounts.' + m] = 'accounts'; });
  ['arm', 'cancel', 'list', 'run', 'registerBackgroundTask', 'cancelBackgroundTask',
    'backgroundCheckComplete', 'listBackgroundTasks'].forEach(m => { OP_GROUP['Jobs.' + m] = 'jobs'; });
  ['subscribe', 'unsubscribe', 'list', 'recent', 'status'].forEach(m => { OP_GROUP['Inbox.' + m] = 'sync'; });
  ['push', 'attach', 'flush', 'pending', 'status', 'watermark', 'hasKey'].forEach(m => { OP_GROUP['Outbox.' + m] = 'sync'; });
  ['refresh', 'digest', 'snapshot', 'acks', 'status'].forEach(m => { OP_GROUP['Hub.' + m] = 'sync'; });

  const STORE_METHODS = new Set(['get', 'set', 'del', 'update', 'keys', 'all', 'report', 'send']);

  function groupOf(op) {
    op = String(op || '');
    const norm = op.replace(/^store\./i, 'Store.');
    if (OP_GROUP[norm]) return OP_GROUP[norm];
    const m = /^Store\.ns\.(\w+)$/.exec(norm);
    if (m && STORE_METHODS.has(m[1])) return 'basic';
    return null;
  }

  function knownGrants(list) {
    const out = [];
    for (const g of Array.isArray(list) ? list : []) {
      if (typeof g === 'string' && g !== 'basic' && GROUPS[g] && out.indexOf(g) < 0) out.push(g);
    }
    return out;
  }

  /** One short, stable folder / namespace stem per site origin. */
  function siteStem(site) {
    const origin = String(site || 'unknown');
    let h = 5381;
    for (let i = 0; i < origin.length; i++) h = ((h * 33) ^ origin.charCodeAt(i)) >>> 0;
    const host = origin.replace(/^[a-z]+:\/\//i, '').toLowerCase().replace(/[^a-z0-9.-]+/g, '-').replace(/^[-.]+/, '').slice(0, 40) || 'site';
    return host + '-' + ('000000' + h.toString(16)).slice(-6);
  }

  function sitePath(site, p, label) {
    if (typeof p !== 'string' || !p || p.length > 400 || p.charAt(0) === '/' ||
        /[\\\u0000-\u001f]/.test(p) || p.split('/').some(seg => seg === '' || seg === '.' || seg === '..')) {
      throw new Error(label + ' needs a relative path inside the site folder (no .., no leading /).');
    }
    return 'sites/' + siteStem(site) + '/' + p;
  }

  function siteDir(opts, label) {
    const d = opts && typeof opts === 'object' && opts.directory != null ? String(opts.directory) : 'DATA';
    if (d !== 'DATA' && d !== 'CACHE') throw new Error(label + ' directory must be DATA or CACHE.');
    return d;
  }

  function notGranted(group, op) {
    const err = new Error('This site has not been granted "' + group + '" (' + op + '). Call Shelf.request(["' + group + '"]) and the user decides.');
    err.code = 'not_granted';
    return err;
  }

  function originOf(url) {
    try { return new URL(url).origin; } catch (_) { return null; }
  }

  function reply(source, origin, id, payload) {
    try {
      source.postMessage(Object.assign({ shelf: 1, id }, payload), origin);
    } catch (_) {}
  }

  async function runOp(op, args, ctx) {
    args = Array.isArray(args) ? args : [];
    ctx = ctx || {};
    op = String(op || '');
    const have = knownGrants(typeof ctx.grants === 'function' ? ctx.grants() : ctx.grants);
    const grants = ['basic'].concat(have);

    if (op === 'Shelf.ping' || op === 'ping') {
      return { ok: true, isNative: !!(window.Phone && Phone.isNative), app: window.__app || null };
    }
    if (op === 'Shelf.grants') return grants;
    if (op === 'Shelf.request') {
      const want = knownGrants(args[0]);
      if (!want.length || typeof ctx.request !== 'function') return grants;
      const got = await ctx.request(want);
      return ['basic'].concat(knownGrants(got));
    }

    if (op === 'Shelf.tile') {
      // Look of this site's own tile on the home screen. Presentation only.
      if (!ctx.appId) throw new Error('Shelf.tile only works for a site opened from My files.');
      if (!window.Incoming || !Incoming.setTile) throw new Error('Tiles are not available.');
      return await Incoming.setTile(ctx.appId, args[0]);
    }

    const norm = op.replace(/^store\./i, 'Store.');
    const group = groupOf(norm);
    if (!group) throw new Error('Bridge refused unknown op: ' + op);
    if (group !== 'basic' && have.indexOf(group) < 0) throw notGranted(group, op);

    const site = ctx.site;

    if (norm.indexOf('Phone.') === 0 && !/^Phone\.(fs|ocr|camera)\./.test(norm)) {
      if (!window.Phone) throw new Error('Phone is not available.');
      const name = norm.slice(6);
      if (name === 'isNative') return !!Phone.isNative;
      const fn = Phone[name];
      if (typeof fn !== 'function') throw new Error('Unknown Phone call: ' + op);
      return await fn.apply(Phone, args);
    }

    if (group === 'fs') {
      if (!window.Phone || !Phone.fs) throw new Error('Phone.fs is not available.');
      const method = norm.split('.')[2];
      const label = 'Phone.fs.' + method;
      const rel = sitePath(site, args[0], label);
      if (method === 'write') {
        const o = args[2];
        return await Phone.fs.write(rel, args[1], Object.assign({}, o && typeof o === 'object' ? o : {}, { directory: siteDir(o, label) }));
      }
      const o = args[1];
      return await Phone.fs[method](rel, Object.assign({}, o && typeof o === 'object' ? o : {}, { directory: siteDir(o, label) }));
    }

    if (norm === 'Phone.ocr.recognize') {
      if (!window.Phone || !Phone.ocr) throw new Error('Phone.ocr is not available.');
      return await Phone.ocr.recognize(args[0]);
    }
    if (norm === 'Phone.camera.capture') {
      if (!window.Phone || !Phone.camera) throw new Error('Phone.camera is not available.');
      return await Phone.camera.capture(args[0] || {});
    }

    if (norm.indexOf('Outbox.') === 0 || norm.indexOf('Hub.') === 0 || norm.indexOf('Inbox.') === 0 ||
        norm.indexOf('Jobs.') === 0 || norm.indexOf('Accounts.') === 0) {
      const [lib, method] = norm.split('.');
      if (!window[lib]) throw new Error(lib + ' is not available.');
      // accessToken / require stay off the bridge. authCredential is the
      // deliberate door for live sites that need Firebase Google sign-in.
      return await window[lib][method].apply(window[lib], args);
    }

    if (norm === 'Net.call') {
      if (!window.Net) throw new Error('Net is not available.');
      return await Net.call(args[0], args[1], args[2] || {});
    }

    if (norm.indexOf('Store.') === 0) {
      if (!window.Store) throw new Error('Store is not available.');
      const parts = norm.split('.');
      if (parts[1] === 'publish') return await Store.publish(args[0], args[1], args[2]);
      if (parts[1] === 'shared') return await Store.shared(args[0], args[1], args[2]);
      const ns = args[0];
      if (typeof ns !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$/.test(ns)) {
        throw new Error('Store.ns needs a namespace of letters, digits, - or _ (max 40, no leading underscore).');
      }
      const method = parts[2];
      if (method === 'update') {
        throw new Error('Store.update cannot cross the bridge (no functions). Use get/set.');
      }
      // Each site gets its own prefix, so it can never touch another site's or the shell's data.
      const db = Store.ns('site-' + siteStem(site) + '-' + ns);
      return await db[method].apply(db, args.slice(1));
    }

    if (norm.indexOf('Bus.') === 0) {
      if (!window.Bus) throw new Error('Bus is not available.');
      const name = norm.split('.')[1];
      if (name === 'on') throw new Error('Bus.on cannot cross the bridge (no functions). Use Bus.get for last value.');
      return await Bus[name].apply(Bus, args);
    }

    throw new Error('Bridge refused unknown op: ' + op);
  }

  /**
   * Start listening. allowedOrigin is the https origin of the iframe site
   * (e.g. https://ask-a-question-56c20.web.app).
   */
  function listen({ allowedOrigin, targetWindow, appId, grants, request } = {}) {
    if (!allowedOrigin) throw new Error('Bridge needs allowedOrigin.');
    const origin = String(allowedOrigin).replace(/\/$/, '');

    async function onMessage(ev) {
      if (!ev || ev.origin !== origin) return;
      if (targetWindow && ev.source !== targetWindow) return;
      const data = ev.data;
      if (!data || data.shelf !== 1 || data.id == null) return;
      if (data.reply) return; // ignore our own replies if echoed

      const id = data.id;
      const op = data.op;
      try {
        const ctx = {
          site: origin,
          appId,
          grants: typeof grants === 'function' ? grants : () => grants || [],
          request: request ? (g) => request(g, origin) : null,
        };
        const result = await runOp(op, data.args, ctx);
        reply(ev.source, ev.origin, id, { ok: true, result, reply: true });
        if (window.Audit && Audit.write) {
          Audit.write({
            kind: 'bridge', action: 'ok', target: op, dir: 'local',
            note: origin,
          });
        }
      } catch (err) {
        reply(ev.source, ev.origin, id, {
          ok: false,
          error: (err && err.message) || String(err),
          errorCode: (err && err.code) || 'shelf_error',
          operation: op,
          reply: true,
        });
        if (window.Audit && Audit.write) {
          Audit.write({
            kind: 'bridge', action: 'err', target: op, dir: 'local',
            ok: false, note: origin,
          });
        }
      }
    }

    window.addEventListener('message', onMessage);
    const eventStops = [];
    const sendEvent = (name, payload) => {
      if (!targetWindow) return;
      try {
        targetWindow.postMessage({ shelf: 1, event: name, payload }, origin);
      } catch (_) {}
    };
    if (window.Incoming && Incoming.onShare) {
      eventStops.push(Incoming.onShare(payload => sendEvent('share', payload)));
    }
    if (window.Phone && Phone.onAppUrl) {
      eventStops.push(Phone.onAppUrl(payload => sendEvent('appUrl', payload)));
    }
    return function stop() {
      window.removeEventListener('message', onMessage);
      for (const off of eventStops) {
        try { if (typeof off === 'function') off(); } catch (_) {}
      }
    };
  }

  window.ShelfBridge = { listen, originOf, runOp, groupOf, GROUPS };
})();
