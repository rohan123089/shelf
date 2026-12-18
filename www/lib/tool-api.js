/* ============================================================
   tool-api.js — what a loaded HTML tool is allowed to see.
   Exposes window.ToolAPI. Load after Net / Keys / Accounts / Connections.

   My files tools run in a same-origin iframe, so they can reach
   parent.*. This module builds sealed facades and, while a tool is
   open, replaces the parent globals with the same seals so
   parent.Keys.get / parent.Net.raw / parent.Guard.rawFetch fail closed.
   ============================================================ */
(function () {
  'use strict';

  function deny(what) {
    return function () {
      throw new Error(
        what + ' is not available to tools. ' +
        'Use Net.call, Phone.*, Store.ns("yourtool"), Store.publish/shared, Bus, Jobs, Outbox, Hub, or Inbox.'
      );
    };
  }

  function readOnlyServices(src) {
    return new Proxy(src || {}, {
      set() {
        throw new Error('Tools cannot change SERVICES. Add a connection under Connect.');
      },
      deleteProperty() {
        throw new Error('Tools cannot change SERVICES. Add a connection under Connect.');
      },
      defineProperty() { return false; },
      setPrototypeOf() { return false; },
    });
  }

  function storeForTool(Store) {
    return {
      ns(name) {
        if (!name || String(name).charAt(0) === '_') {
          throw new Error(
            'Tools cannot use shell namespaces. Pick a name like "mytool".'
          );
        }
        return Store.ns(name);
      },
      on: Store.on ? Store.on.bind(Store) : undefined,
      publish: Store.publish ? (...a) => Store.publish(...a) : undefined,
      shared: Store.shared ? (...a) => Store.shared(...a) : undefined,
      // grantManifest / grants / __* stay on the shell
    };
  }

  function busForTool(Bus) {
    if (!Bus) return undefined;
    return {
      publish: (...a) => Bus.publish(...a),
      on: (...a) => Bus.on(...a),
      get: (...a) => Bus.get(...a),
    };
  }

  function jobsForTool(Jobs) {
    if (!Jobs) return undefined;
    return {
      arm: (...a) => Jobs.arm(...a),
      cancel: (...a) => Jobs.cancel(...a),
      list: (...a) => Jobs.list(...a),
      run: (...a) => Jobs.run(...a),
      registerBackgroundTask: Jobs.registerBackgroundTask
        ? (...a) => Jobs.registerBackgroundTask(...a) : undefined,
      cancelBackgroundTask: Jobs.cancelBackgroundTask
        ? (...a) => Jobs.cancelBackgroundTask(...a) : undefined,
      backgroundCheckComplete: Jobs.backgroundCheckComplete
        ? (...a) => Jobs.backgroundCheckComplete(...a) : undefined,
      listBackgroundTasks: Jobs.listBackgroundTasks
        ? (...a) => Jobs.listBackgroundTasks(...a) : undefined,
      // wakeConsumers is shell-only (triggered by Bus/Store.publish) — not on tool seal.
      listBackgroundTasks: Jobs.listBackgroundTasks
        ? (...a) => Jobs.listBackgroundTasks(...a) : undefined,
      // fromHtml / runDue / runDueBackgroundTasks are shell — keep off tools
    };
  }

  /* ---- named powers --------------------------------------------------
     overlayPanel, control and settings reach further than the rest of Phone,
     so a tool must declare them in its shelf-manifest AND the person must
     approve them when saving it under My files. The check lives here, in the
     facade the tool is handed, with the tool's identity bound in a closure:
     overwriting window.__app does not change who the facade thinks it is.
     The check reads grants through a Store handle captured before the seal
     replaced window.Store. Until the tool iframe is cross-origin this is a
     consent layer, not a hard wall: code that calls ToolAPI.seal itself can
     name another tool. */
  let realHasPower = null;

  function powerError(power) {
    return new Error(
      'This tool has not been given the "' + power + '" power. Add { "powers": ["' + power +
      '"] } to its shelf-manifest, then save it under My files and approve it.'
    );
  }

  function powerCheck(app) {
    return async power => {
      if (!realHasPower || String(app || '').indexOf('file:') !== 0) return false;
      try { return !!(await realHasPower(app, power)); } catch (_) { return false; }
    };
  }

  function gateFn(fn, power, has) {
    return async (...a) => {
      if (!(await has(power))) throw powerError(power);
      return fn(...a);
    };
  }

  function gateObject(obj, power, has, except) {
    const out = {};
    for (const k of Object.keys(obj)) {
      out[k] = (typeof obj[k] === 'function' && except.indexOf(k) < 0)
        ? gateFn(obj[k], power, has) : obj[k];
    }
    return Object.freeze(out);
  }

  /** One folder per tool under app Data/Cache, named from the tool's own name. */
  function toolFolder(app) {
    const name = String(app || '').replace(/^file:/, '');
    let h = 5381;
    for (let i = 0; i < name.length; i++) h = ((h * 33) ^ name.charCodeAt(i)) >>> 0;
    const slug = name.toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^[-.]+/, '').slice(0, 48) || 'tool';
    return 'tools/' + slug + '-' + h.toString(16).slice(0, 6);
  }

  function jailedFs(fs, app) {
    const root = toolFolder(app);
    const dirOf = (opts, label) => {
      const d = opts && opts.directory != null ? String(opts.directory) : 'DATA';
      if (d !== 'DATA' && d !== 'CACHE') {
        throw new Error(label + ' directory must be DATA or CACHE for a loaded tool.');
      }
      return d;
    };
    const rel = (p, label) => {
      if (typeof p !== 'string' || !p) throw new Error(label + ' needs a relative path.');
      return root + '/' + p;
    };
    return Object.freeze({
      async read(p, opts) {
        return fs.read(rel(p, 'Phone.fs.read'), { ...(opts || {}), directory: dirOf(opts, 'Phone.fs.read') });
      },
      async write(p, data, opts) {
        return fs.write(rel(p, 'Phone.fs.write'), data, { ...(opts || {}), directory: dirOf(opts, 'Phone.fs.write') });
      },
      async uri(p, opts) {
        return fs.uri(rel(p, 'Phone.fs.uri'), { ...(opts || {}), directory: dirOf(opts, 'Phone.fs.uri') });
      },
    });
  }

  // Which Phone calls each named power opens. Anything not listed here is
  // either a normal runtime permission (camera, contacts, …) or harmless.
  const POWER_FUNCTIONS = {
    overlayPanel: ['overlayPanel', 'overlayPanelPost', 'overlayPanelClose'],
    overlay: ['overlayShow', 'overlayHide', 'grayscaleLevel'],
    launch: ['launchArm', 'launchDisarm', 'launchStatus', 'launchIntercept',
      'launchRules', 'launchRulesClear', 'launchLock', 'launchAllow', 'apps'],
    notifyPolicy: ['notifyMute', 'notifyUnmute'],
    usage: ['usage', 'usageActive'],
    settings: ['grayscale', 'grayscaleMode'],
  };

  function phoneForTool(Phone, ctx) {
    if (!Phone) return undefined;
    const safe = {};
    for (const key of Object.keys(Phone)) {
      // Keystore values are shell-owned. Tools can use Outbox without seeing
      // the shared key, and API keys remain behind Net.call.
      if (key === 'secure') continue;
      safe[key] = Phone[key];
    }
    if (ctx && ctx.app != null) {
      const has = powerCheck(ctx.app);
      for (const [power, keys] of Object.entries(POWER_FUNCTIONS)) {
        for (const k of keys) {
          if (typeof safe[k] === 'function') safe[k] = gateFn(safe[k], power, has);
        }
      }
      if (typeof Phone.onOverlayMessage === 'function') {
        const orig = Phone.onOverlayMessage;
        safe.onOverlayMessage = fn => {
          let off = () => {};
          let dead = false;
          has('overlayPanel').then(ok => { if (ok && !dead) off = orig(fn); });
          return () => { dead = true; try { off(); } catch (_) {} };
        };
      }
      if (Phone.control && typeof Phone.control === 'object') {
        // The blocklist is the user's, not a tool's: never exposed, power or not.
        const toolControl = {};
        for (const k of Object.keys(Phone.control)) {
          if (k !== 'setBlocklist' && k !== 'getBlocklist') toolControl[k] = Phone.control[k];
        }
        safe.control = gateObject(toolControl, 'control', has, ['status']);
      }
      if (Phone.fs && typeof Phone.fs === 'object') safe.fs = jailedFs(Phone.fs, ctx.app);
      if (Phone.settings && typeof Phone.settings === 'object') {
        safe.settings = gateObject(Phone.settings, 'settings', has, []);
      }
    }
    return Object.freeze(safe);
  }

  function inboxForTool(Inbox) {
    if (!Inbox) return undefined;
    return {
      subscribe: (...a) => Inbox.subscribe(...a),
      unsubscribe: (...a) => Inbox.unsubscribe(...a),
      list: (...a) => Inbox.list(...a),
      recent: (...a) => Inbox.recent(...a),
      on: (...a) => Inbox.on(...a),
      status: (...a) => Inbox.status(...a),
      curlExample: (...a) => Inbox.curlExample(...a),
      // init / fromHtml / resyncAll stay on the shell
    };
  }

  function outboxForTool(Outbox) {
    if (!Outbox) return undefined;
    return {
      push: (...a) => Outbox.push(...a),
      attach: (...a) => Outbox.attach(...a),
      flush: (...a) => Outbox.flush(...a),
      pending: (...a) => Outbox.pending(...a),
      status: (...a) => Outbox.status(...a),
      watermark: (...a) => Outbox.watermark(...a),
      hasKey: (...a) => Outbox.hasKey(...a),
    };
  }

  function hubForTool(Hub) {
    if (!Hub) return undefined;
    return {
      refresh: (...a) => Hub.refresh(...a),
      digest: (...a) => Hub.digest(...a),
      snapshot: (...a) => Hub.snapshot(...a),
      acks: (...a) => Hub.acks(...a),
      status: (...a) => Hub.status(...a),
      on: (...a) => Hub.on(...a),
    };
  }

  function incomingForTool(Incoming) {
    if (!Incoming) return undefined;
    // Pull helpers are fine (they go through Net.call / audited raw).
    // ensureOriginConnection / addHostedSite stay on the shell UI.
    return {
      parseShelfShare: Incoming.parseShelfShare,
      parseShelfSource: Incoming.parseShelfSource,
      parseShelfNeed: Incoming.parseShelfNeed,
      parseShelfManifest: Incoming.parseShelfManifest,
      parseGithubUrl: Incoming.parseGithubUrl,
      parseHttpUrl: Incoming.parseHttpUrl,
      pullGithub: (...a) => Incoming.pullGithub(...a),
      // pullHttp is shell-only: it GETs any https URL and opens a Connection
      // for that host, which would let a tool exfiltrate data in a query
      // string. Tools may only pull through the declared github service.
      pullSource: (source, opts) => {
        // Resolve to a GitHub source ourselves and call pullGithub, so the
        // http branch of the shell's pullSource is unreachable from a tool.
        try {
          const src = typeof source === 'string'
            ? Incoming.parseGithubUrl(source)
            : source;
          if (!src || src.kind === 'http' || !src.owner) throw new Error('not github');
          return Incoming.pullGithub(src, opts);
        } catch (_) {
          return Promise.reject(new Error(
            'Tools can only pull from GitHub. Use My files → Add from link for other https pages.'
          ));
        }
      },
      listGithubRepos: (...a) => Incoming.listGithubRepos(...a),
      listGithubHtml: (...a) => Incoming.listGithubHtml(...a),
      consumeShare: (...a) => Incoming.consumeShare(...a),
      onShare: Incoming.onShare ? (...a) => Incoming.onShare(...a) : undefined,
    };
  }

  /** Shape Android / Incoming payloads as { url, text, title } for tools that probe Share.*. */
  function shapeShare(raw) {
    if (raw == null) return null;
    if (typeof raw === 'string') {
      const text = raw.trim();
      if (!text) return null;
      const m = text.match(/https?:\/\/[^\s<>"']+/i);
      return { url: m ? m[0] : '', text, title: '' };
    }
    if (typeof raw !== 'object') return null;
    const text = String(raw.text || raw.body || raw.content || raw.message || '');
    let url = String(raw.url || raw.link || '');
    if (!url) {
      const m = text.match(/https?:\/\/[^\s<>"']+/i);
      if (m) url = m[0];
    }
    return {
      url,
      text,
      title: String(raw.title || ''),
      mime: raw.mime,
      source: raw.source,
      kind: raw.kind,
      name: raw.name,
    };
  }

  /**
   * Compatibility facade: Share.take / consume / get / payload / on.
   * Prefers window.__incomingShare (runner-injected, consume-once), then Incoming.consumeShare.
   */
  function shareForTool(Incoming) {
    async function take() {
      try {
        if (typeof window !== 'undefined' && window.__incomingShare != null) {
          const shaped = shapeShare(window.__incomingShare);
          try { window.__incomingShare = null; } catch (_) {}
          return shaped;
        }
      } catch (_) {}
      if (Incoming && Incoming.consumeShare) {
        return shapeShare(await Incoming.consumeShare());
      }
      return null;
    }

    function on(eventOrFn, maybeFn) {
      const fn = typeof eventOrFn === 'function' ? eventOrFn : maybeFn;
      if (typeof fn !== 'function') return () => {};
      if (!Incoming || !Incoming.onShare) return () => {};
      return Incoming.onShare(payload => {
        try { fn(shapeShare(payload)); } catch (_) {}
      });
    }

    const Share = {
      take,
      consume: take,
      get: take,
      on,
      subscribe: on,
    };

    Object.defineProperty(Share, 'payload', {
      configurable: true,
      enumerable: true,
      get() {
        try {
          if (typeof window !== 'undefined' && window.__incomingShare != null) {
            return shapeShare(window.__incomingShare);
          }
        } catch (_) {}
        return null;
      },
      set(v) {
        try {
          if (typeof window !== 'undefined') window.__incomingShare = v;
        } catch (_) {}
      },
    });

    return Share;
  }

  function guardForTool() {
    return {
      enforce: true,
      hosts: () => (window.__ShelfGuardHosts ? window.__ShelfGuardHosts() : []),
      allow: deny('Guard.allow'),
      rawFetch: undefined,
    };
  }

  function shelfError(op, err) {
    const message = (err && err.message) || String(err || 'Shelf call failed.');
    const text = message.toLowerCase();
    const code =
      (err && err.code) ||
      (text.includes('permission') || text.includes('denied') ? 'permission_denied' :
       text.includes('cancel') ? 'cancelled' :
       text.includes('offline') || text.includes('network') ? 'offline' :
       text.includes('unavailable') || text.includes('not available') ? 'unavailable' :
       'shelf_error');
    const out = new Error(message);
    out.name = 'ShelfError';
    out.code = code;
    out.operation = op;
    return out;
  }

  function shelfForTool({ Phone, Outbox, Hub, Incoming }) {
    const run = (op, fn) => Promise.resolve()
      .then(fn)
      .catch(err => { throw shelfError(op, err); });
    let pendingShare = null;

    async function dataGet(kind, opts) {
      const name = String(kind || '').trim();
      if (!name) throw new Error('Shelf.data.get needs a kind.');
      if (!Hub) throw new Error('Hub data is unavailable.');
      if (name === 'digest') return Hub.digest(opts || {});
      if (name === 'snapshot') return Hub.snapshot(opts || {});

      const values = await Promise.all([
        Hub.snapshot(opts || {}).catch(() => null),
        Hub.digest(opts || {}).catch(() => null),
      ]);
      for (const value of values) {
        if (value && Object.prototype.hasOwnProperty.call(value, name)) return value[name];
      }
      return null;
    }

    function daily(title, time, opts) {
      if (title && typeof title === 'object') {
        const spec = title;
        return Phone.remind(
          spec.title || 'Shelf',
          spec.time || spec.when,
          { body: spec.body || '', repeat: 'day' }
        );
      }
      return Phone.remind(title, time, { ...(opts || {}), repeat: 'day' });
    }

    function protectedSecret(op) {
      return run('secure.' + op, () => {
        const err = new Error(
          'Raw secrets are not available to HTML tools. Configure service tokens under Connect and use Net.call; configure the hub key under Connect → Hub sync.'
        );
        err.code = 'secret_access_denied';
        throw err;
      });
    }

    const Shelf = {
      data: {
        get: (kind, opts) => run('data.get', () => dataGet(kind, opts)),
      },
      contacts: {
        list: () => run('contacts.list', () => Phone.contacts()),
      },
      sms: {
        query: opts => run('sms.query', () => Phone.messages(opts || {})),
      },
      camera: {
        capture: opts => run('camera.capture', () => Phone.camera.capture(opts || {})),
      },
      ocr: {
        recognize: imageRef => run('ocr.recognize', () => Phone.ocr.recognize(imageRef)),
      },
      fs: {
        read: (path, opts) => run('fs.read', () => Phone.fs.read(path, opts || {})),
        write: (path, data, opts) => run('fs.write', () => Phone.fs.write(path, data, opts || {})),
      },
      secure: {
        get: () => protectedSecret('get'),
        set: () => protectedSecret('set'),
        delete: () => protectedSecret('delete'),
      },
      outbox: {
        push: (items, opts) => run('outbox.push', () => Outbox.push(items, opts || {})),
      },
      sync: {
        flush: opts => run('sync.flush', () => Outbox.flush(opts || {})),
      },
      notify: (...args) => run('notify', () => Phone.notify(...args)),
      widget: {
        set: opts => run('widget.set', () => Phone.widgetSet(opts || {})),
        pin: () => run('widget.pin', () => Phone.widgetPin()),
      },
      schedule: {
        daily: (...args) => run('schedule.daily', () => daily(...args)),
      },
      onShare(fn) {
        if (typeof fn !== 'function') return () => {};
        const off = Incoming && Incoming.onShare ? Incoming.onShare(fn) : () => {};
        if (pendingShare) {
          const value = pendingShare;
          pendingShare = null;
          Promise.resolve().then(() => fn(value));
        }
        return off;
      },
      onAppUrl(fn) {
        return Phone.onAppUrl(fn);
      },
    };

    Object.defineProperty(Shelf, '__emitShare', {
      value(value) { pendingShare = value; },
    });
    return Object.freeze(Shelf);
  }

  function seal(from, opts) {
    from = from || window;
    // While a tool holds the lock, window.* are already sealed copies for that
    // tool; a second seal (a headless wake for another app) must start from the
    // real shell objects, or it would inherit the first tool's powers.
    if (locked && from === window) from = locked;
    const Keys = from.Keys && from.Keys.forTool
      ? from.Keys.forTool()
      : { has: from.Keys && from.Keys.has && from.Keys.has.bind(from.Keys) };
    const Accounts = from.Accounts && from.Accounts.forTool
      ? from.Accounts.forTool()
      : { has: from.Accounts && from.Accounts.has && from.Accounts.has.bind(from.Accounts) };
    const Connections = from.Connections && from.Connections.forTool
      ? from.Connections.forTool()
      : undefined;
    const Net = from.Net && from.Net.forTool
      ? from.Net.forTool()
      : {
          call: from.Net.call.bind(from.Net),
          test: from.Net.test && from.Net.test.bind(from.Net),
          services: from.Net.services && from.Net.services.bind(from.Net),
          has: from.Net.has && from.Net.has.bind(from.Net),
        };

    const Phone = phoneForTool(from.Phone, opts);
    const Incoming = incomingForTool(from.Incoming);
    const Outbox = outboxForTool(from.Outbox);
    const Hub = hubForTool(from.Hub);
    const Shelf = shelfForTool({ Phone, Incoming, Outbox, Hub });
    const Share = shareForTool(Incoming);
    const Bus = busForTool(from.Bus);

    return {
      Store: storeForTool(from.Store),
      Bus,
      Net,
      Keys,
      Accounts,
      Connections,
      Phone,
      Jobs: jobsForTool(from.Jobs),
      Inbox: inboxForTool(from.Inbox),
      Incoming,
      Outbox,
      Hub,
      Shelf,
      Share,
      SERVICES: readOnlyServices(from.SERVICES),
      Audit: {
        // Tools do not write the log; Net/Phone use window.__ShelfAudit.
        // bytes/host stay available — they are size/URL helpers, not the ledger.
        write: deny('Audit.write'),
        around: deny('Audit.around'),
        entries: deny('Audit.entries'),
        clear: deny('Audit.clear'),
        bytes: from.Audit && from.Audit.bytes
          ? from.Audit.bytes.bind(from.Audit)
          : (v => (v == null ? 0 : String(v).length)),
        host: from.Audit && from.Audit.host
          ? from.Audit.host.bind(from.Audit)
          : (u => String(u || '').slice(0, 60)),
      },
      Guard: guardForTool(),
    };
  }

  /** Build the iframe shim that assigns sealed APIs (and never parent.*). */
  function shimScript(safeAppName, opts) {
    opts = opts || {};
    // One-shot handoff of the sealed API. The shim (first script in the
    // iframe) consumes and deletes it, so tool code finds nothing on parent.
    const appId = 'file:' + String(safeAppName || 'tool');
    const handoffApi = (lockedApi && lockedApp === appId)
      ? lockedApi
      : seal(window, { app: appId });
    window.__shelfHandoff = function () {
      try { delete window.__shelfHandoff; } catch (_) { window.__shelfHandoff = undefined; }
      return handoffApi;
    };
    const nameLit = JSON.stringify(String(safeAppName || 'tool'));
    const bgLit = opts.background ? 'true' : 'false';
    const wakeLit = JSON.stringify(opts.wake && typeof opts.wake === 'object' ? opts.wake : null);
    return (
      '<script>(function(){' +
      'var api = parent.__shelfHandoff();' +
      'window.__app = "file:" + ' + nameLit + ';' +
      'window.__shelfBackgroundMode = ' + bgLit + ';' +
      'window.__shelfWake = ' + wakeLit + ';' +
      'window.Store = api.Store;' +
      'window.Bus = api.Bus;' +
      'window.Phone = api.Phone;' +
      'window.Net = api.Net;' +
      'window.Keys = api.Keys;' +
      'window.Accounts = api.Accounts;' +
      'window.Audit = api.Audit;' +
      'window.Jobs = api.Jobs;' +
      'window.Inbox = api.Inbox;' +
      'window.Incoming = api.Incoming;' +
      'window.Outbox = api.Outbox;' +
      'window.Hub = api.Hub;' +
      'window.Shelf = api.Shelf;' +
      'window.Share = api.Share;' +
      'window.SERVICES = api.SERVICES;' +
      'window.Connections = api.Connections;' +
      'window.Guard = api.Guard;' +
      // Navigation is a way out CSP can't see (location.href = url?data,
      // links, meta refresh). Cancel every cross-document navigation;
      // in-page #hash changes and reloads are fine.
      'try{var N=window.navigation;if(N&&N.addEventListener){' +
      'N.addEventListener("navigate",function(e){' +
      'if(e.hashChange||e.navigationType==="reload")return;' +
      'if(e.cancelable)e.preventDefault();' +
      'try{var A=parent.__ShelfAudit;A&&A.write&&A.write({kind:"blocked",action:"navigate",' +
      'target:String(e.destination&&e.destination.url||"").slice(0,60),dir:"out",ok:false,' +
      'note:"Navigation out of the tool - refused."});}catch(_){}' +
      '});}}catch(_){}' +
      '})();<\/script>'
    );
  }

  let locked = null;
  let lockedApi = null;
  let lockedApp = '';
  const realToolAPI = {};

  /**
   * What a tool sees as parent.Capacitor while it is open. Native → JS
   * callbacks (fromNative, triggerEvent) still have to land, so those forward
   * to the real object. Plugins is empty and registerPlugin / nativePromise
   * are absent: the shell captured the real plugins at load.
   * Not covered here: window.androidBridge, which Android injects per frame.
   */
  function capacitorFacade(real) {
    if (!real) return real;
    const facade = { Plugins: Object.freeze({}) };
    for (const name of ['fromNative', 'triggerEvent', 'isNativePlatform',
                        'getPlatform', 'isPluginAvailable']) {
      if (typeof real[name] === 'function') facade[name] = real[name].bind(real);
    }
    return Object.freeze(facade);
  }

  function setCapacitor(v) {
    try { window.Capacitor = v; } catch (_) {}
    if (window.Capacitor !== v) {
      try {
        Object.defineProperty(window, 'Capacitor', { value: v, configurable: true, writable: true });
      } catch (_) {}
    }
  }

  /**
   * Replace parent globals with seals so parent.Keys.get etc. fail.
   * Net/Accounts/Phone/Outbox captured their private adapters at load time.
   * Hide the global adapters while a same-origin tool is open.
   */
  function lockParent(opts) {
    if (locked) return null;
    const app = String((opts && opts.app) || window.__app || '');
    if (window.Store && typeof Store.hasPower === 'function') {
      realHasPower = Store.hasPower.bind(Store);
    }
    if (window.Guard && Guard.hosts) {
      window.__ShelfGuardHosts = Guard.hosts.bind(Guard);
    }
    const api = seal(window, { app });
    lockedApi = api;
    lockedApp = app;
    locked = {
      ToolAPI: window.ToolAPI,
      Store: window.Store,
      Bus: window.Bus,
      Phone: window.Phone,
      Net: window.Net,
      Keys: window.Keys,
      Accounts: window.Accounts,
      Connections: window.Connections,
      Audit: window.Audit,
      Guard: window.Guard,
      SERVICES: window.SERVICES,
      Incoming: window.Incoming,
      Jobs: window.Jobs,
      Inbox: window.Inbox,
      Outbox: window.Outbox,
      Hub: window.Hub,
      KeyVault: window.__ShelfKeyVault,
      Launcher: window.__ShelfLauncher,
      NetRaw: window.__ShelfNetRaw,
      RawFetch: window.__ShelfRawFetch,
      Capacitor: window.Capacitor,
    };
    setCapacitor(capacitorFacade(window.Capacitor));
    if (window.Store && Store.setToolFence) Store.setToolFence(true);
    window.Store = api.Store;
    window.Bus = api.Bus;
    window.Phone = api.Phone;
    window.Net = api.Net;
    window.Keys = api.Keys;
    window.Accounts = api.Accounts;
    window.Connections = api.Connections;
    window.Audit = api.Audit;
    window.Guard = api.Guard;
    window.SERVICES = api.SERVICES;
    window.Incoming = api.Incoming;
    window.Jobs = api.Jobs;
    window.Inbox = api.Inbox;
    window.Outbox = api.Outbox;
    window.Hub = api.Hub;
    window.__ShelfKeyVault = undefined;
    window.__ShelfLauncher = undefined;
    window.__ShelfNetRaw = undefined;
    window.__ShelfRawFetch = undefined;
    // Tools must not reach unlock/seal through parent.ToolAPI: expose only
    // the inert helpers while locked. The unlock closure is returned to the
    // (shell) caller and never published on any global.
    window.ToolAPI = Object.freeze({
      shimScript,
      cspMeta,
      lockParent: lockParent, // no-op (returns null) while locked
    });
    return unlockParent;
  }

  function unlockParent() {
    if (!locked) return;
    window.ToolAPI = locked.ToolAPI;
    lockedApi = null;
    lockedApp = '';
    window.Store = locked.Store;
    window.Bus = locked.Bus;
    window.Phone = locked.Phone;
    window.Net = locked.Net;
    window.Keys = locked.Keys;
    window.Accounts = locked.Accounts;
    window.Connections = locked.Connections;
    window.Audit = locked.Audit;
    window.Guard = locked.Guard;
    window.SERVICES = locked.SERVICES;
    window.Incoming = locked.Incoming;
    window.Jobs = locked.Jobs;
    window.Inbox = locked.Inbox;
    window.Outbox = locked.Outbox;
    window.Hub = locked.Hub;
    window.__ShelfKeyVault = locked.KeyVault;
    window.__ShelfLauncher = locked.Launcher;
    window.__ShelfNetRaw = locked.NetRaw;
    window.__ShelfRawFetch = locked.RawFetch;
    setCapacitor(locked.Capacitor);
    if (window.Store && Store.setToolFence) Store.setToolFence(false);
    locked = null;
  }

  /** CSP for srcdoc tools — blocks remote script/img/connect; allows data: photos. */
  function cspMeta() {
    return (
      '<meta http-equiv="Content-Security-Policy" content="' +
      "default-src 'none'; " +
      "base-uri 'none'; " +
      "form-action 'none'; " +
      "frame-src 'none'; " +
      "object-src 'none'; " +
      "worker-src 'none'; " +
      "connect-src 'none'; " +
      "font-src 'none'; " +
      "img-src data: blob:; " +
      "media-src data: blob:; " +
      "style-src 'unsafe-inline' 'self'; " +
      "script-src 'unsafe-inline' 'self';" +
      '">'
    );
  }

  Object.assign(realToolAPI, {
    seal,
    shimScript,
    lockParent,
    cspMeta,
    readOnlyServices,
  });
  window.ToolAPI = realToolAPI;
})();
