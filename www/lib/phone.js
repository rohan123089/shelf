/* ============================================================
   phone.js — the one place that talks to the actual phone.
   Classic script. Exposes window.Phone. No build step, no npm.

   Write this once. Every app in the shell calls it and never
   thinks about permissions or plugins again.

       await Phone.remind('Log your hours', '20:00');
       await Phone.addEvent({ title: 'SEVA Clinic', start: '2026-07-18T09:00' });

   Runs in a plain browser too. When something isn't available
   (you're testing on a laptop, or a plugin isn't installed yet)
   it degrades quietly instead of crashing the page — check
   Phone.isNative if you want to hide a button.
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
  const plugin = name => viaReal(name, (cap() && cap().Plugins && cap().Plugins[name]) || null);
  const isNative = !!(cap() && cap().isNativePlatform && cap().isNativePlatform());
  // Capture before ToolAPI hides the global adapter from same-origin tools.
  const keyVault = window.__ShelfKeyVault || window.Keys || null;
  const privateFetch =
    window.__ShelfRawFetch ||
    (window.Guard && Guard.rawFetch) ||
    (window.fetch && window.fetch.bind(window));

  const warn = (what) => console.warn(`[Phone] ${what} isn't available here — running in a browser, or the plugin isn't installed yet.`);

  // lockParent seals window.Audit; shell logging must keep using the real one.
  function shelfAudit() {
    if (window.__ShelfAudit) return window.__ShelfAudit;
    return {
      write() {},
      bytes(v) { return v == null ? 0 : String(v).length; },
      host(u) { return String(u || '').slice(0, 60); },
      around(_e, fn) { return fn(); },
    };
  }

  /* ---------- time helpers ---------- */
  // Accepts: Date | '2026-07-18T09:00' | '20:00' (next time it's 20:00)
  function when(t) {
    if (t instanceof Date) return t;
    if (typeof t === 'string' && /^\d{1,2}:\d{2}$/.test(t)) {
      const [h, m] = t.split(':').map(Number);
      const d = new Date();
      d.setHours(h, m, 0, 0);
      if (d <= new Date()) d.setDate(d.getDate() + 1); // already passed today
      return d;
    }
    const d = new Date(t);
    if (isNaN(d)) throw new Error(`Phone: can't read the time "${t}"`);
    return d;
  }

  const id = () => Math.floor(Math.random() * 2147483000);

  /* ---------- permissions ---------- */
  // Flatten plugin permission payloads into a short status string.
  function permStatus(r) {
    if (r == null) return 'unavailable';
    if (typeof r === 'string') return r;
    if (typeof r.result === 'string') return r.result;
    if (typeof r.display === 'string') return r.display;
    for (const k of ['location', 'coarseLocation', 'camera', 'photos',
                     'contacts', 'speechRecognition', 'sms', 'receive', 'usage',
                     'notifyPolicy', 'overlay', 'launch', 'control', 'secureSettings',
                     'writeSettings', 'policyAccess']) {
      if (typeof r[k] === 'string') return r[k];
    }
    const vals = Object.values(r).filter(v => typeof v === 'string');
    return vals[0] || 'unknown';
  }

  /** Combine read+write calendar scopes into one status string. */
  function calendarPermPair(read, write) {
    if (read === 'granted' && write === 'granted') return 'granted';
    if (read === 'denied' || write === 'denied') return 'denied';
    if (read === 'prompt' || write === 'prompt') return 'prompt';
    if (read === 'limited' || write === 'limited') return 'limited';
    return read !== 'unavailable' ? read : write;
  }

  /** Labels for the Set up checklist (stable order). */
  const PERM_ORDER = [
    'notifications', 'calendar', 'location', 'camera',
    'contacts', 'messages', 'microphone', 'scan', 'usage',
    'notifyPolicy', 'overlay', 'launch', 'control', 'writeSettings', 'secureSettings',
  ];

  /**
   * Check current permission state without prompting.
   * Home Set up screen uses this to draw the checklist.
   */
  async function status() {
    const results = {};

    const LN = plugin('LocalNotifications');
    if (LN && LN.checkPermissions) {
      try { results.notifications = permStatus(await LN.checkPermissions()); }
      catch (_) { results.notifications = 'unknown'; }
    } else if ('Notification' in window) {
      results.notifications = Notification.permission;
    } else {
      results.notifications = 'unavailable';
    }

    results.calendar = await checkOne('calendar');
    results.location = await checkOne('location');
    results.camera = await checkOne('camera');
    results.contacts = await checkOne('contacts');
    results.messages = await checkOne('messages');
    results.microphone = await checkOne('mic');
    results.scan = await checkOne('scan');
    results.usage = await checkOne('usage');
    results.notifyPolicy = await checkOne('notifyPolicy');
    results.overlay = await checkOne('overlay');
    results.launch = await checkOne('launch');
    results.control = await checkOne('control');
    results.writeSettings = await checkOne('writeSettings');
    results.secureSettings = await checkOne('secureSettings');

    return results;
  }

  async function checkOne(what) {
    if (what === 'notifications' || what === 'notify') {
      const LN = plugin('LocalNotifications');
      if (LN && LN.checkPermissions) {
        try { return permStatus(await LN.checkPermissions()); }
        catch (_) { return 'unknown'; }
      }
      if ('Notification' in window) return Notification.permission;
      return 'unavailable';
    }
    if (what === 'calendar') {
      const Cal = plugin('CapacitorCalendar');
      if (Cal) {
        // Plugin has checkPermission / checkAllPermissions — not checkFullCalendarAccess.
        try {
          if (Cal.checkPermission) {
            const read = permStatus(await Cal.checkPermission({ scope: 'readCalendar' }));
            const write = permStatus(await Cal.checkPermission({ scope: 'writeCalendar' }));
            return calendarPermPair(read, write);
          }
          if (Cal.checkAllPermissions) {
            const all = await Cal.checkAllPermissions();
            const map = (all && all.result) || all || {};
            return calendarPermPair(
              permStatus(map.readCalendar),
              permStatus(map.writeCalendar)
            );
          }
        } catch (_) {
          return 'unknown';
        }
        return 'prompt';
      }
      // Fallback: @shelf/calendar exposes Capacitor-generated readCalendar permission.
      const Shelf = plugin('ShelfCalendar');
      if (Shelf && Shelf.checkPermissions) {
        try { return permStatus(await Shelf.checkPermissions()); }
        catch (_) { return 'unknown'; }
      }
      return 'unavailable';
    }
    if (what === 'mic' || what === 'microphone') {
      const S = plugin('SpeechRecognition');
      if (!S || !S.checkPermissions) return 'unavailable';
      try { return permStatus(await S.checkPermissions()); }
      catch (_) { return 'unknown'; }
    }
    if (what === 'messages' || what === 'sms') {
      const M = plugin('Messages');
      if (!M || !M.checkPermissions) return 'unavailable';
      try { return permStatus(await M.checkPermissions()); }
      catch (_) { return 'unknown'; }
    }
    if (what === 'usage') {
      const U = plugin('Usage');
      if (!U || !U.checkPermissions) return 'unavailable';
      try { return permStatus(await U.checkPermissions()); }
      catch (_) { return 'unknown'; }
    }
    if (what === 'notifyPolicy' || what === 'notificationPolicy') {
      const N = plugin('NotifyPolicy');
      if (!N || !N.checkPermissions) return 'unavailable';
      try { return permStatus(await N.checkPermissions()); }
      catch (_) { return 'unknown'; }
    }
    if (what === 'overlay') {
      const O = plugin('Overlay');
      if (!O || !O.checkPermissions) return 'unavailable';
      try { return permStatus(await O.checkPermissions()); }
      catch (_) { return 'unknown'; }
    }
    if (what === 'launch' || what === 'launchIntercept') {
      const L = plugin('Launch');
      if (!L || !L.checkPermissions) return 'unavailable';
      try { return permStatus(await L.checkPermissions()); }
      catch (_) { return 'unknown'; }
    }
    if (what === 'writeSettings') {
      const D = plugin('Display');
      if (!D || !D.checkPermissions) return 'unavailable';
      try {
        const r = await D.checkPermissions();
        return permStatus(r && { writeSettings: r.writeSettings });
      } catch (_) { return 'unknown'; }
    }
    if (what === 'control') {
      const C = plugin('Control');
      if (!C || !C.checkPermissions) return 'unavailable';
      try { return permStatus(await C.checkPermissions()); }
      catch (_) { return 'unknown'; }
    }
    if (what === 'secureSettings' || what === 'display' || what === 'grayscale') {
      const D = plugin('Display');
      if (!D || !D.checkPermissions) return 'unavailable';
      try {
        const r = await D.checkPermissions();
        return permStatus(r && (r.secureSettings != null ? { secureSettings: r.secureSettings } : r));
      } catch (_) { return 'unknown'; }
    }
    const P = {
      location: 'Geolocation',
      camera: 'Camera',
      contacts: 'Contacts',
      scan: 'BarcodeScanner',
    }[what];
    const M = plugin(P);
    if (!M || !M.checkPermissions) return 'unavailable';
    try { return permStatus(await M.checkPermissions()); }
    catch (_) { return 'unknown'; }
  }

  /**
   * Ask for every phone permission tools need. Home screen Set up runs this;
   * first launch does too. Safe to call again — Android only re-prompts when
   * something is still denied / not-yet-asked.
   */
  async function ask() {
    const results = {};

    results.notifications = await allow('notifications');

    // FCM push stays under Connect → Sync (Inbox.init). Do not await
    // PushNotifications.register() here — without google-services (or when the
    // token never arrives) it can hang and skip calendar / location / the rest.

    results.calendar = await allow('calendar');
    results.location = await allow('location');
    results.camera = await allow('camera');
    results.contacts = await allow('contacts');
    results.messages = await allow('messages');
    results.microphone = await allow('mic');
    results.scan = await allow('scan');
    // Special settings doors open their own screens — report only during
    // batch ask; tools call Phone.allow('usage'|'notifyPolicy'|'overlay') when needed.
    results.usage = await checkOne('usage');
    results.notifyPolicy = await checkOne('notifyPolicy');
    results.overlay = await checkOne('overlay');
    results.launch = await checkOne('launch');
    results.control = await checkOne('control');
    results.writeSettings = await checkOne('writeSettings');
    results.secureSettings = await checkOne('secureSettings');

    return results;
  }

  /** Ask for one permission at the moment it's needed. */
  async function allow(what) {
    if (what === 'notifications' || what === 'notify') {
      const LN = plugin('LocalNotifications');
      if (LN && LN.requestPermissions) {
        try { return permStatus(await LN.requestPermissions()); }
        catch (_) { return 'denied'; }
      }
      if ('Notification' in window && Notification.requestPermission) {
        try { return await Notification.requestPermission(); }
        catch (_) { return 'denied'; }
      }
      return 'unavailable';
    }
    if (what === 'calendar') {
      const Cal = plugin('CapacitorCalendar');
      if (Cal && Cal.requestFullCalendarAccess) {
        try { return permStatus(await Cal.requestFullCalendarAccess()); }
        catch (_) { return 'denied'; }
      }
      const Shelf = plugin('ShelfCalendar');
      if (Shelf && Shelf.requestPermissions) {
        try { return permStatus(await Shelf.requestPermissions()); }
        catch (_) { return 'denied'; }
      }
      return 'unavailable';
    }
    if (what === 'mic' || what === 'microphone') {
      const S = plugin('SpeechRecognition');
      if (!S || !S.requestPermissions) return 'unavailable';
      try { return permStatus(await S.requestPermissions()); }
      catch (_) { return 'denied'; }
    }
    if (what === 'messages' || what === 'sms') {
      const M = plugin('Messages');
      if (!M || !M.requestPermissions) return 'unavailable';
      try { return permStatus(await M.requestPermissions()); }
      catch (_) { return 'denied'; }
    }
    if (what === 'usage') {
      const U = plugin('Usage');
      if (!U || !U.requestPermissions) return 'unavailable';
      try {
        // Opens Settings → Usage access when not already granted.
        return permStatus(await U.requestPermissions());
      } catch (_) { return 'denied'; }
    }
    if (what === 'notifyPolicy' || what === 'notificationPolicy') {
      const N = plugin('NotifyPolicy');
      if (!N || !N.requestPermissions) return 'unavailable';
      try {
        // Opens Settings → Notification access when not already granted.
        return permStatus(await N.requestPermissions());
      } catch (_) { return 'denied'; }
    }
    if (what === 'overlay') {
      const O = plugin('Overlay');
      if (!O || !O.requestPermissions) return 'unavailable';
      try {
        // Opens Settings → Display over other apps when not already granted.
        return permStatus(await O.requestPermissions());
      } catch (_) { return 'denied'; }
    }
    if (what === 'launch' || what === 'launchIntercept') {
      const L = plugin('Launch');
      if (!L || !L.requestPermissions) return 'unavailable';
      try {
        // Opens Settings → Accessibility when not already granted.
        return permStatus(await L.requestPermissions());
      } catch (_) { return 'denied'; }
    }
    if (what === 'writeSettings') {
      const D = plugin('Display');
      if (!D || !D.checkPermissions) return 'unavailable';
      const cur = await checkOne('writeSettings');
      if (cur === 'granted') return cur;
      try {
        // Opens Settings → Modify system settings for Shelf.
        if (D.openSettings) await D.openSettings({ which: 'writeSettings' });
      } catch (_) { return 'denied'; }
      return cur;
    }
    if (what === 'control') {
      const C = plugin('Control');
      if (!C || !C.requestPermissions) return 'unavailable';
      try {
        // Opens Settings → Accessibility when Shelf control is not enabled.
        return permStatus(await C.requestPermissions());
      } catch (_) { return 'denied'; }
    }
    if (what === 'secureSettings' || what === 'display' || what === 'grayscale') {
      const D = plugin('Display');
      if (!D || !D.requestPermissions) return 'unavailable';
      try {
        // Opens Accessibility; WRITE_SECURE_SETTINGS still needs adb pm grant.
        const r = await D.requestPermissions();
        return permStatus(r && (r.secureSettings != null ? { secureSettings: r.secureSettings } : r));
      } catch (_) { return 'denied'; }
    }
    const P = {
      location: 'Geolocation',
      camera: 'Camera',
      contacts: 'Contacts',
      scan: 'BarcodeScanner',
    }[what];
    const M = plugin(P);
    if (!M || !M.requestPermissions) return 'unavailable';
    try { return permStatus(await M.requestPermissions()); }
    catch (_) { return 'denied'; }
  }

  /**
   * Hard doors: open the grant screen if needed, then fail closed unless granted.
   * HTML tools should call this before any Phone API that needs a door — or call
   * the API (most already require it). Reach doors open system Settings; Phone
   * doors use the normal Android popup.
   *
   *   await Phone.requireDoor('overlay')
   *   await Phone.requireDoor('location')
   *   await Phone.grayscaleLevel(0.5)
   */
  async function requireDoor(what) {
    const st = await allow(what);
    if (st === 'granted' || st === 'limited') return st;
    const hints = {
      notifications: 'Connect → Phone → Notifications (Ask for all, or Fix).',
      calendar: 'Connect → Phone → Calendar.',
      location: 'Connect → Phone → Location.',
      camera: 'Connect → Phone → Camera.',
      contacts: 'Connect → Phone → Contacts.',
      messages: 'Connect → Phone → Messages.',
      microphone: 'Connect → Phone → Microphone.',
      mic: 'Connect → Phone → Microphone.',
      scan: 'Connect → Phone → Barcode scan.',
      usage: 'Connect → Phone → Usage access (Enable opens Settings).',
      notifyPolicy: 'Connect → Phone → Notification access.',
      overlay: 'Connect → Phone → Display over other apps.',
      launch: 'Connect → Phone → Launch intercept (Accessibility).',
      control: 'Connect → Phone → Phone control (Accessibility → Shelf phone control).',
      writeSettings: 'Connect → Phone → Change system settings (Settings → Modify system settings → Shelf).',
      secureSettings:
        'System grayscale write needs: adb shell pm grant com.rohan.shelf android.permission.WRITE_SECURE_SETTINGS — or use grayscaleLevel for a variable wash (overlay).',
    };
    const key = what || 'permission';
    throw new Error(
      key + ' is still ' + st + '. ' +
      (hints[key] || 'Open Connect → Phone.') +
      (['usage', 'notifyPolicy', 'overlay', 'launch', 'control', 'writeSettings', 'secureSettings'].includes(key)
        ? ' Shelf opened (or tried to open) the system Settings screen — enable Shelf there, return to the tool, and retry.'
        : ' Allow the permission when prompted, or open App info if Android stopped asking.')
    );
  }

  /**
   * Opens Android Settings → Apps → Shelf so the user can flip a denied
   * permission. After Deny once, the system often will not re-prompt.
   * For usage / notify policy / overlay, prefer Phone.allow for those doors.
   */
  async function openAppSettings() {
    shelfAudit().write({ kind: 'phone', action: 'open-settings', target: 'settings', dir: 'local' });
    const H = plugin('Homescreen');
    if (H && H.openAppSettings) {
      return H.openAppSettings();
    }
    if (isNative) {
      throw new Error('This build cannot open app settings. Update Shelf, then try again.');
    }
    warn('openAppSettings');
  }

  /* ---------- usage stats (PACKAGE_USAGE_STATS) ----------
     Special settings permission — not a normal runtime dialog.
     User enables Shelf under Settings → Usage access. */

  /**
   * Per-app foreground time in a window.
   *
   *   await Phone.allow('usage')   // opens Usage access if needed
   *   await Phone.usage()          // last 24h, top apps
   *   await Phone.usage({ since: Date.now() - 7*864e5, limit: 20 })
   *
   * → [{ packageName, label, totalTimeForegroundMs, lastTimeUsed }, ...]
   */
  async function usage({ since = null, until = null, limit = 40 } = {}) {
    const U = plugin('Usage');
    if (!U || !U.query) {
      warn('usage');
      if (isNative) {
        throw new Error('This build has no Usage plugin. Update Shelf, then try again.');
      }
      return [];
    }

    await requireDoor('usage');

    const opts = { limit };
    if (since != null) opts.since = when(since).getTime();
    if (until != null) opts.until = when(until).getTime();

    const r = await U.query(opts);
    const apps = (r && r.apps) || [];
    shelfAudit().write({
      kind: 'phone', action: 'usage', target: 'usage-stats', dir: 'in',
      note: `${apps.length} apps` +
        (r && r.since != null ? ` · ${new Date(r.since).toLocaleDateString()}` : '') +
        (r && r.until != null ? `–${new Date(r.until).toLocaleDateString()}` : ''),
    });
    return apps;
  }

  /**
   * Best-effort package currently in the foreground.
   *   await Phone.usageActive() → { packageName, label } | null
   */
  async function usageActive() {
    const U = plugin('Usage');
    if (!U || !U.foreground) {
      warn('usageActive');
      return null;
    }

    await requireDoor('usage');

    const r = await U.foreground();
    const pkg = r && r.packageName;
    shelfAudit().write({
      kind: 'phone', action: 'usage-active', target: 'usage-stats', dir: 'in',
      note: pkg ? 'foreground' : 'unknown',
    });
    if (!pkg) return null;
    return { packageName: pkg, label: (r && r.label) || pkg };
  }

  /* ---------- notification policy (NotificationListenerService) ----------
     Special settings permission — enable Shelf under Notification access.
     Mute cancels other apps' posts; Activity never logs titles or bodies. */

  /**
   * Mute / block notifications from other apps.
   *
   *   await Phone.allow('notifyPolicy')
   *   await Phone.notifyMute()                          // all other apps
   *   await Phone.notifyMute({ packages: ['com.x'] })   // listed only
   *
   * → { enabled, packageCount, listening, policyAccess, cancelled }
   */
  async function notifyMute({ packages = null } = {}) {
    const N = plugin('NotifyPolicy');
    if (!N || !N.setMute) {
      warn('notifyMute');
      if (isNative) {
        throw new Error('This build has no NotifyPolicy plugin. Update Shelf, then try again.');
      }
      return { enabled: false, packageCount: 0, listening: false };
    }

    await requireDoor('notifyPolicy');

    const opts = { enabled: true };
    if (Array.isArray(packages)) opts.packages = packages.map(String);

    const r = await N.setMute(opts);
    const count = (r && r.packageCount) || 0;
    shelfAudit().write({
      kind: 'phone', action: 'notify-mute', target: 'notify-policy', dir: 'local',
      note: count > 0 ? `${count} packages` : 'all',
    });
    return r || { enabled: true, packageCount: count };
  }

  /** Stop muting. Returns mute snapshot. */
  async function notifyUnmute() {
    const N = plugin('NotifyPolicy');
    if (!N || !N.setMute) {
      warn('notifyUnmute');
      return { enabled: false, packageCount: 0, listening: false };
    }
    await requireDoor('notifyPolicy');
    const r = await N.setMute({ enabled: false });
    shelfAudit().write({
      kind: 'phone', action: 'notify-unmute', target: 'notify-policy', dir: 'local',
    });
    return r || { enabled: false };
  }

  /**
   * Real system grayscale through a Mode (Android 15+; needs Do Not Disturb access).
   *   await Phone.grayscaleMode(true)    // screen goes gray
   *   await Phone.grayscaleMode(false)
   * On or off only — no strength. Whether Android honours it for Shelf is
   * device-dependent: errors say what the phone refused. For a gradient use
   * Phone.grayscaleLevel (veil).
   */
  async function grayscaleMode(on = true) {
    const N = plugin('NotifyPolicy');
    if (!N || !N.grayscaleModeSet) {
      warn('grayscaleMode');
      if (isNative) throw new Error('This build has no grayscale mode. Update Shelf, then try again.');
      return null;
    }
    const st = N.grayscaleModeGet ? await N.grayscaleModeGet() : null;
    if (st && st.supported && !st.policyAccess && N.openPolicyAccessSettings) {
      await N.openPolicyAccessSettings();
    }
    const r = await N.grayscaleModeSet({ on: !!on });
    shelfAudit().write({
      kind: 'phone', action: 'grayscale-mode', target: 'notify-policy', dir: 'local',
      note: on ? 'on' : 'off',
    });
    return r;
  }

  /* ---------- overlay (SYSTEM_ALERT_WINDOW) ----------
     Special settings permission — Display over other apps. */

  /**
   * Show a full-screen overlay over other apps.
   *
   *   await Phone.allow('overlay')
   *   await Phone.overlayShow({ title: 'Focus', body: 'Stay on task' })
   *
   * Activity logs show/hide only — never title/body text.
   */
  async function overlayShow({ title = '', body = '', opacity = 0.92, dismissible = true } = {}) {
    const O = plugin('Overlay');
    if (!O || !O.show) {
      warn('overlayShow');
      if (isNative) {
        throw new Error('This build has no Overlay plugin. Update Shelf, then try again.');
      }
      return { shown: false };
    }

    await requireDoor('overlay');

    const r = await O.show({ title, body, opacity, dismissible });
    shelfAudit().write({
      kind: 'phone', action: 'overlay-show', target: 'overlay', dir: 'local',
      note: 'shown',
    });
    return r || { shown: true };
  }

  /** Hide the overlay if showing. */
  async function overlayHide() {
    const O = plugin('Overlay');
    if (!O || !O.hide) {
      warn('overlayHide');
      return { shown: false };
    }
    const r = await O.hide();
    shelfAudit().write({
      kind: 'phone', action: 'overlay-hide', target: 'overlay', dir: 'local',
    });
    return r || { shown: false };
  }

  /* ---------- overlay panels: HTML drawn over other apps ----------
     A panel is a locked-down WebView in a SYSTEM_ALERT_WINDOW window. The
     page gets no Shelf globals and no network (native blocks every request
     that is not inline). It talks back with window.ShelfPanel.post(obj) and
     hears the tool via window.onShelfMessage = fn. */

  const PANEL_MAX_HTML = 256 * 1024;
  const PANEL_MAX_MSG = 64 * 1024;
  const PANEL_GRAVITY = ['top', 'bottom', 'center', 'left', 'right',
    'top-left', 'top-right', 'bottom-left', 'bottom-right'];
  const panelListeners = [];
  let panelWired = false;

  function panelDim(v, label) {
    if (v == null || v === 'match') return 'match';
    if (v === 'wrap') return 'wrap';
    const n = Number(v);
    if (!isFinite(n) || n <= 0 || n > 4000) {
      throw new Error('overlayPanel ' + label + ' must be "match", "wrap" or 1–4000 (dp).');
    }
    return Math.round(n);
  }

  function panelOffset(v, label) {
    if (v == null) return 0;
    const n = Number(v);
    if (!isFinite(n) || Math.abs(n) > 4000) {
      throw new Error('overlayPanel ' + label + ' must be a number of dp.');
    }
    return Math.round(n);
  }

  function panelId(id) {
    const v = id == null ? 'main' : String(id);
    if (!/^[A-Za-z0-9_-]{1,32}$/.test(v)) {
      throw new Error('overlayPanel id must be 1–32 letters, digits, _ or -.');
    }
    return v;
  }

  /**
   *   await Phone.overlayPanel({
   *     id: 'hud', html: '<button onclick="ShelfPanel.post({tap:1})">Snooze</button>',
   *     width: 280, height: 120, gravity: 'top-right', x: 8, y: 40,
   *     touchable: true,   // false = taps pass through to the app below
   *     focusable: false,  // true only when the panel has a text field
   *   })
   * Calling again with the same id replaces that panel.
   */
  async function overlayPanel(opts = {}) {
    const html = opts.html;
    if (typeof html !== 'string' || !html.trim()) {
      throw new Error('overlayPanel needs html (a string).');
    }
    if (html.length > PANEL_MAX_HTML) {
      throw new Error('overlayPanel html is too large (max 256 KB).');
    }
    const gravity = opts.gravity == null ? 'center' : String(opts.gravity);
    if (!PANEL_GRAVITY.includes(gravity)) {
      throw new Error('overlayPanel gravity must be one of: ' + PANEL_GRAVITY.join(', ') + '.');
    }
    const args = {
      id: panelId(opts.id),
      html,
      width: panelDim(opts.width, 'width'),
      height: panelDim(opts.height, 'height'),
      x: panelOffset(opts.x, 'x'),
      y: panelOffset(opts.y, 'y'),
      gravity,
      touchable: opts.touchable !== false,
      focusable: opts.focusable === true,
      opacity: opts.opacity == null ? 1 : Math.min(1, Math.max(0, Number(opts.opacity) || 0)),
    };

    const O = plugin('Overlay');
    if (!O || !O.panel) {
      warn('overlayPanel');
      if (isNative) throw new Error('This build has no overlay panels. Update Shelf, then try again.');
      return { shown: false };
    }
    await requireDoor('overlay');
    wirePanelMessages();
    const r = await O.panel(args);
    shelfAudit().write({
      kind: 'phone', action: 'overlay-panel', target: 'overlay', dir: 'local',
      out: html.length, note: args.id,
    });
    return r || { shown: true, id: args.id };
  }

  /** Send a JSON-able message to a panel (it receives window.onShelfMessage(msg)). */
  async function overlayPanelPost(id, message) {
    const json = JSON.stringify(message === undefined ? null : message);
    if (json.length > PANEL_MAX_MSG) throw new Error('overlayPanel message is too large (max 64 KB).');
    const O = plugin('Overlay');
    if (!O || !O.panelPost) { warn('overlayPanelPost'); return { delivered: false }; }
    const r = await O.panelPost({ id: panelId(id), json });
    shelfAudit().write({
      kind: 'phone', action: 'overlay-panel-post', target: 'overlay', dir: 'local',
      out: json.length, note: panelId(id),
    });
    return r || { delivered: true };
  }

  /** Close one panel, or every panel when no id is given. */
  async function overlayPanelClose(id) {
    const O = plugin('Overlay');
    if (!O || !O.panelClose) { warn('overlayPanelClose'); return { closed: false }; }
    const r = await O.panelClose(id == null ? {} : { id: panelId(id) });
    shelfAudit().write({
      kind: 'phone', action: 'overlay-panel-close', target: 'overlay', dir: 'local',
      note: id == null ? 'all' : panelId(id),
    });
    return r || { closed: true };
  }

  function wirePanelMessages() {
    if (panelWired) return;
    const O = plugin('Overlay');
    if (!O || !O.addListener) return;
    panelWired = true;
    try {
      O.addListener('overlayMessage', ev => {
        let message = ev && ev.json;
        try { message = JSON.parse(ev.json); } catch (_) {}
        shelfAudit().write({
          kind: 'phone', action: 'overlay-panel-message', target: 'overlay', dir: 'in',
          in: String((ev && ev.json) || '').length,
        });
        for (const fn of panelListeners.slice()) {
          try { fn({ id: ev && ev.id, message }); } catch (_) {}
        }
      });
    } catch (_) { panelWired = false; }
  }

  /** fn({ id, message }) for every ShelfPanel.post() from a panel. Returns an off() function. */
  function onOverlayMessage(fn) {
    if (typeof fn !== 'function') return () => {};
    panelListeners.push(fn);
    wirePanelMessages();
    return () => {
      const i = panelListeners.indexOf(fn);
      if (i >= 0) panelListeners.splice(i, 1);
    };
  }

  /* ---------- phone control (AccessibilityService, separate from launch) ----------
     Read the screen and act on it: tap, swipe, click by label, type, scroll,
     Back/Home/Recents, open apps. Its own door ('control') and its own
     Accessibility entry, because it can read other apps. Native refuses to
     read or act inside Shelf, system Settings, permission dialogs and the
     package installer — so a tool cannot grant itself powers. Password
     fields come back redacted. Activity logs the kind of action and sizes,
     never coordinates, labels, typed text, package names or screen contents. */

  const CONTROL_GLOBALS = ['back', 'home', 'recents', 'notifications',
    'quickSettings', 'lock', 'screenshot', 'powerDialog'];

  function ctlPlugin(method) {
    const C = plugin('Control');
    if (!C || !C[method]) {
      warn('control.' + method);
      if (isNative) throw new Error('This build has no phone control. Update Shelf, then try again.');
      return null;
    }
    return C;
  }

  function ctlCoord(v, label) {
    const n = Number(v);
    if (v == null || v === '' || !isFinite(n) || n < 0 || n > 20000) {
      throw new Error('control: ' + label + ' must be a number of screen pixels (0–20000).');
    }
    return Math.round(n);
  }

  function ctlAudit(action, extra) {
    shelfAudit().write(Object.assign({
      kind: 'phone', action: 'control-' + action, target: 'control', dir: 'local',
    }, extra || {}));
  }

  const control = {
    /** { control: 'granted'|'prompt', serviceEnabled } — no prompt, no door. */
    async status() {
      const C = plugin('Control');
      if (!C || !C.checkPermissions) return { control: 'unavailable', serviceEnabled: false };
      const r = await C.checkPermissions();
      return { control: permStatus(r), serviceEnabled: permStatus(r) === 'granted' };
    },

    /** Accessibility tree of the foreground app: { package, nodes:[{t,d,id,cls,b,k,e,f,s,p}] }. */
    async screen({ maxNodes = 300 } = {}) {
      const n = Math.min(1000, Math.max(1, Math.round(Number(maxNodes) || 300)));
      const C = ctlPlugin('screen'); if (!C) return null;
      await requireDoor('control');
      const r = await C.screen({ maxNodes: n });
      const count = (r && r.nodes && r.nodes.length) || 0;
      ctlAudit('screen', { in: JSON.stringify(r || {}).length, note: count + ' nodes' });
      return r;
    },

    async tap(x, y) {
      const args = { x: ctlCoord(x, 'x'), y: ctlCoord(y, 'y') };
      const C = ctlPlugin('tap'); if (!C) return null;
      await requireDoor('control');
      const r = await C.tap(args);
      ctlAudit('tap');
      return r;
    },

    async swipe(x1, y1, x2, y2, durationMs = 300) {
      if (arguments.length < 4) {
        throw new Error('control.swipe needs x1, y1, x2, y2 (and optional durationMs).');
      }
      const args = {
        x1: ctlCoord(x1, 'x1'), y1: ctlCoord(y1, 'y1'),
        x2: ctlCoord(x2, 'x2'), y2: ctlCoord(y2, 'y2'),
        durationMs: Math.min(5000, Math.max(50, Math.round(Number(durationMs) || 300))),
      };
      const C = ctlPlugin('swipe'); if (!C) return null;
      await requireDoor('control');
      const r = await C.swipe(args);
      ctlAudit('swipe');
      return r;
    },

    /** click('Send') or click({ text, id, desc, index }). Walks up to a clickable parent. */
    async click(sel) {
      const s = typeof sel === 'string' ? { text: sel } : (sel || {});
      const args = {};
      for (const k of ['text', 'id', 'desc']) {
        if (s[k] == null) continue;
        const v = String(s[k]);
        if (v.length > 200) throw new Error('control.click ' + k + ' is too long (max 200).');
        if (v) args[k] = v;
      }
      if (!args.text && !args.id && !args.desc) {
        throw new Error('control.click needs text, id or desc.');
      }
      args.index = Math.max(0, Math.round(Number(s.index) || 0));
      const C = ctlPlugin('click'); if (!C) return null;
      await requireDoor('control');
      const r = await C.click(args);
      ctlAudit('click');
      return r;
    },

    /** Type into the focused field (replaces its text). Refuses password fields. */
    async type(text) {
      if (typeof text !== 'string') throw new Error('control.type needs text (a string).');
      if (text.length > 5000) throw new Error('control.type text is too long (max 5000).');
      const C = ctlPlugin('type'); if (!C) return null;
      await requireDoor('control');
      const r = await C.type({ text });
      ctlAudit('type', { out: text.length });
      return r;
    },

    async scroll(direction) {
      if (!['up', 'down', 'left', 'right'].includes(direction)) {
        throw new Error('control.scroll direction must be up, down, left or right.');
      }
      const C = ctlPlugin('scroll'); if (!C) return null;
      await requireDoor('control');
      const r = await C.scroll({ direction });
      ctlAudit('scroll', { note: direction });
      return r;
    },

    /** back | home | recents | notifications | quickSettings | lock | screenshot | powerDialog */
    async global(action) {
      if (!CONTROL_GLOBALS.includes(action)) {
        throw new Error('control.global action must be one of: ' + CONTROL_GLOBALS.join(', ') + '.');
      }
      const C = ctlPlugin('global'); if (!C) return null;
      await requireDoor('control');
      const r = await C.global({ action });
      ctlAudit('global', { note: action });
      return r;
    },

    /** Launchable apps: { apps: [{ package, label }] }. */
    async apps() {
      const C = ctlPlugin('apps'); if (!C) return null;
      await requireDoor('control');
      const r = await C.apps();
      ctlAudit('apps', { note: ((r && r.apps && r.apps.length) || 0) + ' apps' });
      return r;
    },

    async openApp(pkg) {
      const p = String(pkg || '').trim();
      if (!/^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z0-9_]+)+$/.test(p)) {
        throw new Error('control.openApp needs a package name like com.example.app.');
      }
      const C = ctlPlugin('openApp'); if (!C) return null;
      await requireDoor('control');
      const r = await C.openApp({ package: p });
      ctlAudit('open-app');
      return r;
    },

    /* Shell only (ToolAPI keeps these off every tool): apps phone control must
       never read or act in, on top of the built-in list. Package names are
       exact. The Connect screen is the one caller. */
    async setBlocklist(packages) {
      if (!Array.isArray(packages)) throw new Error('control.setBlocklist needs a list of package names.');
      if (packages.length > 200) throw new Error('control.setBlocklist: too many packages (max 200).');
      const seen = [];
      for (const raw of packages) {
        const p = String(raw || '').trim();
        if (!/^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z0-9_]+)+$/.test(p) || p.length > 200) {
          throw new Error('control.setBlocklist: "' + p.slice(0, 40) + '" is not a package name like com.example.app.');
        }
        if (seen.indexOf(p) < 0) seen.push(p);
      }
      const C = ctlPlugin('setBlocklist'); if (!C) return null;
      const r = await C.setBlocklist({ packages: seen });
      ctlAudit('blocklist', { out: seen.length });
      return r;
    },

    async getBlocklist() {
      const C = ctlPlugin('getBlocklist'); if (!C) return [];
      const r = await C.getBlocklist();
      return (r && Array.isArray(r.packages)) ? r.packages.slice() : [];
    },
  };

  /* ---------- settings: change what Android lets an app change ----------
     An allowlist, not a generic Settings.put. Brightness, screen timeout,
     rotation lock and font scale live in the system table and need the
     writeSettings door (Modify system settings). Volumes, ringer mode, Do Not
     Disturb and the torch need no standing grant (silent / DND need Do Not
     Disturb access, which native opens for you). Wi-Fi, Bluetooth, airplane
     and mobile data cannot be flipped silently by any normal app: open the
     system panel with settings.panel(), or click the quick-settings tile with
     Phone.control. Activity logs which keys changed, never the values. */

  const SET_SYSTEM_KEYS = ['brightness', 'brightnessMode', 'screenOffTimeoutMs',
    'rotationLock', 'fontScale'];
  const SET_VOLUMES = ['media', 'ring', 'alarm', 'notification', 'call'];
  const SET_PANELS = ['internet', 'wifi', 'volume', 'nfc', 'bluetooth', 'airplane'];

  function setNum(v, lo, hi, label) {
    const n = Number(v);
    if (v === '' || v == null || typeof v === 'boolean' || !isFinite(n) || n < lo || n > hi) {
      throw new Error('settings.set ' + label + ' must be a number from ' + lo + ' to ' + hi + '.');
    }
    return n;
  }

  function checkSettingsPatch(patch) {
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
      throw new Error('settings.set needs an object like { brightness: 40 }.');
    }
    const out = {};
    for (const [k, v] of Object.entries(patch)) {
      if (v === undefined) continue;
      switch (k) {
        case 'brightness': out.brightness = Math.round(setNum(v, 0, 100, 'brightness (0–100)')); break;
        case 'brightnessMode':
          if (v !== 'auto' && v !== 'manual') throw new Error('settings.set brightnessMode must be "auto" or "manual".');
          out.brightnessMode = v; break;
        case 'screenOffTimeoutMs':
          out.screenOffTimeoutMs = Math.round(setNum(v, 5000, 1800000, 'screenOffTimeoutMs (5000–1800000)')); break;
        case 'rotationLock':
          if (typeof v !== 'boolean') throw new Error('settings.set rotationLock must be true or false.');
          out.rotationLock = v; break;
        case 'fontScale': out.fontScale = setNum(v, 0.85, 1.5, 'fontScale (0.85–1.5)'); break;
        case 'ringerMode':
          if (!['normal', 'vibrate', 'silent'].includes(v)) throw new Error('settings.set ringerMode must be normal, vibrate or silent.');
          out.ringerMode = v; break;
        case 'dnd':
          if (!['off', 'priority', 'alarms', 'none'].includes(v)) throw new Error('settings.set dnd must be off, priority, alarms or none.');
          out.dnd = v; break;
        case 'volume': {
          if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('settings.set volume needs { media, ring, … } (0–100).');
          const vol = {};
          for (const [vk, vv] of Object.entries(v)) {
            if (!SET_VOLUMES.includes(vk)) throw new Error('settings.set volume key must be one of: ' + SET_VOLUMES.join(', ') + '.');
            vol[vk] = Math.round(setNum(vv, 0, 100, 'volume.' + vk));
          }
          if (!Object.keys(vol).length) throw new Error('settings.set volume is empty.');
          out.volume = vol; break;
        }
        default:
          throw new Error('settings.set does not change "' + k + '". Allowed: ' +
            SET_SYSTEM_KEYS.concat(['ringerMode', 'dnd', 'volume']).join(', ') + '.');
      }
    }
    if (!Object.keys(out).length) throw new Error('settings.set needs at least one setting.');
    return out;
  }

  function displayPlugin(method) {
    const D = plugin('Display');
    if (!D || !D[method]) {
      warn('settings.' + method);
      if (isNative) throw new Error('This build cannot do that yet. Update Shelf, then try again.');
      return null;
    }
    return D;
  }

  const settings = {
    /** Snapshot: brightness, brightnessMode, screenOffTimeoutMs, rotationLock, fontScale,
     *  ringerMode, dnd, volume:{media,ring,alarm,notification,call} (0–100). */
    async get() {
      const D = displayPlugin('getSettings'); if (!D) return null;
      const r = await D.getSettings();
      shelfAudit().write({ kind: 'phone', action: 'settings-get', target: 'settings', dir: 'local' });
      return r;
    },

    async set(patch) {
      const clean = checkSettingsPatch(patch);
      const D = displayPlugin('setSettings'); if (!D) return null;
      if (Object.keys(clean).some(k => SET_SYSTEM_KEYS.includes(k))) {
        await requireDoor('writeSettings');
      }
      const r = await D.setSettings(clean);
      shelfAudit().write({
        kind: 'phone', action: 'settings-set', target: 'settings', dir: 'local',
        note: Object.keys(clean).join(','),
      });
      return r;
    },

    /** internet | wifi | volume | nfc | bluetooth | airplane — the system's own toggle sheet. */
    async panel(name) {
      if (!SET_PANELS.includes(name)) {
        throw new Error('settings.panel must be one of: ' + SET_PANELS.join(', ') + '.');
      }
      const D = displayPlugin('openPanel'); if (!D) return null;
      const r = await D.openPanel({ panel: name });
      shelfAudit().write({
        kind: 'phone', action: 'settings-panel', target: 'settings', dir: 'local', note: name,
      });
      return r;
    },

    async torch(on) {
      if (typeof on !== 'boolean') throw new Error('settings.torch needs true or false.');
      const D = displayPlugin('torch'); if (!D) return null;
      const r = await D.torch({ on });
      shelfAudit().write({
        kind: 'phone', action: 'settings-torch', target: 'settings', dir: 'local', note: on ? 'on' : 'off',
      });
      return r;
    },
  };

  /* ---------- launch intercept (AccessibilityService) ----------
     User enables Shelf under Settings → Accessibility. Policy persists
     in native prefs so it still runs with no WebView alive. */

  /**
   * Arm launch intercept. Sends Home when a listed package comes to the front.
   *
   *   await Phone.allow('launch')
   *   await Phone.launchArm({ packages: ['com.instagram.android'] })
   *   await Phone.launchDisarm()
   *
   * launchIntercept(opts) is an alias for launchArm (kept for older call sites).
   */
  async function launchArm({ packages = [], action = 'home' } = {}) {
    const L = plugin('Launch');
    if (!L || !L.arm) {
      warn('launchArm');
      if (isNative) {
        throw new Error('This build has no Launch plugin. Update Shelf, then try again.');
      }
      return null;
    }
    await requireDoor('launch');
    const list = Array.isArray(packages) ? packages.filter(Boolean) : [];
    const r = await L.arm({ packages: list, action: action || 'home' });
    shelfAudit().write({
      kind: 'phone', action: 'launch-arm', target: 'launch', dir: 'local',
      out: list.length,
      note: action || 'home',
    });
    return r || { ok: true, packageCount: list.length };
  }

  async function launchDisarm() {
    const L = plugin('Launch');
    if (!L || !L.disarm) {
      warn('launchDisarm');
      return { ok: true, armed: false };
    }
    const r = await L.disarm();
    shelfAudit().write({
      kind: 'phone', action: 'launch-disarm', target: 'launch', dir: 'local',
    });
    return r || { ok: true, armed: false };
  }

  async function launchStatus() {
    const L = plugin('Launch');
    if (!L || !L.status) {
      warn('launchStatus');
      return { serviceEnabled: false, armed: false, packageCount: 0 };
    }
    return L.status();
  }

  /** Alias: arm intercept. Pass { packages } or call launchDisarm to clear. */
  async function launchIntercept(opts) {
    if (opts == null || (Array.isArray(opts.packages) && opts.packages.length === 0)) {
      return launchDisarm();
    }
    return launchArm(opts);
  }

  /* ---- launch rules: the tool supplies ALL policy; Shelf stores + enforces ----
   *
   *   await Phone.launchRules([{
   *     id: 'morning-social',
   *     packages: ['com.instagram.android', 'com.facebook.katana'],
   *     days: [1,2,3,4,5],            // 0 = Sun … 6 = Sat; omit = every day
   *     from: '06:00', to: '12:00',   // omit = all day; to < from wraps midnight
   *     until: Date.now() + 7 * 864e5,// optional expiry
   *     action: 'home',               // or { open: { package } } | { open: { path, id } }
   *   }]);
   */
  function hhmm(v, what) {
    if (v == null || v === '') return -1;
    if (typeof v === 'number' && v >= 0 && v < 1440) return Math.floor(v);
    const m = /^(\d{1,2}):(\d{2})$/.exec(String(v));
    if (!m || +m[1] > 23 || +m[2] > 59) {
      throw new Error('Launch rule ' + what + ' must be "HH:MM". Got ' + JSON.stringify(v) + '.');
    }
    return +m[1] * 60 + +m[2];
  }

  function normalizeLaunchRule(r, i) {
    if (!r || typeof r !== 'object') throw new Error('Launch rule ' + i + ' must be an object.');
    const packages = (Array.isArray(r.packages) ? r.packages : []).filter(Boolean).map(String);
    if (!packages.length) throw new Error('Launch rule ' + i + ' needs at least one package.');
    const days = (Array.isArray(r.days) ? r.days : []).map(Number);
    if (days.some(d => !Number.isInteger(d) || d < 0 || d > 6)) {
      throw new Error('Launch rule ' + i + ' days must be 0 (Sunday) to 6 (Saturday).');
    }
    const from = hhmm(r.from, 'from');
    const to = hhmm(r.to, 'to');
    if ((from < 0) !== (to < 0)) throw new Error('Launch rule ' + i + ' needs both from and to, or neither.');
    const out = {
      id: String(r.id || ('rule-' + i)), packages, days, from, to,
      until: r.until ? Number(r.until) : 0, action: 'home',
    };
    Object.assign(out, launchAction(r.action, 'Launch rule ' + i, false));
    if (r.allowGrants) out.allowGrants = true;
    if (r.meter) out.meter = normalizeMeter(r.meter, i);
    return out;
  }

  /** "home" | { open: { package } | { path, id } } → native fields. */
  function launchAction(a, where, allowNone) {
    if (a == null || a === '' || a === 'none') {
      if (allowNone) return { action: '' };
      return { action: 'home' };
    }
    if (a === 'home') return { action: 'home' };
    const open = a.open || a;
    if (!open || typeof open !== 'object' || (!open.package && !open.path)) {
      throw new Error(where + ' action must be "home" or { open: { package } | { path } }.');
    }
    if (open.path && String(open.path).startsWith('/')) {
      throw new Error(where + ' open.path must be relative (no leading /).');
    }
    return {
      action: 'open',
      openPackage: open.package ? String(open.package) : '',
      openPath: open.path ? String(open.path) : '',
      openId: open.id ? String(open.id) : '',
    };
  }

  /** 90000 | '90s' | '5m' | '1h' → ms. */
  function duration(v, what) {
    if (typeof v === 'number' && v >= 0 && isFinite(v)) return Math.floor(v);
    const m = /^(\d+(?:\.\d+)?)\s*(s|m|h)$/.exec(String(v == null ? '' : v).trim());
    if (!m) throw new Error(what + ' must be a duration like "90s", "5m", "1h" (or ms). Got ' + JSON.stringify(v) + '.');
    return Math.round(+m[1] * ({ s: 1e3, m: 6e4, h: 36e5 })[m[2]]);
  }

  function normalizeMeter(m, i) {
    if (!m || typeof m !== 'object') throw new Error('Launch rule ' + i + ' meter must be an object.');
    const per = m.per === 'day' ? 'day' : 'session';
    if (m.per && m.per !== 'day' && m.per !== 'session') {
      throw new Error('Launch rule ' + i + ' meter.per must be "session" or "day".');
    }
    const steps = (Array.isArray(m.steps) ? m.steps : []).map((st, j) => {
      const where = 'Launch rule ' + i + ' meter step ' + j;
      if (!st || typeof st !== 'object') throw new Error(where + ' must be an object.');
      const out = { at: duration(st.at, where + ' at'), veil: -1, action: '' };
      if (st.veil != null) {
        const v = Number(st.veil);
        if (!(v >= 0 && v <= 1)) throw new Error(where + ' veil must be between 0 and 1.');
        out.veil = v;
      }
      Object.assign(out, launchAction(st.action, where, true));
      if (out.veil < 0 && !out.action) throw new Error(where + ' needs a veil or an action.');
      return out;
    });
    if (!steps.length) throw new Error('Launch rule ' + i + ' meter needs at least one step.');
    steps.sort((a, b) => a.at - b.at);
    return { per, resetAfterMs: m.resetAfter == null ? 60000 : duration(m.resetAfter, 'Launch rule ' + i + ' meter.resetAfter'), steps };
  }

  async function launchRules(rules) {
    const L = plugin('Launch');
    const list = (Array.isArray(rules) ? rules : []).map(normalizeLaunchRule);
    if (!L || !L.setRules) {
      warn('launchRules');
      if (isNative) throw new Error('This build has no launch rules. Update Shelf, then try again.');
      return null;
    }
    await requireDoor('launch');
    const r = await L.setRules({ rules: list });
    shelfAudit().write({
      kind: 'phone', action: 'launch-rules', target: 'launch', dir: 'local', out: list.length,
    });
    return r || { ok: true, ruleCount: list.length };
  }

  /**
   * Let a rule stand down for a while (the "I have a reason" path). The rule must
   * have been set with allowGrants: true. minutes or until (Date | ms).
   */
  async function launchAllow({ rule, minutes, until } = {}) {
    const L = plugin('Launch');
    if (!rule) throw new Error('launchAllow needs the rule id.');
    const ms = until != null ? (until instanceof Date ? until.getTime() : Number(until))
      : Date.now() + Number(minutes || 0) * 6e4;
    if (!ms || ms <= Date.now()) throw new Error('launchAllow needs minutes > 0 or a future `until`.');
    if (!L || !L.grant) {
      warn('launchAllow');
      if (isNative) throw new Error('This build has no launch grants. Update Shelf, then try again.');
      return null;
    }
    await requireDoor('launch');
    const r = await L.grant({ id: String(rule), until: ms });
    shelfAudit().write({ kind: 'phone', action: 'launch-allow', target: 'launch', dir: 'local' });
    return r;
  }

  async function launchRulesClear() {
    const L = plugin('Launch');
    if (!L || !L.clearRules) {
      warn('launchRulesClear');
      return { ok: true, ruleCount: 0 };
    }
    const r = await L.clearRules();
    shelfAudit().write({ kind: 'phone', action: 'launch-rules-clear', target: 'launch', dir: 'local' });
    return r || { ok: true, ruleCount: 0 };
  }

  /** Freeze launch policy until `until` (Date | ms). Extend only, never shorten. */
  async function launchLock({ until, blockSettings = false } = {}) {
    const L = plugin('Launch');
    const ms = until instanceof Date ? until.getTime() : Number(until);
    if (!ms || ms <= Date.now()) throw new Error('launchLock needs an `until` time in the future.');
    if (!L || !L.lock) {
      warn('launchLock');
      if (isNative) throw new Error('This build has no launch lock. Update Shelf, then try again.');
      return null;
    }
    await requireDoor('launch');
    const r = await L.lock({ until: ms, blockSettings: !!blockSettings });
    shelfAudit().write({
      kind: 'phone', action: 'launch-lock', target: 'launch', dir: 'local',
      note: blockSettings ? 'settings' : 'policy',
    });
    return r;
  }

  /** Launchable apps → [{ packageName, label }], for a picker. */
  async function apps() {
    const L = plugin('Launch');
    if (!L || !L.apps) {
      warn('apps');
      return [];
    }
    const r = await L.apps();
    const list = (r && r.apps) || [];
    shelfAudit().write({ kind: 'phone', action: 'apps', target: 'launcher', dir: 'local', in: list.length });
    return list;
  }

  /* ---------- display / settings (grayscale + open screens) ----------
     Opening a settings screen needs no special grant.
     System grayscale write needs WRITE_SECURE_SETTINGS (adb pm grant). */

  /**
   * Open a system settings screen.
   * which: accessibility | display | daltonizer | writeSettings | app | wireless | sound | date
   */
  async function settingsOpen(which = 'accessibility') {
    const D = plugin('Display');
    if (!D || !D.openSettings) {
      warn('settingsOpen');
      if (isNative) {
        throw new Error('This build has no Display plugin. Update Shelf, then try again.');
      }
      return null;
    }
    const r = await D.openSettings({ which: which || 'accessibility' });
    shelfAudit().write({
      kind: 'phone', action: 'settings-open', target: 'settings', dir: 'local',
      note: String(which || 'accessibility'),
    });
    return r || { ok: true, which };
  }

  /**
   * System grayscale (color correction → monochrome). On/off only.
   *
   *   await Phone.grayscale()           // → { on, canWrite }
   *   await Phone.grayscale(true)       // needs WRITE_SECURE_SETTINGS
   *   await Phone.grayscale(false)
   *
   * For a *slider* (0–1), use Phone.grayscaleLevel — overlay wash, no adb.
   * Without the adb grant, set throws — use Phone.settingsOpen('daltonizer')
   * and toggle Color correction by hand.
   */
  async function grayscale(on) {
    const D = plugin('Display');
    if (!D) {
      warn('grayscale');
      if (isNative) {
        throw new Error('This build has no Display plugin. Update Shelf, then try again.');
      }
      return null;
    }
    if (on === undefined || on === null) {
      if (!D.grayscaleGet) return null;
      return D.grayscaleGet();
    }
    // Hard door: must have WRITE_SECURE_SETTINGS (adb). requireDoor opens the
    // hint screen; set still fails closed without the grant.
    await requireDoor('secureSettings');
    if (!D.grayscaleSet) {
      throw new Error('Grayscale set is unavailable in this build.');
    }
    const r = await D.grayscaleSet({ on: !!on });
    shelfAudit().write({
      kind: 'phone', action: 'grayscale', target: 'display', dir: 'local',
      note: on ? 'on' : 'off',
    });
    return r || { on: !!on, ok: true };
  }

  /**
   * Variable screen wash (0–1) for HTML tools. Needs overlay permission.
   * Taps pass through. This is a gray veil over other apps — Android does not
   * allow third-party apps to apply true system desaturation at a partial level.
   * For full OS monochrome, use Phone.grayscale(true) (+ adb grant).
   *
   *   await Phone.allow('overlay')
   *   await Phone.grayscaleLevel(0.5)   // half wash
   *   await Phone.grayscaleLevel()      // → { level, shown }
   *   await Phone.grayscaleLevel(0)     // off
   */
  async function grayscaleLevel(level) {
    const O = plugin('Overlay');
    if (!O || !O.setWash) {
      warn('grayscaleLevel');
      if (isNative) {
        throw new Error('This build cannot set screen wash. Update Shelf, then try again.');
      }
      return null;
    }
    if (level === undefined || level === null) {
      if (!O.getWash) return { level: 0, shown: false };
      return O.getWash();
    }
    const n = Number(level);
    if (Number.isNaN(n)) throw new Error('grayscaleLevel needs a number 0–1.');
    const clamped = Math.max(0, Math.min(1, n));
    if (clamped > 0) {
      await requireDoor('overlay');
    }
    const r = await O.setWash({ level: clamped });
    shelfAudit().write({
      kind: 'phone', action: 'grayscale-level', target: 'overlay', dir: 'local',
      note: String(Math.round(clamped * 100) / 100),
    });
    return r || { level: clamped, shown: clamped > 0 };
  }

  /* ---------- notifications ---------- */

  /** Right now. Phone.notify('Saved', 'Backup written to Downloads') */
  async function notify(title, body = '') {
    // __ShelfAudit survives ToolAPI.lockParent (window.Audit is sealed for tools).
    shelfAudit().write({
      kind: 'phone', action: 'notify', target: 'notifications', dir: 'local',
    });
    await requireDoor('notifications');
    const LN = plugin('LocalNotifications');
    if (LN) {
      return LN.schedule({ notifications: [{ id: id(), title, body }] });
    }
    if ('Notification' in window && Notification.permission === 'granted') {
      new Notification(title, { body });
      return;
    }
    warn('notify');
  }

  /**
   * Later. Returns an id you can cancel with.
   *
   *   await Phone.remind('Take meds', '20:00');
   *   await Phone.remind('Clinic', '2026-07-18T08:30');
   *   await Phone.remind('Log hours', '20:00', { repeat: 'day' });
   *   await Phone.remind('CORE meeting', '2026-07-18T17:00', { repeat: 'week' });
   */
  async function remind(title, time, { body = '', repeat = null } = {}) {
    const at = when(time);
    shelfAudit().write({
      kind: 'phone', action: 'remind', target: 'notifications', dir: 'local',
      note: at.toLocaleString() + (repeat ? ` · every ${repeat}` : ''),
    });
    await requireDoor('notifications');
    const LN = plugin('LocalNotifications');
    if (!LN) { warn('remind'); return null; }

    const nid = id();
    const schedule = { at };
    if (repeat) schedule.every = repeat; // 'day' | 'week' | 'month' | 'hour' | 'minute' | 'year'

    await LN.schedule({ notifications: [{ id: nid, title, body, schedule }] });
    return nid;
  }

  async function cancelReminder(nid) {
    const LN = plugin('LocalNotifications');
    if (!LN) return warn('cancelReminder');
    return LN.cancel({ notifications: [{ id: nid }] });
  }

  /** Everything currently queued up, across every app. */
  async function reminders() {
    const LN = plugin('LocalNotifications');
    if (!LN) { warn('reminders'); return []; }
    return (await LN.getPending()).notifications || [];
  }

  /**
   * Real Clock-app alarm — rings through silent mode.
   * Hands the time to the phone's Clock app via AlarmClock.ACTION_SET_ALARM.
   *
   *   await Phone.alarm('Clinic', '20:00');
   *   await Phone.alarm('Wake up', '2026-07-18T06:30');
   */
  async function alarm(label, time) {
    const at = when(time);
    shelfAudit().write({
      kind: 'phone', action: 'alarm', target: 'clock', dir: 'local',
      note: at.toLocaleString(),
    });
    const Clock = plugin('Clock');
    if (Clock) {
      return Clock.setAlarm({
        label: label || '',
        hour: at.getHours(),
        minute: at.getMinutes(),
        skipUi: true,
      });
    }
    if (isNative) {
      throw new Error('This build has no Clock plugin. Update Shelf, then try again.');
    }
    warn('alarm');
    return remind(label, time);
  }

  /* ---------- calendar ----------
     Reads and writes every calendar synced to the phone —
     personal Google, school, all of it — through one permission. */

  /**
   *   await Phone.addEvent({
   *     title: 'SEVA Clinic',
   *     start: '2026-07-18T09:00',
   *     end:   '2026-07-18T13:00',       // optional, defaults to +1h
   *     location: 'Downers Grove',       // optional
   *     notes: 'Bring badge',            // optional
   *   });
   */
  async function addEvent({ title, start, end, location = '', notes = '', alertMinutesBefore = null }) {
    shelfAudit().write({ kind: 'phone', action: 'add-event', target: 'calendar', dir: 'out' });
    const Cal = plugin('CapacitorCalendar');
    if (!Cal) { warn('addEvent'); return null; }

    await requireDoor('calendar');

    const s = when(start);
    const e = end ? when(end) : new Date(s.getTime() + 60 * 60 * 1000);

    // Plugin fields: description + alerts (minutes; negative = before start).
    return Cal.createEvent({
      title,
      startDate: s.getTime(),
      endDate: e.getTime(),
      location,
      description: notes || undefined,
      ...(alertMinutesBefore != null ? { alerts: [-Math.abs(alertMinutesBefore)] } : {}),
    });
  }

  /**
   * Everything on the calendar between two dates.
   *
   *   await Phone.listEvents(new Date(), '2026-08-01')
   *   await Phone.listEvents(start, end, { includeHidden: true })
   *
   * Reads CalendarContract.Instances through @shelf/calendar, so repeating
   * events (birthdays, weekly classes) come back as one entry per occurrence.
   * Calendars hidden in the phone's calendar app are skipped unless you pass
   * includeHidden.
   */
  async function listEvents(from, to, { includeHidden = false, limit = 500 } = {}) {
    const Shelf = plugin('ShelfCalendar');
    const Cal = plugin('CapacitorCalendar');
    if (!Shelf && !Cal) { warn('listEvents'); return []; }

    await requireDoor('calendar');

    const start = when(from).getTime();
    const end = when(to).getTime();
    if (end < start) {
      throw new Error('Phone.listEvents: the end of the range is before the start.');
    }

    let events;
    let hidden = 0;
    if (Shelf && Shelf.listEvents) {
      const res = await Shelf.listEvents({ from: start, to: end, includeHidden, limit });
      events = (res && res.events) || [];
      hidden = (res && res.hidden) || 0;
    } else {
      // Older build without @shelf/calendar. The Events table has no row for a
      // repeating occurrence, so this misses birthdays and weekly classes.
      const res = await Cal.listEventsInRange({ from: start, to: end });
      events = res.result || res.events || [];
    }

    // How many events an app read, and over what window. Never the events.
    shelfAudit().write({
      kind: 'phone', action: 'read-calendar', target: 'calendar', dir: 'in',
      note: `${events.length} events · ${when(from).toLocaleDateString()} to ${when(to).toLocaleDateString()}` +
        (hidden ? ` · ${hidden} in hidden calendars` : ''),
    });
    return events;
  }

  /** Calendars on this phone — id, name, account, whether they are visible. */
  async function listCalendars() {
    const Shelf = plugin('ShelfCalendar');
    if (!Shelf || !Shelf.listCalendars) { warn('listCalendars'); return []; }

    await requireDoor('calendar');

    const res = await Shelf.listCalendars();
    return (res && res.calendars) || [];
  }

  /* ---------- odds and ends ---------- */

  async function share(text, url = '') {
    shelfAudit().write({ kind: 'phone', action: 'share', target: 'other apps', dir: 'out', out: shelfAudit().bytes(text) });
    const S = plugin('Share');
    if (S) return S.share({ text, url });
    if (navigator.share) return navigator.share({ text, url });
    warn('share');
  }

  /** Write a file and open the share sheet with it attached (backup, export, …). */
  async function shareFile(name, text, mime = 'application/octet-stream') {
    shelfAudit().write({
      kind: 'phone', action: 'share-file', target: name, dir: 'out',
      out: shelfAudit().bytes(text),
    });
    const F = plugin('Filesystem');
    const S = plugin('Share');
    if (!F || !S) {
      warn('shareFile');
      throw new Error('Share is only available in the installed Android app.');
    }
    await F.writeFile({ path: name, data: text, directory: 'CACHE', encoding: 'utf8' });
    const { uri } = await F.getUri({ path: name, directory: 'CACHE' });
    return S.share({ title: name, dialogTitle: 'Save or send', files: [uri] });
  }

  async function tap() {
    const H = plugin('Haptics');
    if (H) return H.impact({ style: 'Light' });
    if (navigator.vibrate) navigator.vibrate(10);
  }

  /** Open a file, a phone number, a map — anything the phone knows how to handle. */
  async function open(url) {
    shelfAudit().write({ kind: 'phone', action: 'open', target: shelfAudit().host(url), dir: 'out' });
    const L = plugin('AppLauncher');
    if (L) return L.openUrl({ url });
    window.open(url, '_blank');
  }


  /* ---------- where you are ---------- */

  /** Phone.where() -> { lat, lng, accuracy }  ·  no Google, no key, no login. */
  async function where({ precise = true } = {}) {
    const G = plugin('Geolocation');
    shelfAudit().write({ kind: 'phone', action: 'location', target: 'gps', dir: 'in' });
    await requireDoor('location');

    if (G) {
      const p = await G.getCurrentPosition({ enableHighAccuracy: precise, timeout: 15000 });
      return { lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy };
    }
    if (navigator.geolocation) {
      return new Promise((res, rej) => navigator.geolocation.getCurrentPosition(
        p => res({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy }),
        e => rej(new Error(e.message)),
        { enableHighAccuracy: precise, timeout: 15000 }
      ));
    }
    warn('where');
    return null;
  }

  /** Metres between two points. Useful for "am I actually at the site?" */
  function metresBetween(a, b) {
    const R = 6371000, rad = d => d * Math.PI / 180;
    const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
    const h = Math.sin(dLat / 2) ** 2 +
              Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
    return Math.round(2 * R * Math.asin(Math.sqrt(h)));
  }

  /* ---------- maps, without the Maps API ----------
     Hands the address to whatever map app is on the phone. Free,
     no key, no billing, works offline-ish. Use this before you
     reach for the paid Google endpoints. */

  /** Phone.directions('DuPage PADS, Wheaton IL') */
  function directions(to) {
    const q = encodeURIComponent(to);
    return open(`https://www.google.com/maps/dir/?api=1&destination=${q}`);
  }

  /** Phone.showOnMap(41.79, -88.01, 'Anchor partner') */
  function showOnMap(lat, lng, label = '') {
    return open(`geo:${lat},${lng}?q=${lat},${lng}(${encodeURIComponent(label)})`);
  }

  /**
   * Live device orientation for compass / level UI.
   * Returns an unsubscribe function.
   *
   *   const off = Phone.watchOrientation(o => {
   *     // o.heading 0–360° (null if unknown)
   *     // o.beta / o.gamma — tilt; ~0 when flat
   *     // o.absolute — true when heading is earth-referenced
   *   });
   *
   * Uses deviceorientationabsolute when available, else deviceorientation.
   * Phone.watchHeading(fn) is the same stream (fn receives the reading object).
   */
  function watchOrientation(fn) {
    if (typeof fn !== 'function') return () => {};

    let stopped = false;
    let detach = () => {};

    function readingFrom(ev) {
      let heading = null;
      if (typeof ev.webkitCompassHeading === 'number' && !isNaN(ev.webkitCompassHeading)) {
        heading = ((ev.webkitCompassHeading % 360) + 360) % 360;
      } else if (typeof ev.alpha === 'number' && !isNaN(ev.alpha)) {
        // Absolute alpha: 0 = north; convert to compass heading.
        if (ev.absolute || ev.type === 'deviceorientationabsolute') {
          heading = (360 - ev.alpha) % 360;
          if (heading < 0) heading += 360;
        } else {
          heading = ((ev.alpha % 360) + 360) % 360;
        }
      }
      return {
        heading,
        alpha: typeof ev.alpha === 'number' ? ev.alpha : null,
        beta: typeof ev.beta === 'number' ? ev.beta : null,
        gamma: typeof ev.gamma === 'number' ? ev.gamma : null,
        absolute: !!(ev.absolute || ev.type === 'deviceorientationabsolute'),
      };
    }

    function onOrient(ev) {
      if (stopped) return;
      try { fn(readingFrom(ev)); } catch (_) {}
    }

    (async () => {
      try {
        if (
          typeof DeviceOrientationEvent !== 'undefined' &&
          typeof DeviceOrientationEvent.requestPermission === 'function'
        ) {
          const st = await DeviceOrientationEvent.requestPermission();
          if (st !== 'granted') throw new Error('Motion permission denied.');
        }
      } catch (err) {
        if (!stopped) {
          try {
            fn({
              heading: null, alpha: null, beta: null, gamma: null,
              absolute: false,
              error: (err && err.message) || String(err),
            });
          } catch (_) {}
        }
        return;
      }
      if (stopped) return;

      shelfAudit().write({
        kind: 'phone', action: 'watch-orientation', target: 'sensors', dir: 'in',
      });

      const hasAbsolute =
        typeof window !== 'undefined' && 'ondeviceorientationabsolute' in window;
      if (hasAbsolute) {
        window.addEventListener('deviceorientationabsolute', onOrient);
      }
      window.addEventListener('deviceorientation', onOrient);
      detach = () => {
        if (hasAbsolute) {
          window.removeEventListener('deviceorientationabsolute', onOrient);
        }
        window.removeEventListener('deviceorientation', onOrient);
      };
    })();

    return () => {
      stopped = true;
      detach();
    };
  }

  /** Alias — same readings as watchOrientation (heading + tilt together). */
  function watchHeading(fn) {
    return watchOrientation(fn);
  }

  /* ---------- camera, codes, contacts, files ---------- */

  /**
   * Phone.photo() -> a data: url you can put straight in an <img src>.
   * Pass { asRef: true } to write the image to app storage and return { imageRef }
   * for OCR (Phone.ocr.recognize).
   */
  async function photo({ fromLibrary = false, asRef = false, quality = 80 } = {}) {
    const C = plugin('Camera');
    if (!C) { warn('photo'); return null; }
    await requireDoor('camera');

    if (asRef) {
      const r = await C.getPhoto({
        quality,
        resultType: 'uri',
        source: fromLibrary ? 'PHOTOS' : 'CAMERA',
      });
      const path = r.path || r.webPath || null;
      shelfAudit().write({ kind: 'phone', action: fromLibrary ? 'pick-photo' : 'take-photo',
                    target: 'camera', dir: 'in', note: 'imageRef' });
      if (!path) return null;
      // Prefer a stable copy under app Data so OCR can open it later.
      const imageRef = await stashImageRef(path, r.format || 'jpeg');
      return { imageRef, path: imageRef, format: r.format || 'jpeg' };
    }

    const r = await C.getPhoto({
      quality,
      resultType: 'dataUrl',
      source: fromLibrary ? 'PHOTOS' : 'CAMERA',
    });
    shelfAudit().write({ kind: 'phone', action: fromLibrary ? 'pick-photo' : 'take-photo',
                  target: 'camera', dir: 'in', in: shelfAudit().bytes(r.dataUrl) });
    return r.dataUrl;
  }

  /** Capture for OCR / outbox — always returns { imageRef }. */
  async function capture(opts = {}) {
    const r = await photo({ ...opts, asRef: true });
    if (!r || !r.imageRef) {
      if (!isNative) { warn('capture'); return null; }
      throw new Error('Camera capture failed or was cancelled.');
    }
    return { imageRef: r.imageRef };
  }

  async function stashImageRef(srcPath, format) {
    const F = plugin('Filesystem');
    const name = 'ocr_' + Date.now() + '.' + (format === 'png' ? 'png' : 'jpg');
    if (!F) return srcPath;
    try {
      // If already a file path under our control, return it.
      if (srcPath && !srcPath.startsWith('http') && !srcPath.startsWith('data:')) {
        // Copy into DATA so the file survives gallery URI expiry.
        const read = await F.readFile({ path: srcPath });
        const data = read.data;
        await F.writeFile({
          path: 'shelf-images/' + name,
          data,
          directory: 'DATA',
          recursive: true,
        });
        const uri = await F.getUri({ path: 'shelf-images/' + name, directory: 'DATA' });
        return (uri && uri.uri) || ('shelf-images/' + name);
      }
    } catch (_) {
      // Fall through — return original path for OCR plugin to open.
    }
    return srcPath;
  }

  /** On-device OCR. Never hits the network. */
  async function ocrRecognize(imageRef) {
    const O = plugin('Ocr');
    if (!O || !O.recognize) {
      warn('ocr');
      return { text: '', blocks: [] };
    }
    const ref = typeof imageRef === 'string' ? imageRef
      : (imageRef && (imageRef.imageRef || imageRef.path)) || '';
    if (!ref) throw new Error('Phone.ocr.recognize needs an imageRef.');
    const r = await O.recognize({ imageRef: ref, path: ref });
    shelfAudit().write({
      kind: 'phone', action: 'ocr', target: 'camera', dir: 'in',
      note: (r.text || '').length + ' chars',
    });
    return {
      text: (r && r.text) || '',
      blocks: (r && r.blocks) || [],
    };
  }

  const ocr = { recognize: ocrRecognize };

  /** Phone.scan() -> the text inside a QR or barcode, or null if cancelled. */
  async function scan() {
    const B = plugin('BarcodeScanner');
    if (!B) { warn('scan'); return null; }
    await requireDoor('scan');

    const { barcodes } = await B.scan();
    const value = barcodes && barcodes[0] && barcodes[0].rawValue || null;
    shelfAudit().write({ kind: 'phone', action: 'scan', target: 'camera', dir: 'in',
                  note: value ? 'code read' : 'cancelled' });
    return value;
  }

  /** Every contact on the phone — Google, school, all of them. Includes birthday when set. */
  async function contacts() {
    const C = plugin('Contacts');
    if (!C) { warn('contacts'); return []; }
    await requireDoor('contacts');

    const r = await C.getContacts({
      projection: { name: true, phones: true, emails: true, birthday: true },
    });
    const raw = r.contacts || [];
    const list = raw.map(normalizeContact);
    shelfAudit().write({ kind: 'phone', action: 'read-contacts', target: 'contacts', dir: 'in',
                  note: `${list.length} contacts` });
    return list;
  }

  function normalizeContact(c) {
    if (!c) return { id: '', name: '', birthday: null, phones: [], emails: [] };
    const nameObj = c.name || {};
    const name = nameObj.display || [nameObj.given, nameObj.family].filter(Boolean).join(' ')
      || c.displayName || '';
    const phones = (c.phones || []).map(p => (typeof p === 'string' ? p : (p && p.number) || '')).filter(Boolean);
    const emails = (c.emails || []).map(e => (typeof e === 'string' ? e : (e && e.address) || '')).filter(Boolean);
    let birthday = null;
    if (c.birthday && (c.birthday.month != null || c.birthday.day != null)) {
      birthday = {
        year: c.birthday.year != null ? c.birthday.year : null,
        month: c.birthday.month != null ? c.birthday.month : null,
        day: c.birthday.day != null ? c.birthday.day : null,
      };
    }
    return {
      id: c.contactId || c.id || '',
      name,
      birthday,
      phones,
      emails,
    };
  }

  /**
   * SMS on the phone. No Google login — Android READ_SMS.
   *
   *   await Phone.messages({ limit: 30 })
   *   await Phone.messages({ sinceId: '12345', limit: 100 })  // delta only
   *   // [{ id, address, body, date, type: 'inbox'|'sent'|'other' }, ...]
   */
  async function messages({ limit = 50, sinceId = null } = {}) {
    const M = plugin('Messages');
    if (!M) { warn('messages'); return []; }
    await requireDoor('messages');
    const opts = { limit };
    if (sinceId != null && sinceId !== '') opts.sinceId = String(sinceId);
    const r = await M.getMessages(opts);
    const list = r.messages || [];
    shelfAudit().write({
      kind: 'phone', action: 'read-messages', target: 'messages', dir: 'in',
      note: `${list.length} messages` + (opts.sinceId ? ' · delta' : ''),
    });
    return list;
  }

  /** True if RECEIVE_SMS / ContentObserver marked new mail (does not clear). */
  async function messagesDirty() {
    const M = plugin('Messages');
    if (!M || !M.checkDirty) return { dirty: false, at: 0 };
    try { return await M.checkDirty(); }
    catch (_) { return { dirty: false, at: 0 }; }
  }

  /** Return and clear the SMS dirty flag. */
  async function consumeMessagesDirty() {
    const M = plugin('Messages');
    if (!M || !M.consumeDirty) return { dirty: false, at: 0 };
    try { return await M.consumeDirty(); }
    catch (_) { return { dirty: false, at: 0 }; }
  }

  const smsListeners = [];

  /** Subscribe to SMS-arrived events (broadcast / ContentObserver). Returns unsubscribe. */
  function onSms(fn) {
    if (typeof fn !== 'function') return () => {};
    smsListeners.push(fn);
    return () => {
      const i = smsListeners.indexOf(fn);
      if (i >= 0) smsListeners.splice(i, 1);
    };
  }

  function wireSmsWake() {
    const M = plugin('Messages');
    if (!M || !M.addListener) return;
    try {
      M.addListener('smsReceived', (ev) => {
        for (const fn of smsListeners.slice()) {
          try { fn(ev); } catch (_) {}
        }
        // Mark jobs that collect messages for catch-up on next runDue.
        if (window.Jobs && Jobs.markPending) {
          Jobs.markPending({ step: 'messages.collect' }).catch(() => {});
        }
        if (window.Outbox && Outbox.flushOnSms) {
          Outbox.flushOnSms().catch(() => {});
        }
      });
    } catch (_) {}
  }

  /** Write a file somewhere the person can actually find it. */
  async function saveFile(name, text) {
    name = cleanRelPath(name, 'Phone.saveFile name');
    const F = plugin('Filesystem');
    shelfAudit().write({ kind: 'phone', action: 'save-file', target: name, dir: 'out',
                  out: shelfAudit().bytes(text) });
    if (!F) {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([text]));
      a.download = name;
      a.click();
      return name;
    }
    await F.writeFile({ path: name, data: text, directory: 'DOCUMENTS', encoding: 'utf8' });
    return name;
  }

  /**
   * App-scoped filesystem (Directory.Data by default).
   *   await Phone.fs.write('notes/a.txt', 'hello')
   *   await Phone.fs.read('notes/a.txt')
   */
  // Relative, no climbing, no odd characters. Capacitor does not normalise
  // paths, so '../' would otherwise leave the directory it names.
  function cleanRelPath(path, label) {
    const p = typeof path === 'string' ? path : '';
    if (!p || p.length > 512 || /[\u0000-\u001f\\]/.test(p) || p.charAt(0) === '/') {
      throw new Error(label + ' needs a relative path like notes/a.txt (no leading /, no backslashes).');
    }
    for (const seg of p.split('/')) {
      if (seg === '' || seg === '.' || seg === '..') {
        throw new Error(label + ' path cannot contain empty, "." or ".." parts.');
      }
    }
    return p;
  }

  // App-scoped directories only. EXTERNAL_STORAGE / ROOT would be the whole card.
  const FS_DIRECTORIES = ['DATA', 'CACHE', 'DOCUMENTS', 'EXTERNAL'];
  function fsDirectory(d, label) {
    const v = d == null ? 'DATA' : String(d);
    if (FS_DIRECTORIES.indexOf(v) < 0) {
      throw new Error(label + ' directory must be one of: ' + FS_DIRECTORIES.join(', ') + '.');
    }
    return v;
  }

  const fs = {
    async read(path, { directory = 'DATA', encoding = 'utf8' } = {}) {
      path = cleanRelPath(path, 'Phone.fs.read');
      directory = fsDirectory(directory, 'Phone.fs.read');
      const F = plugin('Filesystem');
      if (!F) { warn('fs.read'); return null; }
      shelfAudit().write({ kind: 'phone', action: 'fs-read', target: path, dir: 'in' });
      const r = await F.readFile({ path, directory, encoding });
      return r && r.data;
    },
    async write(path, data, { directory = 'DATA', encoding = 'utf8' } = {}) {
      path = cleanRelPath(path, 'Phone.fs.write');
      directory = fsDirectory(directory, 'Phone.fs.write');
      const F = plugin('Filesystem');
      if (!F) { warn('fs.write'); return null; }
      shelfAudit().write({
        kind: 'phone', action: 'fs-write', target: path, dir: 'out',
        out: shelfAudit().bytes(data),
      });
      await F.writeFile({ path, data: String(data ?? ''), directory, encoding, recursive: true });
      return path;
    },
    async uri(path, { directory = 'DATA' } = {}) {
      path = cleanRelPath(path, 'Phone.fs.uri');
      directory = fsDirectory(directory, 'Phone.fs.uri');
      const F = plugin('Filesystem');
      if (!F || !F.getUri) return null;
      const r = await F.getUri({ path, directory });
      return r && r.uri;
    },
  };

  /**
   * Narrow Keystore-backed store for non-service secrets (e.g. hub sync key).
   * Service API keys stay on Keys / Net — tools never see those.
   * Prefixes account:/oauth_ / known service ids are rejected.
   */
  const SECURE_BLOCK = /^(account:|oauth_|oauth_client:|oauth_secret:)/;
  function assertSecureKey(key) {
    const k = String(key || '').trim();
    if (!k) throw new Error('Phone.secure needs a key name.');
    if (SECURE_BLOCK.test(k)) {
      throw new Error('That key is reserved for Accounts / OAuth. Use a different name.');
    }
    if ((window.SERVICES || {})[k]) {
      throw new Error('That name is a Net service. Use Keys under Connect for API keys.');
    }
    return 'secure:' + k;
  }
  const secure = {
    async get(key) {
      const vault = keyVault;
      if (!vault) { warn('secure'); return null; }
      const id = assertSecureKey(key);
      return vault.get(id);
    },
    async set(key, value) {
      const vault = keyVault;
      if (!vault) { warn('secure'); return false; }
      const id = assertSecureKey(key);
      const v = String(value ?? '');
      if (!v) throw new Error('Phone.secure.set value is empty.');
      await vault.set(id, v);
      shelfAudit().write({ kind: 'phone', action: 'secure-set', target: key, dir: 'local' });
      return true;
    },
    async delete(key) {
      const vault = keyVault;
      if (!vault) { warn('secure'); return; }
      const id = assertSecureKey(key);
      await vault.clear(id);
      shelfAudit().write({ kind: 'phone', action: 'secure-delete', target: key, dir: 'local' });
    },
  };

  const appUrlListeners = [];

  /** Deep-link / custom-scheme callbacks (shelf://…). Returns unsubscribe. */
  function onAppUrl(fn) {
    if (typeof fn !== 'function') return () => {};
    appUrlListeners.push(fn);
    return () => {
      const i = appUrlListeners.indexOf(fn);
      if (i >= 0) appUrlListeners.splice(i, 1);
    };
  }

  function wireAppUrl() {
    const App = plugin('App');
    if (!App || !App.addListener) return;
    try {
      App.addListener('appUrlOpen', (ev) => {
        const url = ev && ev.url;
        if (!url) return;
        // Leave OAuth redirect (com.rohan.shelf:/) to AppAuth — do not fan out.
        if (/^com\.rohan\.shelf:\/?($|\?)/i.test(url) || /^com\.rohan\.shelf:\/(?!\/)/i.test(url)) {
          return;
        }
        shelfAudit().write({ kind: 'phone', action: 'app-url', target: 'deep-link', dir: 'in',
                      note: String(url).slice(0, 80) });
        for (const fn of appUrlListeners.slice()) {
          try { fn({ url }); } catch (_) {}
        }
      });
    } catch (_) {}
    // Cold start
    if (App.getLaunchUrl) {
      App.getLaunchUrl().then(r => {
        if (!r || !r.url) return;
        if (/^com\.rohan\.shelf:/i.test(r.url) && !/^shelf:/i.test(r.url)) return;
        if (!/^shelf:/i.test(r.url) && !/rohan\.shelf/i.test(r.url)) {
          // only forward shelf:// or explicit shelf deep links
          if (!/^shelf:/i.test(r.url)) return;
        }
        for (const fn of appUrlListeners.slice()) {
          try { fn({ url: r.url }); } catch (_) {}
        }
      }).catch(() => {});
    }
  }

  const camera = { capture };

  const dial = number => open(`tel:${number}`);
  const text = (number, body = '') => open(`sms:${number}?body=${encodeURIComponent(body)}`);

  /* ---------- clipboard, network, device, screen, speech ---------- */

  /** Phone.copy('text') — put text on the clipboard. */
  async function copy(value) {
    const C = plugin('Clipboard');
    shelfAudit().write({ kind: 'phone', action: 'clipboard-write', target: 'clipboard', dir: 'local',
                  out: shelfAudit().bytes(value) });
    if (C) return C.write({ string: String(value ?? '') });
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(String(value ?? ''));
    }
    warn('copy');
  }

  /** Phone.paste() — read text from the clipboard. */
  async function paste() {
    const C = plugin('Clipboard');
    shelfAudit().write({ kind: 'phone', action: 'clipboard-read', target: 'clipboard', dir: 'in' });
    if (C) {
      const r = await C.read();
      return (r && (r.value || r.string)) || '';
    }
    if (navigator.clipboard && navigator.clipboard.readText) {
      return navigator.clipboard.readText();
    }
    warn('paste');
    return '';
  }

  /** Phone.online() -> { connected, connectionType } */
  async function online() {
    const N = plugin('Network');
    if (N) return N.getStatus();
    return { connected: typeof navigator !== 'undefined' ? navigator.onLine : true, connectionType: 'unknown' };
  }

  /** Phone.device() -> model, platform, os, battery, … */
  async function device() {
    const D = plugin('Device');
    if (!D) {
      warn('device');
      return { platform: 'web' };
    }
    const info = await D.getInfo();
    let battery = null;
    try {
      if (D.getBatteryInfo) battery = await D.getBatteryInfo();
    } catch (_) {}
    return { ...info, battery };
  }

  /** Keep the screen on while a tool is working. Pair with Phone.allowSleep(). */
  async function keepAwake() {
    const K = plugin('KeepAwake');
    shelfAudit().write({ kind: 'phone', action: 'keep-awake', target: 'screen', dir: 'local' });
    if (!K) { warn('keepAwake'); return false; }
    await K.keepAwake();
    return true;
  }

  async function allowSleep() {
    const K = plugin('KeepAwake');
    if (!K) { warn('allowSleep'); return false; }
    await K.allowSleep();
    return true;
  }

  /** Open the Clock app's alarm list. Cannot read the list — Android forbids that. */
  async function openAlarms() {
    const Clock = plugin('Clock');
    shelfAudit().write({ kind: 'phone', action: 'open-alarms', target: 'clock', dir: 'local' });
    if (Clock && Clock.openAlarms) return Clock.openAlarms();
    if (isNative) throw new Error('This build has no Clock plugin. Update Shelf.');
    warn('openAlarms');
    return null;
  }

  /**
   * Pick a file with the system file picker. Returns
   * { name, type, size, text } for text-ish files, or { name, type, size, dataUrl }.
   */
  async function pickFile({ accept = '*/*', as = 'auto' } = {}) {
    shelfAudit().write({ kind: 'phone', action: 'pick-file', target: 'files', dir: 'in' });
    return new Promise((resolve, reject) => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = accept;
      input.style.display = 'none';
      document.body.appendChild(input);
      const done = () => { try { document.body.removeChild(input); } catch (_) {} };
      input.onchange = async () => {
        const file = input.files && input.files[0];
        done();
        if (!file) return resolve(null);
        try {
          const wantText = as === 'text' || (as === 'auto' && /^(text\/|application\/(json|csv|xml))/i.test(file.type));
          if (wantText) {
            const t = await file.text();
            resolve({ name: file.name, type: file.type, size: file.size, text: t });
          } else {
            const buf = await file.arrayBuffer();
            const bytes = new Uint8Array(buf);
            let bin = '';
            const chunk = 0x8000;
            for (let i = 0; i < bytes.length; i += chunk) {
              bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
            }
            const b64 = btoa(bin);
            const mime = file.type || 'application/octet-stream';
            resolve({ name: file.name, type: mime, size: file.size, dataUrl: `data:${mime};base64,${b64}` });
          }
        } catch (e) { reject(e); }
      };
      input.oncancel = () => { done(); resolve(null); };
      input.click();
    });
  }

  /** Speak text out loud. */
  async function speak(text, { lang = 'en-US', rate = 1.0, pitch = 1.0 } = {}) {
    const T = plugin('TextToSpeech');
    shelfAudit().write({ kind: 'phone', action: 'speak', target: 'tts', dir: 'out', out: shelfAudit().bytes(text) });
    if (T) {
      return T.speak({ text: String(text ?? ''), lang, rate, pitch });
    }
    if (typeof speechSynthesis !== 'undefined') {
      const u = new SpeechSynthesisUtterance(String(text ?? ''));
      u.lang = lang; u.rate = rate; u.pitch = pitch;
      speechSynthesis.speak(u);
      return;
    }
    warn('speak');
  }

  /** Listen for speech. Returns the transcript string, or '' if cancelled / unavailable. */
  async function listen({ popup = true, language = 'en-US' } = {}) {
    const S = plugin('SpeechRecognition');
    shelfAudit().write({ kind: 'phone', action: 'listen', target: 'mic', dir: 'in' });
    if (!S) {
      warn('listen');
      return '';
    }
    await requireDoor('mic');
    try {
      if (S.available) {
        const a = await S.available();
        if (a && a.available === false) return '';
      }
    } catch (_) {}
    try {
      const r = await S.start({ language, popup, partialResults: false, maxResults: 1 });
      const matches = (r && (r.matches || r.results)) || [];
      return matches[0] || '';
    } catch (e) {
      if (e && /cancel|abort/i.test(e.message || '')) return '';
      throw e;
    }
  }

  /* ---------- shell self-update ----------
     Downloads the latest Shelf.apk from GitHub Releases and hands it to
     the system installer. No browser. Android still shows one confirm sheet. */

  const UPDATE_REPO = 'rohan123089/shelf';

  function httpPlugin() {
    return nativeHttp(cap() && cap().Plugins && cap().Plugins.CapacitorHttp) || null;
  }

  function installPlugin() {
    return plugin('AppInstall') || plugin('AppInstallPlugin');
  }

  async function githubHeaders() {
    const headers = {
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'Shelf',
    };
    try {
      if (window.Accounts && await Accounts.has('github')) {
        headers.Authorization = 'Bearer ' + await Accounts.accessToken('github');
        return headers;
      }
    } catch (_) {}
    if (keyVault) {
      const key = await keyVault.get('github');
      if (key) headers.Authorization = 'Bearer ' + key;
    }
    return headers;
  }

  async function httpGet(url, headers, { binary = false } = {}) {
    const H = httpPlugin();
    if (H) {
      const res = await H.request({
        url,
        method: 'GET',
        headers,
        responseType: binary ? 'blob' : 'json',
      });
      if (res.status >= 400) {
        const err = new Error(
          res.status === 404
            ? 'Release not found. If the repo is private, sign in with GitHub under Connect (or bake SHELF_UPDATE_TOKEN).'
            : `GitHub returned ${res.status}.`
        );
        err.status = res.status;
        throw err;
      }
      return res.data;
    }
    const f = privateFetch;
    const res = await f(url, { headers });
    if (!res.ok) {
      const err = new Error(
        res.status === 404
          ? 'Release not found. If the repo is private, sign in with GitHub under Connect.'
          : `GitHub returned ${res.status}.`
      );
      err.status = res.status;
      throw err;
    }
    return binary ? res.arrayBuffer() : res.json();
  }

  /**
   * Pull the newest APK from GitHub Releases and open the installer.
   * Returns { upToDate, version, installed } or throws a readable Error.
   */
  async function updateShell({ onStatus } = {}) {
    const say = t => { if (onStatus) onStatus(t); };

    if (!isNative) {
      throw new Error('Updates install on the phone, not in a browser.');
    }

    const App = plugin('App');
    const FS = plugin('Filesystem');
    const Install = installPlugin();
    if (!FS || !Install) {
      throw new Error('This build cannot install updates. Install a newer Shelf from Releases once.');
    }

    say('Checking for updates…');
    const headers = await githubHeaders();
    if (!headers.Authorization) {
      say('Not signed in to GitHub — private Releases need Connect → GitHub, or SHELF_UPDATE_TOKEN in the build.');
    }
    let release = await httpGet(
      `https://api.github.com/repos/${UPDATE_REPO}/releases/latest`,
      headers
    );
    if (typeof release === 'string') {
      try { release = JSON.parse(release); } catch (_) {
        throw new Error('GitHub returned a non-JSON release list.');
      }
    }
    if (!release || typeof release !== 'object') {
      throw new Error('Could not read the latest release from GitHub.');
    }

    const tag = (release.tag_name || '').replace(/^v/, '');
    const asset = (release.assets || []).find(a =>
      /\.apk$/i.test(a.name) || a.name === 'Shelf.apk'
    );
    if (!asset) throw new Error('Latest release has no APK.');

    let current = '';
    try {
      if (App && App.getInfo) {
        const info = await App.getInfo();
        current = info.version || '';
      }
    } catch (_) {}

    if (current && tag && current === tag) {
      return { upToDate: true, version: tag };
    }

    // Install-unknown-apps permission (Android 8+)
    try {
      const perm = await Install.canInstallUnknownApps();
      if (perm && perm.granted === false) {
        say('Allow installs from Shelf in Settings, then tap Get update again.');
        await Install.openInstallUnknownAppsSettings();
        throw new Error('Turn on “Allow from this source”, then tap Get update again.');
      }
    } catch (e) {
      if (e.message && e.message.includes('Allow from this source')) throw e;
      // Older plugin shape — continue; install will fail loudly if blocked.
    }

    const mb = asset.size ? Math.max(1, Math.round(asset.size / 1048576)) : null;
    say(mb
      ? `Downloading ${tag || asset.name} (~${mb} MB)…`
      : `Downloading ${tag || asset.name}…`);
    shelfAudit().write({
      kind: 'phone', action: 'update-download', target: 'github', dir: 'in',
      note: (tag || asset.name) + (mb ? ' · ' + mb + 'MB' : ''),
    });

    // Stream to disk — do NOT pull the APK into JS as base64 (hangs on ~30MB+).
    if (!FS.downloadFile) {
      throw new Error(
        'This build cannot stream large updates. Download Shelf.apk from GitHub Releases once, then Get update will work.'
      );
    }

    const path = 'Shelf-update.apk';
    const auth = headers.Authorization || null;
    const attempts = [];
    if (auth && asset.url) {
      attempts.push({
        url: asset.url,
        headers: {
          Authorization: auth,
          Accept: 'application/octet-stream',
          'User-Agent': 'Shelf',
          'X-GitHub-Api-Version': '2022-11-28',
        },
      });
    }
    if (asset.browser_download_url) {
      attempts.push({
        url: asset.browser_download_url,
        headers: auth
          ? { Authorization: auth, Accept: 'application/octet-stream', 'User-Agent': 'Shelf' }
          : { 'User-Agent': 'Shelf', Accept: '*/*' },
      });
    }
    if (!attempts.length && asset.url) {
      attempts.push({
        url: asset.url,
        headers: { Accept: 'application/octet-stream', 'User-Agent': 'Shelf' },
      });
    }
    if (!attempts.length) throw new Error('Latest release has no downloadable APK URL.');

    let lastPct = -1;
    let progressHandle = null;
    let filePath = null;
    let lastErr = null;
    const heartbeat = setInterval(() => {
      if (lastPct < 0) say(mb ? `Downloading (~${mb} MB)… still working` : 'Downloading… still working');
      else say(`Downloading ${tag || 'update'}… ${lastPct}%`);
    }, 10000);

    try {
      if (FS.addListener) {
        progressHandle = await FS.addListener('progress', ev => {
          const total = ev.contentLength || asset.size || 0;
          if (!total) return;
          const pct = Math.min(99, Math.floor((100 * (ev.bytes || 0)) / total));
          if (pct === lastPct || pct < lastPct + 2) return;
          lastPct = pct;
          say(`Downloading ${tag || 'update'}… ${pct}%`);
        });
      }

      for (let i = 0; i < attempts.length; i++) {
        const attempt = attempts[i];
        try {
          say(mb
            ? `Downloading ${tag || asset.name} (~${mb} MB)${i ? ' (try ' + (i + 1) + ')' : ''}…`
            : `Downloading ${tag || asset.name}${i ? ' (try ' + (i + 1) + ')' : ''}…`);
          try { await FS.deleteFile({ path, directory: 'CACHE' }); } catch (_) {}
          const result = await FS.downloadFile({
            url: attempt.url,
            path,
            directory: 'CACHE',
            headers: attempt.headers,
            progress: true,
            readTimeout: 300000,
            connectTimeout: 60000,
          });

          let st = null;
          try { st = await FS.stat({ path, directory: 'CACHE' }); } catch (_) {}
          const size = st && st.size != null ? Number(st.size) : 0;
          if (size && size < 1000000) {
            throw new Error('Download was only ' + size + ' bytes — not a real APK (token or network?).');
          }
          if (asset.size && size && size < asset.size * 0.85) {
            throw new Error('Download incomplete (' + size + ' of ' + asset.size + ' bytes).');
          }

          filePath = (result && result.path)
            || ((await FS.getUri({ path, directory: 'CACHE' })).uri || '').replace(/^file:\/\//, '');
          if (!filePath) throw new Error('Download finished but the APK path is missing.');
          lastErr = null;
          break;
        } catch (e) {
          lastErr = e;
          filePath = null;
        }
      }
    } finally {
      clearInterval(heartbeat);
      try { if (progressHandle && progressHandle.remove) await progressHandle.remove(); } catch (_) {}
    }

    if (!filePath) {
      const msg = (lastErr && (lastErr.message || String(lastErr))) || 'unknown error';
      throw new Error(
        'Could not download the APK. ' + msg +
        (auth ? '' : ' Sign in with GitHub under Connect, or set SHELF_UPDATE_TOKEN for the next build.')
      );
    }

    say('Opening installer…');
    shelfAudit().write({
      kind: 'phone', action: 'update-install', target: 'package', dir: 'local',
      note: tag || path,
    });

    try {
      await Install.installApk({ filePath: filePath });
    } catch (e) {
      const msg = (e && e.message) || String(e);
      if (/not installed|INSTALL_FAILED|signature|UPDATE_INCOMPATIBLE|incompatible/i.test(msg)) {
        throw new Error(
          'Install blocked — this APK is signed with a different key than the Shelf already on the phone. ' +
          'Back up on the home screen, uninstall Shelf, then install again from GitHub Releases (or Get update once the new copy is on the phone).'
        );
      }
      throw e;
    }
    return { upToDate: false, version: tag, installed: true };
  }

  /**
   * Ask Android to put a shortcut on the phone's home screen (launcher).
   * The system shows its own confirm prompt. Tapping the shortcut later
   * opens Shelf at `path` (www-relative, no leading /).
   *
   *   await Phone.pinHome({
   *     id: 'tool-abc',
   *     label: 'counter',
   *     path: 'apps/run.html?id=abc',
   *   });
   */
  async function pinHome({ id, label, path }) {
    if (!id || !label || !path) {
      throw new Error('pinHome needs id, label, and path.');
    }
    if (String(path).startsWith('/')) {
      throw new Error('path must be relative (no leading /).');
    }
    shelfAudit().write({
      kind: 'phone', action: 'pin-home', target: 'launcher', dir: 'local',
      note: label,
    });
    const H = plugin('Homescreen');
    if (H && H.pin) {
      const support = H.isSupported ? await H.isSupported() : { supported: true };
      if (support && support.supported === false) {
        throw new Error('This launcher does not support pinning shortcuts.');
      }
      return H.pin({ id: String(id), label: String(label), path: String(path) });
    }
    if (isNative) {
      throw new Error('This build cannot pin shortcuts. Update Shelf, then try again.');
    }
    warn('pinHome');
    throw new Error('Add to home screen only works in the installed Android app.');
  }

  /* ---------- home-screen widget + launcher search ----------
     A widget cannot run HTML or JS, so a tool declares one
     (application/shelf-widget) and pushes a few short strings; the native
     widget paints them and tapping it reopens the tool. Search publishes tool
     names as Android shortcuts so the launcher's search can open them. */

  function launcherToolName() {
    const a = window.__app;
    return (typeof a === 'string' && a.indexOf('file:') === 0) ? a.slice(5) : null;
  }

  const clipText = (v, n) => (v == null ? '' : String(v).slice(0, n));

  function homescreenPlugin(method) {
    const H = plugin('Homescreen');
    if (H && typeof H[method] === 'function') return H;
    if (isNative) {
      throw new Error('This build cannot do that yet. Update Shelf, then try again.');
    }
    return null;
  }

  /**
   * Update this tool's home-screen widget. Only the tool that declared the
   * widget can write it; the shell may pass { tool: 'name.html' }.
   *
   *   await Phone.widgetSet({ value: '12', label: 'hours logged', hint: '3 this week' });
   */
  async function widgetSet({ value = '', label = '', hint = '', tool } = {}) {
    const own = launcherToolName();
    if (own && tool && tool !== own) {
      throw new Error('A tool can only update its own widget.');
    }
    const name = own || tool;
    if (!name) {
      throw new Error('widgetSet runs inside a loaded tool.');
    }
    const v = clipText(value, 24), l = clipText(label, 60), h = clipText(hint, 120);
    const H = homescreenPlugin('widgetSet');
    if (!H) { warn('widgetSet'); return null; }
    shelfAudit().write({
      kind: 'phone', action: 'widget-set', target: 'launcher', dir: 'local',
      bytes: v.length + l.length + h.length,
    });
    return H.widgetSet({ tool: name, value: v, label: l, hint: h });
  }

  /**
   * Ask Android to place this tool's widget on the home screen. You confirm
   * in the system prompt. Resolves { ok, supported }; supported:false means
   * the launcher cannot pin — use long-press home → Widgets → Shelf.
   */
  async function widgetPin({ tool } = {}) {
    const own = launcherToolName();
    if (own && tool && tool !== own) {
      throw new Error('A tool can only pin its own widget.');
    }
    const name = own || tool;
    if (!name) throw new Error('widgetPin needs a tool.');
    const H = homescreenPlugin('widgetPin');
    if (!H) { warn('widgetPin'); return null; }
    shelfAudit().write({
      kind: 'phone', action: 'widget-pin', target: 'launcher', dir: 'local', note: name,
    });
    return H.widgetPin({ tool: name });
  }

  /* Shell-only. Reached through window.__ShelfLauncher so a tool's sealed
     Phone never carries them. */

  async function launcherWidgetSync(tools) {
    const H = homescreenPlugin('widgetSync');
    if (!H) return null;
    return H.widgetSync({ tools: tools || [] });
  }

  async function launcherSearchSync(tools) {
    const H = homescreenPlugin('searchSync');
    if (!H) return null;
    const r = await H.searchSync({ tools: tools || [] });
    // Counts only — names of your tools stay out of the log.
    shelfAudit().write({
      kind: 'phone', action: 'search-publish', target: 'launcher', dir: 'local',
      note: (r && r.published != null ? r.published : 0) + ' of ' + (tools || []).length,
    });
    return r;
  }

  async function launcherSearchClear() {
    const H = homescreenPlugin('searchClear');
    if (!H) return null;
    shelfAudit().write({
      kind: 'phone', action: 'search-clear', target: 'launcher', dir: 'local',
    });
    return H.searchClear();
  }

  /** db.report() mirror: Store calls this; native matches widgets by declared ns. */
  async function launcherReport(ns, summary) {
    const H = plugin('Homescreen');
    if (!H || typeof H.widgetReport !== 'function') return null;
    const s = summary || {};
    const r = await H.widgetReport({
      ns: String(ns),
      value: clipText(s.value, 24), label: clipText(s.label, 60), hint: clipText(s.hint, 120),
    });
    if (r && r.matched) {
      shelfAudit().write({
        kind: 'phone', action: 'widget-set', target: 'launcher', dir: 'local',
        note: 'report', bytes: clipText(s.value, 24).length + clipText(s.label, 60).length + clipText(s.hint, 120).length,
      });
    }
    return r;
  }

  window.__ShelfLauncher = {
    widgetSync: launcherWidgetSync,
    searchSync: launcherSearchSync,
    searchClear: launcherSearchClear,
    report: launcherReport,
  };
  if (window.Store && typeof Store.__setReportHook === 'function') {
    Store.__setReportHook(launcherReport);
  }

  /** Navigate to a www-root-relative path from any shell page. */
  function goShelfPath(path) {
    if (!path || path.startsWith('/') || /^https?:/i.test(path)) return;
    const inApps = /\/apps\//.test(location.pathname || '');
    const next = inApps ? '../' + path : path;
    const cur = location.pathname + location.search;
    const dest = new URL(next, location.href);
    if (cur === dest.pathname + dest.search) return;
    location.href = next;
  }

  function wireHomeShortcut() {
    const H = plugin('Homescreen');
    if (!H) return;
    (async () => {
      try {
        if (H.consume) {
          const pending = await H.consume();
          if (pending && pending.path) goShelfPath(pending.path);
        }
      } catch (_) {}
    })();
    if (H.addListener) {
      try {
        const p = H.addListener('open', ev => {
          if (ev && ev.path) goShelfPath(ev.path);
        });
        if (p && typeof p.then === 'function') p.catch(() => {});
      } catch (_) {}
    }
  }

  /* ---------- System bars ----------
     The status bar (clock, battery) and navigation bar take the colour of whatever
     Shelf is showing: shell pages paint theirs from the page background, a running tool
     reports its own. Icons flip dark/light to stay readable. Cosmetic: never throws. */
  function parseCssColor(c) {
    const m = String(c || '').match(/^rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)(?:[,\s/]+([\d.]+%?))?\s*\)$/i);
    if (m) {
      let a = m[4] === undefined ? 1 : parseFloat(m[4]);
      if (/%$/.test(m[4] || '')) a /= 100;
      return a < 0.5 ? null : [+m[1], +m[2], +m[3]];
    }
    const h = String(c || '').trim().match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
    if (!h) return null;
    const x = h[1].length === 3 ? h[1].replace(/./g, d => d + d) : h[1];
    return [0, 2, 4].map(i => parseInt(x.slice(i, i + 2), 16));
  }
  let lastBars = '';
  const toHex = rgb => '#' + rgb.map(v => Math.max(0, Math.min(255, v)).toString(16).padStart(2, '0')).join('');
  const isLight = rgb => (0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]) / 255 > 0.5;
  function paintBars(top, bottom) {
    const t = parseCssColor(top);
    if (!t) return false;
    const b = parseCssColor(bottom) || t;
    const key = toHex(t) + toHex(b);
    if (key === lastBars) return true;
    lastBars = key;
    try {
      if (typeof document === 'undefined') throw 0;
      let m = document.querySelector('meta[name="theme-color"]');
      if (!m && document.head) { m = document.createElement('meta'); m.name = 'theme-color'; document.head.appendChild(m); }
      if (m) m.content = toHex(t);
    } catch (_) {}
    try {
      const D = plugin('Display');
      if (D && D.setBars) {
        Promise.resolve(D.setBars({
          color: toHex(t), darkIcons: isLight(t), navColor: toHex(b), darkNavIcons: isLight(b),
        })).catch(() => {});
      }
    } catch (_) {}
    return true;
  }
  function pageBackground() {
    if (typeof document === 'undefined' || typeof getComputedStyle !== 'function') return null;
    for (const el of [document.body, document.documentElement]) {
      if (!el) continue;
      const rgb = parseCssColor(getComputedStyle(el).backgroundColor);
      if (rgb) return 'rgb(' + rgb.join(',') + ')';
    }
    return null;
  }
  // Shell pages follow their own background. The tool runners set their own colour from the
  // tool, so they opt out of this default by loading it first and overriding after.
  const autoBars = () => { const c = pageBackground(); if (c) paintBars(c); };
  if (typeof document !== 'undefined' && document.addEventListener) {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', autoBars);
    else autoBars();
  }
  try { Object.defineProperty(window, '__shelfBars', { value: paintBars }); } catch (_) {}

  /* ---------- Android hardware back ----------
     Without this, the system button does nothing useful (or exits).
     A page may claim the button with window.__shelfBack — the runners
     do: they hand it to the tool inside the frame (see frameBack in
     tool-rpc.js) and always report it handled, so back never leaves a
     tool; only Shelf's own control does.
     Otherwise: history back when there is history; leave an app page
     for the home screen; on home, leave the app. */
  function onHome() {
    const p = (location.pathname || '').replace(/\/+$/, '');
    return /(^|\/)index\.html$/.test(p) || /\/www$/.test(p) || /\/public$/.test(p);
  }

  function wireBackButton() {
    const App = plugin('App');
    if (!App || !App.addListener) return;
    try {
      App.addListener('backButton', ({ canGoBack }) => {
        if (typeof window.__shelfBack === 'function') {
          try {
            if (window.__shelfBack() !== false) return;
          } catch (_) {}
        }
        if (canGoBack) {
          window.history.back();
          return;
        }
        if (!onHome()) {
          location.href = location.pathname.includes('/apps/') ? '../index.html' : 'index.html';
          return;
        }
        if (App.exitApp) App.exitApp();
      });
    } catch (_) {}
  }

  // Expose Phone before wiring listeners — if a listener throws, tools
  // and the home screen still need Phone.notify / updateShell / ask.
  window.Phone = {
    isNative,
    PERM_ORDER,
    ask, allow, requireDoor, status, openAppSettings,
    notify, remind, cancelReminder, reminders, alarm, openAlarms,
    addEvent, listEvents, listCalendars,
    where, metresBetween, directions, showOnMap, watchOrientation, watchHeading,
    photo, capture, camera, scan, ocr, contacts,
    messages, messagesDirty, consumeMessagesDirty, onSms,
    usage, usageActive,
    notifyMute, notifyUnmute,
    overlayShow, overlayHide,
    overlayPanel, overlayPanelPost, overlayPanelClose, onOverlayMessage,
    launchArm, launchDisarm, launchStatus, launchIntercept,
    launchRules, launchRulesClear, launchAllow, launchLock, apps,
    control, settings,
    settingsOpen, grayscale, grayscaleLevel, grayscaleMode,
    saveFile, pickFile, fs, secure, onAppUrl,
    share, shareFile, tap, open, dial, text,
    copy, paste, online, device, keepAwake, allowSleep, speak, listen,
    pinHome, widgetSet, widgetPin, updateShell, goShelfPath,
  };

  try { wireHomeShortcut(); } catch (_) {}
  try { wireBackButton(); } catch (_) {}
  try { wireSmsWake(); } catch (_) {}
  try { wireAppUrl(); } catch (_) {}
})();
