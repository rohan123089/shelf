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

  const PHONE_OPS = {
    'Phone.notify': 'notify',
    'Phone.remind': 'remind',
    'Phone.cancelReminder': 'cancelReminder',
    'Phone.reminders': 'reminders',
    'Phone.alarm': 'alarm',
    'Phone.openAlarms': 'openAlarms',
    'Phone.photo': 'photo',
    'Phone.scan': 'scan',
    'Phone.listen': 'listen',
    'Phone.speak': 'speak',
    'Phone.share': 'share',
    'Phone.shareFile': 'shareFile',
    'Phone.tap': 'tap',
    'Phone.copy': 'copy',
    'Phone.paste': 'paste',
    'Phone.where': 'where',
    'Phone.online': 'online',
    'Phone.device': 'device',
    'Phone.keepAwake': 'keepAwake',
    'Phone.allowSleep': 'allowSleep',
    'Phone.open': 'open',
    'Phone.dial': 'dial',
    'Phone.text': 'text',
    'Phone.contacts': 'contacts',
    'Phone.messages': 'messages',
    'Phone.capture': 'capture',
    'Phone.addEvent': 'addEvent',
    'Phone.listEvents': 'listEvents',
    'Phone.listCalendars': 'listCalendars',
    'Phone.saveFile': 'saveFile',
    'Phone.pickFile': 'pickFile',
    'Phone.directions': 'directions',
    'Phone.showOnMap': 'showOnMap',
    'Phone.watchOrientation': 'watchOrientation',
    'Phone.watchHeading': 'watchHeading',
    'Phone.usage': 'usage',
    'Phone.usageActive': 'usageActive',
    'Phone.notifyMute': 'notifyMute',
    'Phone.notifyUnmute': 'notifyUnmute',
    'Phone.overlayShow': 'overlayShow',
    'Phone.overlayHide': 'overlayHide',
    'Phone.launchArm': 'launchArm',
    'Phone.launchDisarm': 'launchDisarm',
    'Phone.launchStatus': 'launchStatus',
    'Phone.launchIntercept': 'launchIntercept',
    'Phone.settingsOpen': 'settingsOpen',
    'Phone.grayscale': 'grayscale',
    'Phone.grayscaleLevel': 'grayscaleLevel',
    'Phone.allow': 'allow',
    'Phone.requireDoor': 'requireDoor',
    'Phone.status': 'status',
  };

  const STORE_METHODS = new Set(['get', 'set', 'del', 'update', 'keys', 'all', 'report', 'send']);
  const BUS_OPS = new Set(['Bus.publish', 'Bus.on', 'Bus.get']);
  const ACCOUNT_OPS = new Set([
    'Accounts.has',
    'Accounts.connect',
    'Accounts.ensure',
    'Accounts.disconnect',
    'Accounts.profile',
    'Accounts.authCredential',
  ]);
  const JOB_OPS = new Set([
    'Jobs.arm', 'Jobs.cancel', 'Jobs.list', 'Jobs.run',
    'Jobs.registerBackgroundTask', 'Jobs.cancelBackgroundTask',
    'Jobs.backgroundCheckComplete', 'Jobs.listBackgroundTasks',
  ]);
  const INBOX_OPS = new Set([
    'Inbox.subscribe', 'Inbox.unsubscribe', 'Inbox.list', 'Inbox.recent', 'Inbox.status',
  ]);
  const OUTBOX_OPS = new Set([
    'Outbox.push', 'Outbox.attach', 'Outbox.flush', 'Outbox.pending',
    'Outbox.status', 'Outbox.watermark', 'Outbox.hasKey',
  ]);
  const HUB_OPS = new Set([
    'Hub.refresh', 'Hub.digest', 'Hub.snapshot', 'Hub.acks', 'Hub.status',
  ]);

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

    if (op === 'Shelf.ping' || op === 'ping') {
      return {
        ok: true,
        isNative: !!(window.Phone && Phone.isNative),
        app: window.__app || null,
      };
    }

    if (op === 'Shelf.tile') {
      // Look of this site's own tile on the home screen. Presentation only.
      if (!ctx || !ctx.appId) throw new Error('Shelf.tile only works for a site opened from My files.');
      if (!window.Incoming || !Incoming.setTile) throw new Error('Tiles are not available.');
      return await Incoming.setTile(ctx.appId, args[0]);
    }

    if (PHONE_OPS[op]) {
      if (!window.Phone) throw new Error('Phone is not available.');
      const fn = Phone[PHONE_OPS[op]];
      if (typeof fn !== 'function') throw new Error('Unknown Phone call: ' + op);
      if (op === 'Phone.isNative') return !!Phone.isNative;
      return await fn.apply(Phone, args);
    }

    if (op === 'Phone.isNative') {
      return !!(window.Phone && Phone.isNative);
    }

    if (op === 'Phone.fs.read' || op === 'Phone.fs.write' || op === 'Phone.fs.uri') {
      if (!window.Phone || !Phone.fs) throw new Error('Phone.fs is not available.');
      const method = op.split('.')[2];
      return await Phone.fs[method].apply(Phone.fs, args);
    }

    if (op === 'Phone.ocr.recognize') {
      if (!window.Phone || !Phone.ocr) throw new Error('Phone.ocr is not available.');
      return await Phone.ocr.recognize(args[0]);
    }

    if (op === 'Phone.camera.capture') {
      if (!window.Phone || !Phone.camera) throw new Error('Phone.camera is not available.');
      return await Phone.camera.capture(args[0] || {});
    }

    if (OUTBOX_OPS.has(op)) {
      if (!window.Outbox) throw new Error('Outbox is not available.');
      const method = op.split('.')[1];
      return await Outbox[method].apply(Outbox, args);
    }

    if (HUB_OPS.has(op)) {
      if (!window.Hub) throw new Error('Hub is not available.');
      const method = op.split('.')[1];
      return await Hub[method].apply(Hub, args);
    }

    if (op === 'Net.call') {
      if (!window.Net) throw new Error('Net is not available.');
      return await Net.call(args[0], args[1], args[2] || {});
    }

    if (op.indexOf('Store.') === 0 || op.indexOf('store.') === 0) {
      if (!window.Store) throw new Error('Store is not available.');
      const parts = op.replace(/^store\./i, 'Store.').split('.');
      if (parts[1] === 'publish') {
        return await Store.publish(args[0], args[1], args[2]);
      }
      if (parts[1] === 'shared') {
        return await Store.shared(args[0], args[1], args[2]);
      }
      // Store.ns.get | Store.get with ns in args[0]
      if (parts[1] === 'ns' && parts[2] && STORE_METHODS.has(parts[2])) {
        const ns = args[0];
        if (!ns || typeof ns !== 'string') throw new Error('Store.ns needs a namespace string.');
        if (String(ns).charAt(0) === '_') {
          throw new Error('Bridge cannot open shell namespaces.');
        }
        const db = Store.ns(ns);
        const method = parts[2];
        if (method === 'update') {
          // args: ns, key, fallback, opName — cannot pass functions over postMessage
          throw new Error('Store.update cannot cross the bridge (no functions). Use get/set.');
        }
        return await db[method].apply(db, args.slice(1));
      }
      throw new Error('Use Store.ns.get / Store.ns.set / Store.publish / Store.shared / …');
    }

    if (BUS_OPS.has(op) || op.indexOf('Bus.') === 0) {
      if (!window.Bus) throw new Error('Bus is not available.');
      const name = op.split('.')[1];
      if (name === 'on') {
        throw new Error('Bus.on cannot cross the bridge (no functions). Use Bus.get for last value.');
      }
      if (name !== 'publish' && name !== 'get') {
        throw new Error('Bridge refused Bus.' + name);
      }
      return await Bus[name].apply(Bus, args);
    }

    if (ACCOUNT_OPS.has(op)) {
      if (!window.Accounts) throw new Error('Accounts is not available.');
      const name = op.split('.')[1];
      const allowed = new Set(['has', 'connect', 'ensure', 'disconnect', 'profile', 'authCredential']);
      if (!allowed.has(name)) {
        throw new Error('Bridge refused Accounts.' + name);
      }
      // accessToken / require stay off the bridge. authCredential is the
      // deliberate door for live sites that need Firebase Google sign-in.
      return await Accounts[name].apply(Accounts, args);
    }

    if (JOB_OPS.has(op)) {
      if (!window.Jobs) throw new Error('Jobs is not available.');
      const name = op.split('.')[1];
      return await Jobs[name].apply(Jobs, args);
    }

    if (INBOX_OPS.has(op)) {
      if (!window.Inbox) throw new Error('Inbox is not available.');
      const name = op.split('.')[1];
      return await Inbox[name].apply(Inbox, args);
    }

    throw new Error('Bridge refused unknown op: ' + op);
  }

  /**
   * Start listening. allowedOrigin is the https origin of the iframe site
   * (e.g. https://ask-a-question-56c20.web.app).
   */
  function listen({ allowedOrigin, targetWindow, appId } = {}) {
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
        const result = await runOp(op, data.args, { appId });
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

  window.ShelfBridge = { listen, originOf, runOp };
})();
