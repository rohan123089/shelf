/* ============================================================
   manual.js — what a tool can reach. Exposes window.MANUAL.

   Single source of truth. The plain-words tab, the AI brief, and
   the cheat sheet all render from this array. If it isn't here,
   it doesn't exist — add the entry in the same commit as the code.
   ============================================================ */
(function () {
  'use strict';

  window.MANUAL = [

    /* ---------- Data ---------- */
    {
      id: 'ns',
      group: 'Data',
      title: 'Your own pocket of storage',
      plain: 'Each tool picks a short name. Its notes stay under that name and never mix with another tool\'s.',
      call: "const db = Store.ns('mytool')",
      returns: 'a handle with get, set, update, and the rest',
      needs: 'a lowercase name with no colon',
    },
    {
      id: 'get',
      group: 'Data',
      title: 'Read a value',
      plain: 'Look up something you saved earlier. If it isn\'t there, you get the fallback you passed in.',
      call: "await db.get('hours', 0)",
      returns: 'the saved value, or the fallback',
      needs: '',
      try: async () => {
        const db = Store.ns('_manual');
        return await db.get('demo', '(nothing saved yet)');
      },
    },
    {
      id: 'set',
      group: 'Data',
      title: 'Save a value',
      plain: 'Write something onto the phone. It stays there until you change or delete it. Nothing leaves the device.',
      call: "await db.set('hours', 12)",
      returns: 'the value you saved',
      needs: '',
      try: async () => {
        const db = Store.ns('_manual');
        await db.set('demo', 'saved at ' + new Date().toLocaleTimeString());
        return 'Saved.';
      },
    },
    {
      id: 'update',
      group: 'Data',
      title: 'Change a value in one step',
      plain: 'Read what\'s there, change it, write it back — without doing the three steps yourself.',
      call: 'await db.update(\'hours\', 0, n => n + 1)',
      returns: 'the new value',
      needs: '',
      try: async () => {
        const db = Store.ns('_manual');
        const n = await db.update('taps', 0, x => x + 1);
        return 'Counter is now ' + n;
      },
    },
    {
      id: 'report',
      group: 'Data',
      title: 'Show a line on the home screen',
      plain: 'Tell Shelf one number and a short label. The home screen can show it later without opening your tool again.',
      call: "await db.report({ value: 12, label: 'hours logged', hint: '3 this week' })",
      returns: 'nothing — it just publishes the line',
      needs: '',
      try: async () => {
        const db = Store.ns('_manual');
        const n = await db.get('taps', 0);
        await db.report({ value: n, label: 'manual tries' });
        return 'Home screen updated.';
      },
    },
    {
      id: 'send',
      group: 'Data',
      title: 'Shout to other open tools',
      plain: 'Send a short message that any other open tool listening with Store.on can hear.',
      call: "db.send({ kind: 'hours-logged', amount: 2 })",
      returns: 'nothing',
      needs: 'another tool listening with Store.on, if you want a reply',
    },

    /* ---------- Phone ---------- */
    {
      id: 'notify',
      group: 'Phone',
      title: 'Notify me now',
      plain: 'Puts a notification on your phone right away, even if this screen is in the background.',
      call: "await Phone.notify('Saved', 'Backup written.')",
      returns: 'nothing useful — just fires',
      needs: 'notification permission (asked on first launch)',
      try: async () => {
        await Phone.notify('It worked', 'This came from Shelf.');
        return 'Notification sent.';
      },
    },
    {
      id: 'remind',
      group: 'Phone',
      title: 'Remind me later',
      plain: 'Makes your phone buzz at a time you choose, even if the tool is closed. A notification — not a Clock alarm.',
      call: "await Phone.remind('Log your hours', '20:00', { repeat: 'day' })",
      returns: 'an id you can cancel with Phone.cancelReminder',
      needs: 'notification permission (asked on first launch)',
      try: async () => {
        const id = await Phone.remind('Test', new Date(Date.now() + 60000));
        return id
          ? 'Reminder set for about a minute from now. (id ' + id + ')'
          : 'Reminders need the installed app — this is a browser.';
      },
    },
    {
      id: 'alarm',
      group: 'Phone',
      title: 'Set a Clock alarm',
      plain: 'Puts an alarm in your phone\'s Clock app — the kind that can ring through silent mode. Shelf cannot read alarms already on the phone; Android does not allow that.',
      call: "await Phone.alarm('Wake up', '06:30')",
      returns: '{ ok, hour, minute, label }',
      needs: 'the Clock app on the phone',
      try: async () => {
        if (!Phone.isNative) return 'Alarms need the installed app — this is a browser.';
        const inOne = new Date(Date.now() + 2 * 60000);
        await Phone.alarm('Shelf test', inOne);
        return 'Asked the Clock app for an alarm in about two minutes.';
      },
    },
    {
      id: 'addEvent',
      group: 'Phone',
      title: 'Put something on the calendar',
      plain: 'Adds an event to every calendar synced to this phone — personal, school, all of them. No separate login.',
      call: "await Phone.addEvent({ title: 'Clinic', start: '2026-07-18T09:00', location: 'Downers Grove' })",
      returns: 'an event id, or null in a browser',
      needs: 'calendar permission (asked on first launch)',
    },
    {
      id: 'listEvents',
      group: 'Phone',
      title: 'Read the calendar',
      plain: 'Lists events between two dates from every calendar on the phone.',
      call: "await Phone.listEvents(new Date(), '2026-08-01')",
      returns: 'an array of events',
      needs: 'calendar permission',
    },
    {
      id: 'where',
      group: 'Phone',
      title: 'Where am I',
      plain: 'Reads your current location from the phone. No Google login, no map key.',
      call: 'await Phone.where()',
      returns: '{ lat, lng, accuracy }',
      needs: 'location permission, asked when you use it',
      try: async () => {
        const me = await Phone.where();
        if (!me) return 'Location needs the app, or location is off.';
        return me.lat.toFixed(4) + ', ' + me.lng.toFixed(4) +
          ' (±' + Math.round(me.accuracy) + ' m)';
      },
    },
    {
      id: 'scan',
      group: 'Phone',
      title: 'Scan a code',
      plain: 'Opens the camera and reads a QR code or barcode. You get the text inside.',
      call: 'await Phone.scan()',
      returns: 'the text, or null if you cancel',
      needs: 'camera permission, asked when you use it',
    },
    {
      id: 'photo',
      group: 'Phone',
      title: 'Take or pick a photo',
      plain: 'Takes a picture or picks one from your library. You get an image you can show on screen.',
      call: 'await Phone.photo()',
      returns: 'a data URL for an <img>',
      needs: 'camera or photos permission, asked when you use it',
    },
    {
      id: 'contacts',
      group: 'Phone',
      title: 'Read contacts',
      plain: 'Reads every contact synced to the phone — names, phones, emails.',
      call: 'await Phone.contacts()',
      returns: 'an array of contacts',
      needs: 'contacts permission, asked when you use it',
    },
    {
      id: 'share',
      group: 'Phone',
      title: 'Share with another app',
      plain: 'Opens the phone\'s share sheet so you can send text (and an optional link) somewhere else.',
      call: "await Phone.share('Text to send', 'https://optional-url')",
      returns: 'whatever the share sheet returns',
      needs: '',
    },
    {
      id: 'directions',
      group: 'Phone',
      title: 'Open directions',
      plain: 'Hands an address to your map app. Free. No API key.',
      call: "Phone.directions('DuPage PADS, Wheaton IL')",
      returns: 'opens the map app',
      needs: 'a maps app on the phone',
    },
    {
      id: 'saveFile',
      group: 'Phone',
      title: 'Save a file',
      plain: 'Writes a file somewhere you can find it — Documents on the phone, or a download in a browser.',
      call: "await Phone.saveFile('hours.csv', csv)",
      returns: 'the file name',
      needs: '',
    },
    {
      id: 'dial',
      group: 'Phone',
      title: 'Start a phone call',
      plain: 'Opens the dialer with a number filled in. You still tap to call.',
      call: "Phone.dial('6305151234')",
      returns: 'opens the dialer',
      needs: '',
    },
    {
      id: 'tap',
      group: 'Phone',
      title: 'A short buzz',
      plain: 'A light haptic tap so a button feels pressed.',
      call: 'Phone.tap()',
      returns: 'nothing',
      needs: '',
      try: async () => {
        Phone.tap();
        return 'Buzzed.';
      },
    },
    {
      id: 'updateShell',
      group: 'Phone',
      title: 'Update Shelf',
      plain: 'Downloads the newest Shelf install file from GitHub and opens the phone installer. Used by Get update on the home screen — not something tools call.',
      call: 'await Phone.updateShell()',
      returns: '{ upToDate, version }',
      needs: 'the installed app; for a private repo, a GitHub read token (baked in or in Keys)',
    },

    /* ---------- APIs ---------- */
    {
      id: 'net',
      group: 'APIs',
      title: 'Call an API',
      plain: 'Ask for a service by name. Shelf attaches the key for you. Your tool never sees the key.',
      call: "await Net.call('pubmed', '/esearch.fcgi', { params: { db: 'pubmed', term: 'ayahuasca', retmode: 'json' } })",
      returns: 'the parsed response',
      needs: 'the service listed under Connections (or shipped in services.js); a key in Keys if the service needs one',
      try: async () => {
        const r = await Net.call('pubmed', '/esearch.fcgi', {
          params: { db: 'pubmed', term: 'ayahuasca', retmode: 'json' },
        });
        return 'PubMed has ' + r.esearchresult.count + ' papers on ayahuasca.';
      },
    },

    /* ---------- Keys ---------- */
    {
      id: 'has',
      group: 'Keys',
      title: 'Check if a key is there',
      plain: 'Ask whether a service already has a key. You can check — you cannot read the key itself.',
      call: "await Keys.has('openai')",
      returns: 'true or false',
      needs: '',
      try: async () => {
        const ok = await Keys.has('openai');
        return ok ? 'OpenAI has a key.' : 'No OpenAI key yet. Add one in Keys.';
      },
    },

    /* ---------- Limits ---------- */
    {
      id: 'blocked',
      group: 'Limits',
      title: 'Raw calls out are blocked',
      plain: 'A tool cannot phone home on its own. A plain fetch to a website that isn\'t on the Connections list is refused, and the attempt is written down.',
      call: "fetch('https://example.com')  // refused — use Net.call instead",
      returns: 'throws; never reaches the network',
      needs: '',
    },
    {
      id: 'logged',
      group: 'Limits',
      title: 'Every door is logged',
      plain: 'Every API call, calendar read, notification, key use, and blocked attempt shows up on Activity — when, which tool, where it went, which way the data moved, how much. Never what was inside.',
      call: '/* automatic — Net, Phone, Keys, and Guard write the log */',
      returns: 'a line on the Activity screen',
      needs: '',
    },
  ];
})();
