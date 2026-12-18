/* ============================================================
   shelf-bridge.js — drop this into a hosted website (Firebase, etc.).

   Copy to your web project and include BEFORE your app scripts:

     <script src="/shelf-bridge.js"></script>

   In a normal browser tab: Shelf.isEmbedded is false; phone calls
   reject (catch them) so the site still works with Firebase alone.

   Inside Shelf (My files → Open live site): calls reach Phone / Store /
   Net / Accounts / Jobs on the phone via postMessage.

   Prefer helpers below. Anything on the host allowlist also works as:
     await Shelf.call('Phone.scan', []);
     await Shelf.call('Jobs.list', []);

   Examples:
     if ((await Shelf.ready()).embedded) await Shelf.notify('Hi', 'From the site');
     const db = Shelf.store('monthlyq');
     await db.set('x', 1);
     await Shelf.net('gmail', '/users/me/profile', { method: 'GET' });
   ============================================================ */
(function (root) {
  'use strict';

  var SEQ = 0;
  var pending = {};
  var eventListeners = { share: [], appUrl: [] };
  var TIMEOUT_MS = 120000;

  function embedded() {
    try {
      return !!(root.parent && root.parent !== root);
    } catch (_) {
      return false;
    }
  }

  function call(op, args) {
    if (!embedded()) {
      return Promise.reject(new Error('Not inside Shelf. Open this site from Shelf → My files → Open live site.'));
    }
    var id = 's' + (++SEQ) + '_' + Date.now();
    return new Promise(function (resolve, reject) {
      pending[id] = { resolve: resolve, reject: reject };
      var t = setTimeout(function () {
        if (!pending[id]) return;
        delete pending[id];
        reject(new Error('Shelf bridge timed out on ' + op));
      }, TIMEOUT_MS);
      pending[id].timer = t;
      try {
        root.parent.postMessage({ shelf: 1, id: id, op: op, args: args || [] }, '*');
      } catch (err) {
        clearTimeout(t);
        delete pending[id];
        reject(err);
      }
    });
  }

  root.addEventListener('message', function (ev) {
    var data = ev.data;
    if (data && data.shelf === 1 && data.event && eventListeners[data.event]) {
      eventListeners[data.event].slice().forEach(function (fn) {
        try { fn(data.payload); } catch (_) {}
      });
      return;
    }
    if (!data || data.shelf !== 1 || !data.reply || data.id == null) return;
    var p = pending[data.id];
    if (!p) return;
    clearTimeout(p.timer);
    delete pending[data.id];
    if (data.ok) p.resolve(data.result);
    else {
      var err = new Error(data.error || 'Shelf bridge error');
      err.name = 'ShelfError';
      err.code = data.errorCode || 'shelf_error';
      err.operation = data.operation || null;
      p.reject(err);
    }
  });

  function storeNs(ns) {
    return {
      get: function (key, fallback) {
        return call('Store.ns.get', [ns, key, fallback]);
      },
      set: function (key, value) {
        return call('Store.ns.set', [ns, key, value]);
      },
      del: function (key) {
        return call('Store.ns.del', [ns, key]);
      },
      keys: function () {
        return call('Store.ns.keys', [ns]);
      },
      all: function () {
        return call('Store.ns.all', [ns]);
      },
      report: function (summary) {
        return call('Store.ns.report', [ns, summary]);
      },
      send: function (payload) {
        return call('Store.ns.send', [ns, payload]);
      },
    };
  }

  function phone(name) {
    return function () {
      return call('Phone.' + name, Array.prototype.slice.call(arguments));
    };
  }

  function onEvent(name, fn) {
    if (typeof fn !== 'function') return function () {};
    eventListeners[name].push(fn);
    return function () {
      var i = eventListeners[name].indexOf(fn);
      if (i >= 0) eventListeners[name].splice(i, 1);
    };
  }

  function dataGet(kind, opts) {
    var name = String(kind || '').trim();
    if (!name) return Promise.reject(new Error('Shelf.data.get needs a kind.'));
    if (name === 'digest') return call('Hub.digest', [opts || {}]);
    if (name === 'snapshot') return call('Hub.snapshot', [opts || {}]);
    return Promise.all([
      call('Hub.snapshot', [opts || {}]).catch(function () { return null; }),
      call('Hub.digest', [opts || {}]).catch(function () { return null; }),
    ]).then(function (values) {
      for (var i = 0; i < values.length; i++) {
        if (values[i] && Object.prototype.hasOwnProperty.call(values[i], name)) {
          return values[i][name];
        }
      }
      return null;
    });
  }

  function secretDenied() {
    var err = new Error(
      'Raw secrets are not available to HTML. Configure service tokens under Shelf Connect and call Shelf.net.'
    );
    err.name = 'ShelfError';
    err.code = 'secret_access_denied';
    return Promise.reject(err);
  }

  var contactsApi = phone('contacts');
  contactsApi.list = function () { return call('Phone.contacts', []); };

  var Shelf = {
    get isEmbedded() {
      return embedded();
    },

    ready: function () {
      if (!embedded()) return Promise.resolve({ embedded: false, isNative: false });
      return call('Shelf.ping', []).then(function (r) {
        return { embedded: true, isNative: !!(r && r.isNative), app: r && r.app };
      }).catch(function () {
        return { embedded: false, isNative: false };
      });
    },

    call: call,

    /** What this site may do now. 'basic' is always on. */
    grants: function () { return call('Shelf.grants', []); },
    /**
     * Ask the user for more. Groups: phone, power, net, accounts, jobs, sync, fs, shared.
     * Resolves with the groups now granted; a refusal just leaves them out.
     */
    request: function (groups) { return call('Shelf.request', [groups || []]); },

    /**
     * How this site's tile looks on the Shelf home screen. All optional.
     *   Shelf.tile({ icon: '🌱', color: '#5A6B4E', title: 'Garden', note: 'Soil + frost' });
     * Or put the same JSON in the page once:
     *   <script type="application/shelf-tile">{ "icon": "🌱", "color": "#5A6B4E" }</script>
     * and it is applied automatically when the site opens inside Shelf.
     */
    tile: function (spec) {
      return call('Shelf.tile', [spec || {}]);
    },

    data: {
      get: dataGet,
    },
    // Callable for old hosted sites; .list() is the new nested contract.
    contacts: contactsApi,
    sms: {
      query: function (opts) { return call('Phone.messages', [opts || {}]); },
    },
    camera: {
      capture: function (opts) { return call('Phone.camera.capture', [opts || {}]); },
    },
    ocr: {
      recognize: function (imageRef) {
        return call('Phone.ocr.recognize', [imageRef]);
      },
    },
    fs: {
      read: function (path, opts) { return call('Phone.fs.read', [path, opts || {}]); },
      write: function (path, data, opts) {
        return call('Phone.fs.write', [path, data, opts || {}]);
      },
    },
    secure: {
      get: secretDenied,
      set: secretDenied,
      delete: secretDenied,
    },
    outbox: {
      push: function (items, opts) { return call('Outbox.push', [items, opts || {}]); },
    },
    sync: {
      flush: function (opts) { return call('Outbox.flush', [opts || {}]); },
    },
    schedule: {
      daily: function (title, time, opts) {
        if (title && typeof title === 'object') {
          var spec = title;
          return call('Phone.remind', [
            spec.title || 'Shelf',
            spec.time || spec.when,
            { body: spec.body || '', repeat: 'day' },
          ]);
        }
        opts = opts || {};
        return call('Phone.remind', [
          title,
          time,
          { body: opts.body || '', repeat: 'day' },
        ]);
      },
    },
    onShare: function (fn) { return onEvent('share', fn); },
    onAppUrl: function (fn) { return onEvent('appUrl', fn); },

    notify: phone('notify'),
    remind: phone('remind'),
    cancelReminder: phone('cancelReminder'),
    reminders: phone('reminders'),
    alarm: phone('alarm'),
    openAlarms: phone('openAlarms'),
    photo: phone('photo'),
    scan: phone('scan'),
    listen: phone('listen'),
    speak: phone('speak'),
    share: phone('share'),
    shareFile: phone('shareFile'),
    tap: phone('tap'),
    copy: phone('copy'),
    paste: phone('paste'),
    where: phone('where'),
    online: phone('online'),
    device: phone('device'),
    keepAwake: phone('keepAwake'),
    allowSleep: phone('allowSleep'),
    open: phone('open'),
    dial: phone('dial'),
    text: phone('text'),
    messages: phone('messages'),
    capture: phone('capture'),
    addEvent: phone('addEvent'),
    listEvents: phone('listEvents'),
    listCalendars: phone('listCalendars'),
    saveFile: phone('saveFile'),
    pickFile: phone('pickFile'),
    directions: phone('directions'),
    showOnMap: phone('showOnMap'),
    usage: phone('usage'),
    usageActive: phone('usageActive'),
    notifyMute: phone('notifyMute'),
    notifyUnmute: phone('notifyUnmute'),
    overlayShow: phone('overlayShow'),
    overlayHide: phone('overlayHide'),
    launchArm: phone('launchArm'),
    launchDisarm: phone('launchDisarm'),
    launchStatus: phone('launchStatus'),
    launchIntercept: phone('launchIntercept'),
    launchRules: phone('launchRules'),
    launchRulesClear: phone('launchRulesClear'),
    launchLock: phone('launchLock'),
    launchAllow: phone('launchAllow'),
    apps: phone('apps'),
    settingsOpen: phone('settingsOpen'),
    grayscale: phone('grayscale'),
    grayscaleLevel: phone('grayscaleLevel'),
    grayscaleMode: phone('grayscaleMode'),
    allow: phone('allow'),
    requireDoor: phone('requireDoor'),
    status: phone('status'),

    fsRead: function (path, opts) {
      return call('Phone.fs.read', [path, opts]);
    },
    fsWrite: function (path, data, opts) {
      return call('Phone.fs.write', [path, data, opts]);
    },
    ocrRecognize: function (imageRef) {
      return call('Phone.ocr.recognize', [imageRef]);
    },
    outboxPush: function (items) {
      return call('Outbox.push', [items]);
    },
    outboxAttach: function (id, input, opts) {
      return call('Outbox.attach', [id, input, opts || {}]);
    },
    outboxFlush: function (opts) {
      return call('Outbox.flush', [opts || {}]);
    },
    outboxStatus: function () {
      return call('Outbox.status', []);
    },
    outboxWatermark: function (source, value) {
      return arguments.length > 1
        ? call('Outbox.watermark', [source, value])
        : call('Outbox.watermark', [source]);
    },
    hubRefresh: function () {
      return call('Hub.refresh', []);
    },
    hubDigest: function (opts) {
      return call('Hub.digest', [opts || {}]);
    },
    hubSnapshot: function (opts) {
      return call('Hub.snapshot', [opts || {}]);
    },
    hubAcks: function (opts) {
      return call('Hub.acks', [opts || {}]);
    },
    hubStatus: function () {
      return call('Hub.status', []);
    },

    accountsHas: function (provider) {
      return call('Accounts.has', [provider || 'google']);
    },
    accountsConnect: function (provider) {
      return call('Accounts.connect', [provider || 'google']);
    },
    accountsEnsure: function (provider) {
      return call('Accounts.ensure', [provider || 'google']);
    },
    accountsDisconnect: function (provider) {
      return call('Accounts.disconnect', [provider || 'google']);
    },
    accountsProfile: function (provider) {
      return call('Accounts.profile', [provider || 'google']);
    },
    /**
     * Google credential from Shelf Connect (cached on the phone).
     * Use for Firebase Auth inside the live-site iframe — popups/redirects
     * do not work there.
     *
     *   const { idToken, accessToken } = await Shelf.authCredential('google');
     *   await signInWithCredential(auth,
     *     GoogleAuthProvider.credential(idToken || null, accessToken));
     */
    authCredential: function (provider) {
      return call('Accounts.authCredential', [provider || 'google']);
    },

    net: function (service, path, opts) {
      return call('Net.call', [service, path, opts || {}]);
    },

    store: storeNs,

    jobsArm: function (spec) {
      return call('Jobs.arm', [spec]);
    },
    jobsCancel: function (id) {
      return call('Jobs.cancel', [id]);
    },
    jobsList: function () {
      return call('Jobs.list', []);
    },
    jobsRun: function (id) {
      return call('Jobs.run', [id]);
    },
    jobsRegisterBackgroundTask: function (spec) {
      return call('Jobs.registerBackgroundTask', [spec]);
    },
    jobsCancelBackgroundTask: function (id) {
      return call('Jobs.cancelBackgroundTask', [id]);
    },
    jobsBackgroundCheckComplete: function () {
      return call('Jobs.backgroundCheckComplete', []);
    },
    jobsListBackgroundTasks: function () {
      return call('Jobs.listBackgroundTasks', []);
    },

    inboxSubscribe: function (channel) {
      return call('Inbox.subscribe', [channel]);
    },
    inboxUnsubscribe: function (channel) {
      return call('Inbox.unsubscribe', [channel]);
    },
    inboxList: function () {
      return call('Inbox.list', []);
    },
    inboxRecent: function (channel, opts) {
      return call('Inbox.recent', [channel, opts || {}]);
    },
  };

  Object.defineProperty(Shelf, 'isNative', {
    get: function () { return false; },
    configurable: true,
  });

  root.Shelf = Shelf;

  // A <script type="application/shelf-tile"> block in the page is applied on open.
  try {
    var doc = root.document;
    if (doc && embedded()) {
      var applyTile = function () {
        var el = doc.querySelector('script[type="application/shelf-tile"]');
        if (!el) return;
        var spec;
        try { spec = JSON.parse(el.textContent); } catch (_) { return; }
        Shelf.tile(spec).catch(function () {});
      };
      if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', applyTile);
      else applyTile();
    }
  } catch (_) {}
})(typeof window !== 'undefined' ? window : this);
