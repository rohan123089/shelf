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

  const cap = () => window.Capacitor;
  const plugin = name => (cap() && cap().Plugins && cap().Plugins[name]) || null;
  const isNative = !!(cap() && cap().isNativePlatform && cap().isNativePlatform());

  const warn = (what) => console.warn(`[Phone] ${what} isn't available here — running in a browser, or the plugin isn't installed yet.`);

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
  // Called once on first launch by index.html. Safe to call again.
  async function ask() {
    const results = {};
    const LN = plugin('LocalNotifications');
    if (LN) {
      try { results.notifications = (await LN.requestPermissions()).display; } catch (_) { results.notifications = 'error'; }
    } else if ('Notification' in window) {
      results.notifications = await Notification.requestPermission();
    }

    const Cal = plugin('CapacitorCalendar');
    if (Cal) {
      try {
        await Cal.requestFullCalendarAccess();
        results.calendar = 'granted';
      } catch (_) { results.calendar = 'denied'; }
    }

    // Asked lazily, the first time an app actually uses them — Android
    // shows a nicer prompt when it arrives with a reason attached.
    return results;
  }

  /** Ask for one permission at the moment it's needed. */
  async function allow(what) {
    const P = {
      location: 'Geolocation',
      camera: 'Camera',
      contacts: 'Contacts',
      scan: 'BarcodeScanner',
    }[what];
    const M = plugin(P);
    if (!M || !M.requestPermissions) return 'unavailable';
    try { return await M.requestPermissions(); } catch (_) { return 'denied'; }
  }

  /* ---------- notifications ---------- */

  /** Right now. Phone.notify('Saved', 'Backup written to Downloads') */
  async function notify(title, body = '') {
    Audit.write({ kind: 'phone', action: 'notify', target: 'notifications', dir: 'local' });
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
    Audit.write({
      kind: 'phone', action: 'remind', target: 'notifications', dir: 'local',
      note: at.toLocaleString() + (repeat ? ` · every ${repeat}` : ''),
    });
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
   * A real alarm in the Clock app — the kind that rings through silent mode.
   * Needs the small Kotlin add-on described in AGENTS.md. Until that's in,
   * this quietly becomes a reminder instead, so nothing breaks.
   */
  async function alarm(label, time) {
    const Clock = plugin('Clock');
    if (Clock) {
      const at = when(time);
      return Clock.setAlarm({ label, hour: at.getHours(), minute: at.getMinutes() });
    }
    console.info('[Phone] No Clock add-on installed — setting a reminder instead of a ringing alarm.');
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
    Audit.write({ kind: 'phone', action: 'add-event', target: 'calendar', dir: 'out' });
    const Cal = plugin('CapacitorCalendar');
    if (!Cal) { warn('addEvent'); return null; }

    const s = when(start);
    const e = end ? when(end) : new Date(s.getTime() + 60 * 60 * 1000);

    return Cal.createEvent({
      title,
      startDate: s.getTime(),
      endDate: e.getTime(),
      location,
      notes,
      ...(alertMinutesBefore != null ? { alertOffsetInMinutes: [alertMinutesBefore] } : {}),
    });
  }

  /** Everything on the calendar between two dates. Phone.listEvents(new Date(), '2026-08-01') */
  async function listEvents(from, to) {
    const Cal = plugin('CapacitorCalendar');
    if (!Cal) { warn('listEvents'); return []; }
    const res = await Cal.listEventsInRange({ from: when(from).getTime(), to: when(to).getTime() });
    const events = res.result || res.events || [];
    // How many events an app read, and over what window. Never the events.
    Audit.write({
      kind: 'phone', action: 'read-calendar', target: 'calendar', dir: 'in',
      note: `${events.length} events · ${when(from).toLocaleDateString()} to ${when(to).toLocaleDateString()}`,
    });
    return events;
  }

  /* ---------- odds and ends ---------- */

  async function share(text, url = '') {
    Audit.write({ kind: 'phone', action: 'share', target: 'other apps', dir: 'out', out: Audit.bytes(text) });
    const S = plugin('Share');
    if (S) return S.share({ text, url });
    if (navigator.share) return navigator.share({ text, url });
    warn('share');
  }

  async function tap() {
    const H = plugin('Haptics');
    if (H) return H.impact({ style: 'Light' });
    if (navigator.vibrate) navigator.vibrate(10);
  }

  /** Open a file, a phone number, a map — anything the phone knows how to handle. */
  async function open(url) {
    Audit.write({ kind: 'phone', action: 'open', target: Audit.host(url), dir: 'out' });
    const L = plugin('AppLauncher');
    if (L) return L.openUrl({ url });
    window.open(url, '_blank');
  }


  /* ---------- where you are ---------- */

  /** Phone.where() -> { lat, lng, accuracy }  ·  no Google, no key, no login. */
  async function where({ precise = true } = {}) {
    const G = plugin('Geolocation');
    Audit.write({ kind: 'phone', action: 'location', target: 'gps', dir: 'in' });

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

  /* ---------- camera, codes, contacts, files ---------- */

  /** Phone.photo() -> a data: url you can put straight in an <img src>. */
  async function photo({ fromLibrary = false } = {}) {
    const C = plugin('Camera');
    if (!C) { warn('photo'); return null; }
    await allow('camera');

    const r = await C.getPhoto({
      quality: 80,
      resultType: 'dataUrl',
      source: fromLibrary ? 'PHOTOS' : 'CAMERA',
    });
    Audit.write({ kind: 'phone', action: fromLibrary ? 'pick-photo' : 'take-photo',
                  target: 'camera', dir: 'in', in: Audit.bytes(r.dataUrl) });
    return r.dataUrl;
  }

  /** Phone.scan() -> the text inside a QR or barcode, or null if cancelled. */
  async function scan() {
    const B = plugin('BarcodeScanner');
    if (!B) { warn('scan'); return null; }
    await allow('scan');

    const { barcodes } = await B.scan();
    const value = barcodes && barcodes[0] && barcodes[0].rawValue || null;
    Audit.write({ kind: 'phone', action: 'scan', target: 'camera', dir: 'in',
                  note: value ? 'code read' : 'cancelled' });
    return value;
  }

  /** Every contact on the phone — Google, school, all of them. */
  async function contacts() {
    const C = plugin('Contacts');
    if (!C) { warn('contacts'); return []; }
    await allow('contacts');

    const r = await C.getContacts({ projection: { name: true, phones: true, emails: true } });
    const list = r.contacts || [];
    Audit.write({ kind: 'phone', action: 'read-contacts', target: 'contacts', dir: 'in',
                  note: `${list.length} contacts` });
    return list;
  }

  /** Write a file somewhere the person can actually find it. */
  async function saveFile(name, text) {
    const F = plugin('Filesystem');
    Audit.write({ kind: 'phone', action: 'save-file', target: name, dir: 'out',
                  out: Audit.bytes(text) });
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

  const dial = number => open(`tel:${number}`);
  const text = (number, body = '') => open(`sms:${number}?body=${encodeURIComponent(body)}`);

  /* ---------- Android hardware back ----------
     Without this, the system button does nothing useful (or exits).
     History back when there is history; otherwise leave an app page
     for the home screen; on home, leave the app. */
  function onHome() {
    const p = (location.pathname || '').replace(/\/+$/, '');
    return /(^|\/)index\.html$/.test(p) || /\/www$/.test(p) || /\/public$/.test(p);
  }

  function wireBackButton() {
    const App = plugin('App');
    if (!App || !App.addListener) return;
    App.addListener('backButton', ({ canGoBack }) => {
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
  }
  wireBackButton();

  window.Phone = {
    isNative,
    ask, allow,
    notify, remind, cancelReminder, reminders, alarm,
    addEvent, listEvents,
    where, metresBetween, directions, showOnMap,
    photo, scan, contacts, saveFile,
    share, tap, open, dial, text,
  };
})();
