/* ============================================================
   manual.js — what a tool can reach. Exposes window.MANUAL and window.SHELF_AI.

   Single source of truth. The plain-words tab, the AI brief, the cheat sheet,
   static Copy rules, and (optional) Write prompt all render from here.
   SHELF_AI drafts builder prompts for an external AI — it does not write HTML.
   Every paste always ends with the full capability appendix.
   If a capability isn't in MANUAL, it doesn't exist — add the entry in the same
   commit as the code.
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
    {
      id: 'publish',
      group: 'Data',
      title: 'Publish durable shared data',
      plain: 'Write a value other tools may read later via Store.shared. Lives under a shell-owned _shared prefix — never mixes with your own Store.ns pocket. Requires a publish grant from application/shelf-manifest. Payload objects should include v (version).',
      call: "await Store.publish('weather', 'current', { tempF: 72, v: 1 })",
      returns: 'the value saved (with v if missing)',
      needs: 'application/shelf-manifest publish list; My files save',
    },
    {
      id: 'shared',
      group: 'Data',
      title: 'Read another tool\'s published data',
      plain: 'Read a durable value another tool published. Without a consume grant it fails closed. If nothing has been published yet, you get the fallback (empty bus — your tool still runs).',
      call: "await Store.shared('weather', 'current')",
      returns: 'the published value, or null / fallback',
      needs: 'application/shelf-manifest consume list; My files save',
    },
    {
      id: 'bus-publish',
      group: 'Data',
      title: 'Publish on the cross-tool bus',
      plain: 'Push a topic payload. Last value is retained so a tool opened later still sees current state. Tools that opted into bus.wake for a matching topic are headless-woken. Activity logs the door (sizes only). Requires bus.publish in the manifest.',
      call: "await Bus.publish('garden/moisture', { pct: 40, v: 1 })",
      returns: 'the payload (with v)',
      needs: 'application/shelf-manifest bus.publish; My files save',
    },
    {
      id: 'bus-on',
      group: 'Data',
      title: 'Listen on the cross-tool bus',
      plain: 'Subscribe to a topic or pattern like garden/*. Retained last values arrive immediately when you subscribe. Empty bus degrades — no crash, just nothing yet. Requires bus.consume in the manifest.',
      call: "const off = await Bus.on('garden/*', (topic, payload) => { })",
      returns: 'unsubscribe function',
      needs: 'application/shelf-manifest bus.consume; My files save',
    },
    {
      id: 'bus-wake',
      group: 'Data',
      title: 'Opt into headless wake on bus publish',
      plain: 'In application/shelf-manifest, set bus.wake: true (same patterns as bus.consume) or bus.wake: ["session/*"]. When another tool Bus.publishes a match, Shelf loads your My files HTML hidden with __shelfBackgroundMode and __shelfWake. Always call Jobs.backgroundCheckComplete(). Same catch-up rules as background tasks if Shelf is not open.',
      call: '<script type="application/shelf-manifest">\n{\n  "bus": {\n    "consume": ["session/*"],\n    "wake": true\n  }\n}\n<\/script>\n\nif (window.__shelfBackgroundMode) {\n  try {\n    const w = window.__shelfWake; /* { type, topic, from, at } */\n  } finally {\n    Jobs.backgroundCheckComplete();\n  }\n}',
      returns: 'one-shot headless wake queued on matching Bus.publish',
      needs: 'My files save; tool HTML under My files',
    },
    {
      id: 'shelf-manifest',
      group: 'Data',
      title: 'Declare cross-tool doors in the HTML',
      plain: 'Put publish / consume (Store), bus.publish / bus.consume, and optional bus.wake / wake lists in application/shelf-manifest. Saving under My files grants those doors once for that file. Tools with no manifest keep working exactly as before.',
      call: '<script type="application/shelf-manifest">\n{\n  "publish": ["weather:current"],\n  "consume": ["weather:current"],\n  "bus": { "publish": ["garden/moisture"], "consume": ["garden/*"], "wake": true }\n}\n<\/script>',
      returns: 'grants recorded on My files save',
      needs: 'My files add or update',
    },
    {
      id: 'shelf-api',
      group: 'Data',
      title: 'One Shelf bridge',
      plain: 'Loaded HTML tools may use window.Shelf as the single door to phone and hub data. It is a compatibility facade over the same audited Phone, Outbox, and Hub plumbing, so older tools keep working. Raw secrets stay blocked: configure tokens under Connect and use Net.call.',
      call: "await Shelf.contacts.list()\nawait Shelf.sms.query({ sinceId })\nawait Shelf.data.get('digest')",
      returns: 'Promises; failures are ShelfError with code, message, and operation',
      needs: 'load the HTML through My files',
    },

    /* ---------- Phone ---------- */
    {
      id: 'ask',
      group: 'Phone',
      title: 'Set up phone permissions',
      plain: 'Asks for every Phone (popup) permission — notifications, calendar, location, camera, contacts, messages, microphone, barcode scanning. Reach doors (usage, notifyPolicy, overlay, launch, secureSettings) are reported only; they open system Settings, not popups — user enables them under Connect → Reach, or tools call Phone.allow / requireDoor. Connect → Phone runs this. Safe to run again.',
      call: 'await Phone.ask()',
      returns: '{ notifications, calendar, location, camera, contacts, messages, microphone, scan, usage, notifyPolicy, overlay, launch, secureSettings } status strings',
      needs: 'the installed app',
    },
    {
      id: 'status',
      group: 'Phone',
      title: 'Check permission status',
      plain: 'Reads current allow/deny state without prompting. Connect checklists use this. Includes Phone popups and Reach Settings doors.',
      call: 'await Phone.status()',
      returns: 'same shape as Phone.ask()',
      needs: 'the installed app',
    },
    {
      id: 'openAppSettings',
      group: 'Phone',
      title: 'Open app settings',
      plain: 'Opens Android App info for Shelf so you can flip a denied Phone popup. Use when Ask will not re-prompt. For Reach doors, use Phone.allow(\'usage\'|\'notifyPolicy\'|\'overlay\'|\'launch\') or Connect → Reach → Enable.',
      call: 'await Phone.openAppSettings()',
      returns: '{ ok: true }',
      needs: 'the installed app',
    },
    {
      id: 'usage',
      group: 'Phone',
      title: 'App usage / foreground time',
      plain: 'Reads how long each app was in the foreground in a time window (Android Usage access). You must enable Shelf under system Settings → Usage access — not a normal permission dialog. Activity logs the count, never package lists.',
      call: "await Phone.allow('usage')\nawait Phone.usage()\nawait Phone.usage({ since: Date.now() - 7*864e5, limit: 20 })\nawait Phone.usageActive()",
      returns: 'usage → [{ packageName, label, totalTimeForegroundMs, lastTimeUsed }]; usageActive → { packageName, label } or null',
      needs: 'Connect → Reach → Usage access (or Phone.allow(\'usage\') / requireDoor); in a loaded tool also { "powers": ["usage"] } in its shelf-manifest, approved when you save it',
      try: async () => {
        if (!Phone.isNative) return 'Needs the installed app.';
        const st = await Phone.allow('usage');
        if (st !== 'granted') return 'Enable Shelf under Usage access, then try again. Status: ' + st;
        const apps = await Phone.usage({ limit: 5 });
        const fg = await Phone.usageActive();
        return `${apps.length} apps · top ${apps[0] ? apps[0].label || apps[0].packageName : '—'} · fg ${fg ? fg.label || fg.packageName : 'unknown'}`;
      },
    },
    {
      id: 'notifyMute',
      group: 'Phone',
      title: 'Mute / block other apps’ notifications',
      plain: 'While armed, Shelf cancels notifications from other apps (Notification access listener). Pass packages to limit the filter, or omit to mute all others. Activity logs counts only — never titles, bodies, or package names.',
      call: "await Phone.allow('notifyPolicy')\nawait Phone.notifyMute()\nawait Phone.notifyMute({ packages: ['com.example.app'] })\nawait Phone.notifyUnmute()",
      returns: '{ enabled, packageCount, listening, … }',
      needs: 'Connect → Reach → Notification access (or Phone.allow(\'notifyPolicy\')); in a loaded tool also { "powers": ["notifyPolicy"] } in its shelf-manifest, approved when you save it',
      try: async () => {
        if (!Phone.isNative) return 'Needs the installed app.';
        const st = await Phone.allow('notifyPolicy');
        if (st !== 'granted') return 'Enable Shelf under Notification access, then try again. Status: ' + st;
        await Phone.notifyMute();
        await Phone.notifyUnmute();
        return 'Mute armed briefly, then cleared. Check Activity for notify-mute / notify-unmute (no contents).';
      },
    },
    {
      id: 'overlayShow',
      group: 'Phone',
      title: 'Draw over other apps',
      plain: 'Shows a full-screen overlay above other apps (Display over other apps). Activity logs show/hide only — never the overlay text.',
      call: "await Phone.allow('overlay')\nawait Phone.overlayShow({ title: 'Focus', body: 'Stay on task' })\nawait Phone.overlayHide()",
      returns: '{ shown: true|false }',
      needs: 'Connect → Reach → Display over other apps (or Phone.allow(\'overlay\')); in a loaded tool also { "powers": ["overlay"] } in its shelf-manifest, approved when you save it',
      try: async () => {
        if (!Phone.isNative) return 'Needs the installed app.';
        const st = await Phone.allow('overlay');
        if (st !== 'granted') return 'Allow Display over other apps, then try again. Status: ' + st;
        await Phone.overlayShow({ title: 'Shelf', body: 'Overlay test — tap to dismiss', dismissible: true });
        return 'Overlay shown. Tap it to dismiss, or call Phone.overlayHide().';
      },
    },
    {
      id: 'overlayPanel',
      group: 'Phone',
      title: 'Put your own HTML over other apps',
      plain: 'Draws a small HTML page (a HUD, timer, button, quick-reply) in a floating window above any app. Choose size, corner, and whether taps pass through. The page has no Shelf globals and no network; it talks to your tool only with ShelfPanel.post(obj) and hears back on window.onShelfMessage. Up to 6 panels, 256 KB each. Activity logs open/close and sizes, never the HTML or messages.',
      call: "await Phone.allow('overlay')\nawait Phone.overlayPanel({ id: 'hud', width: 220, height: 90, gravity: 'top-right', x: 8, y: 48,\n  html: '<button onclick=\"ShelfPanel.post({tap:1})\">Snooze</button>' })\nconst off = Phone.onOverlayMessage(({ id, message }) => { /* message.tap */ })\nawait Phone.overlayPanelPost('hud', { text: '4 min left' })   // → window.onShelfMessage(msg)\nawait Phone.overlayPanelClose('hud')   // or no id: close all",
      returns: 'overlayPanel → { shown, id }; overlayPanelPost → { delivered }; overlayPanelClose → { closed }',
      needs: 'Connect → Reach → Display over other apps (overlay door); in a loaded tool also { "powers": ["overlayPanel"] } in its shelf-manifest, approved when you save it',
      try: async () => {
        if (!Phone.isNative) return 'Needs the installed app.';
        const st = await Phone.allow('overlay');
        if (st !== 'granted') return 'Allow Display over other apps, then try again. Status: ' + st;
        await Phone.overlayPanel({
          id: 'try', width: 240, height: 100, gravity: 'bottom', y: 80,
          html: '<body style="margin:0;font:16px sans-serif;background:#123A33;color:#fff;display:flex;align-items:center;justify-content:center;height:100vh" onclick="ShelfPanel.post({closed:1})">Panel test — tap to close</body>',
        });
        const off = Phone.onOverlayMessage(async () => { off(); await Phone.overlayPanelClose('try'); });
        return 'Panel shown. Tap it to close.';
      },
    },
    {
      id: 'control',
      group: 'Phone',
      title: 'Control the phone (read screen, tap, type, open apps)',
      plain: 'Reads what is on screen in the app in front and acts on it: tap or swipe at pixels, click an item by its label, type into the focused field, scroll, Back / Home / Recents, open the notification shade, lock, screenshot, list and open apps. Needs its own Accessibility switch (Shelf phone control) — separate from launch intercept, and not part of Enable all. Shelf refuses to read or act inside itself, system Settings, permission dialogs and the package installer, so a tool cannot approve its own permissions. Password fields come back redacted and are never typed into. Activity logs the kind of action and sizes only — never what was on screen, labels, text typed, coordinates, or app names.',
      call: "await Phone.allow('control')\nconst s = await Phone.control.screen()          // { package, nodes:[{ t, d, id, cls, b:[l,t,r,b], k, s, p }] }\nawait Phone.control.click('Send')                // or { id, desc, text, index }\nawait Phone.control.type('hello')                // focused field\nawait Phone.control.tap(540, 1200)\nawait Phone.control.swipe(540, 1600, 540, 600, 300)\nawait Phone.control.scroll('down')\nawait Phone.control.global('back')               // back home recents notifications quickSettings lock screenshot powerDialog\nawait Phone.control.apps(); await Phone.control.openApp('com.android.chrome')",
      returns: 'screen → { package, nodes, truncated }; actions → { ok | clicked | typed | scrolled | opened }',
      needs: 'Connect → Reach → Phone control (Accessibility → Shelf phone control); in a loaded tool also { "powers": ["control"] } in its shelf-manifest, approved when you save it',
      try: async () => {
        if (!Phone.isNative) return 'Needs the installed app.';
        const st = await Phone.allow('control');
        if (st !== 'granted') return 'Turn on Shelf phone control under Accessibility, then try again. Status: ' + st;
        await Phone.control.global('home');
        return 'Sent Home. Check Activity for control-global.';
      },
    },
    {
      id: 'settings',
      group: 'Phone',
      title: 'Change phone settings',
      plain: 'Reads and changes what Android lets an app change: brightness (0–100) and auto-brightness, screen timeout, rotation lock, font size, volumes per stream (0–100), ringer mode, Do Not Disturb, the flashlight. Brightness / timeout / rotation / font size need Settings → Modify system settings (door writeSettings). Silent ringer and Do Not Disturb need Do Not Disturb access; Shelf opens that screen for you. It is an allowlist: unknown keys are refused. Wi-Fi, Bluetooth, airplane mode and mobile data cannot be flipped silently by any normal app — settings.panel() opens the system toggle sheet, or use Phone.control to click the quick-settings tile after global("quickSettings"). Activity logs which keys changed, never the values.',
      call: "await Phone.allow('writeSettings')\nawait Phone.settings.get()\nawait Phone.settings.set({ brightness: 30, screenOffTimeoutMs: 30000, rotationLock: true })\nawait Phone.settings.set({ volume: { media: 40, ring: 70 }, ringerMode: 'vibrate', dnd: 'priority' })\nawait Phone.settings.torch(true)\nawait Phone.settings.panel('wifi')   // internet wifi volume nfc bluetooth airplane",
      returns: 'get → { brightness, brightnessMode, screenOffTimeoutMs, rotationLock, fontScale, ringerMode, dnd, volume:{…} }; set → { applied:[…], skipped:[…] }',
      needs: 'writeSettings door for brightness / timeout / rotation / font size; Do Not Disturb access for silent + dnd; in a loaded tool also { "powers": ["settings"] } in its shelf-manifest, approved when you save it',
      try: async () => {
        if (!Phone.isNative) return 'Needs the installed app.';
        const before = await Phone.settings.get();
        return 'Brightness is ' + before.brightness + '%. Call Phone.settings.set({ brightness: 30 }) after Phone.allow(\'writeSettings\').';
      },
    },
    {
      id: 'launchIntercept',
      group: 'Phone',
      title: 'Launch intercept',
      plain: 'When armed, Shelf sends you Home if a listed app comes to the front (AccessibilityService). Policy survives with the tool closed. Activity logs package counts only — never names.',
      call: "await Phone.allow('launch')\nawait Phone.launchArm({ packages: ['com.instagram.android'] })\nawait Phone.launchStatus()\nawait Phone.launchDisarm()\n// alias: await Phone.launchIntercept({ packages: [...] })",
      returns: '{ armed, serviceEnabled, packageCount, action }',
      needs: 'Connect → Reach → Launch intercept (Accessibility), or Phone.allow(\'launch\'); in a loaded tool also { "powers": ["launch"] } in its shelf-manifest, approved when you save it',
      try: async () => {
        if (!Phone.isNative) return 'Needs the installed app.';
        const st = await Phone.allow('launch');
        if (st !== 'granted') return 'Enable Shelf under Accessibility, then try again. Status: ' + st;
        const before = await Phone.launchStatus();
        await Phone.launchArm({ packages: ['com.android.chrome'] });
        await Phone.launchDisarm();
        return 'Armed briefly for Chrome then disarmed. service was ' + (before.serviceEnabled ? 'on' : 'off') + '. Check Activity for launch-arm / launch-disarm (counts only).';
      },
    },
    {
      id: 'settingsOpen',
      group: 'Phone',
      title: 'Open a settings screen',
      plain: 'Opens a system Settings page (accessibility, display, daltonizer/color correction, writeSettings, app, …). No special grant. Use this when you cannot write Secure settings yourself.',
      call: "await Phone.settingsOpen('daltonizer')\nawait Phone.settingsOpen('display')\nawait Phone.settingsOpen('accessibility')",
      returns: '{ ok, which }',
      needs: 'installed app',
      try: async () => {
        if (!Phone.isNative) return 'Needs the installed app.';
        await Phone.settingsOpen('accessibility');
        return 'Opened Accessibility settings.';
      },
    },
    {
      id: 'grayscale',
      group: 'Phone',
      title: 'System grayscale (on/off)',
      plain: 'Turns Android color correction to full monochrome. Writing needs WRITE_SECURE_SETTINGS via adb. For a slider 0–1, use grayscaleLevel instead.',
      call: "await Phone.grayscale()              // { on, canWrite }\nawait Phone.grayscale(true)         // needs adb grant\nawait Phone.grayscale(false)",
      returns: '{ on, canWrite? } or { on, ok }',
      needs: 'WRITE_SECURE_SETTINGS for set; optional for get; in a loaded tool also { "powers": ["settings"] } in its shelf-manifest, approved when you save it',
      try: async () => {
        if (!Phone.isNative) return 'Needs the installed app.';
        const cur = await Phone.grayscale();
        if (!cur) return 'Display plugin missing.';
        if (!cur.canWrite) {
          await Phone.settingsOpen('daltonizer');
          return 'canWrite is false — opened Accessibility. For automatic set: adb shell pm grant com.rohan.shelf android.permission.WRITE_SECURE_SETTINGS — or use Phone.grayscaleLevel(0.5) for a variable wash (no adb).';
        }
        await Phone.grayscale(!cur.on);
        await Phone.grayscale(!!cur.on);
        return 'Toggled system grayscale and restored. was on=' + cur.on;
      },
    },
    {
      id: 'grayscaleLevel',
      group: 'Phone',
      title: 'Variable screen wash (0–1)',
      plain: 'Gray veil over other apps at a strength you choose. Taps pass through. Needs Display over other apps. This is not true OS desaturation (Android blocks that for apps) — it washes color. For full system mono use grayscale(true).',
      call: "await Phone.allow('overlay')\nawait Phone.grayscaleLevel(0.45)\nawait Phone.grayscaleLevel()       // { level, shown }\nawait Phone.grayscaleLevel(0)     // off",
      returns: '{ level, shown }',
      needs: 'Connect → Reach → Display over other apps (overlay door); in a loaded tool also { "powers": ["overlay"] } in its shelf-manifest, approved when you save it',
      try: async () => {
        if (!Phone.isNative) return 'Needs the installed app.';
        const st = await Phone.allow('overlay');
        if (st !== 'granted') return 'Allow Display over other apps, then try again. Status: ' + st;
        await Phone.grayscaleLevel(0.4);
        const cur = await Phone.grayscaleLevel();
        await Phone.grayscaleLevel(0);
        return 'Set wash to 0.4 (level now ' + (cur && cur.level) + '), then cleared. Check Activity for grayscale-level.';
      },
    },
    {
      id: 'requireDoor',
      group: 'Phone',
      title: 'Require a hard door grant',
      plain: 'Opens the grant path if needed, then throws unless the door is granted. Use before any Phone API that needs a permission (most APIs already call this). Phone doors → popup; Reach doors → system Settings.',
      call: "await Phone.requireDoor('location')\nawait Phone.requireDoor('overlay')\nawait Phone.requireDoor('notifyPolicy')",
      returns: "'granted' (or throws)",
      needs: 'installed app',
    },
    {
      id: 'homeassistant',
      group: 'APIs',
      title: 'Home Assistant / smart home',
      plain: 'Google Home is not a Phone door. Reach lights/Nest via Home Assistant HTTPS: declare application/shelf-need, paste a Long-Lived token under Connect → Advanced, then Net.call. See examples/home-assistant.html.',
      call: "await Net.call('homeassistant', '/services/homeassistant/turn_on', {\n  method: 'POST', body: { entity_id: 'light.living_room' }\n})",
      returns: 'HA JSON',
      needs: 'shelf-need connection + token (examples/home-assistant.html)',
    },
    {
      id: 'notify',
      group: 'Phone',
      title: 'Notify me now',
      plain: 'Puts a notification on your phone right away, even if this screen is in the background.',
      call: "await Phone.notify('Saved', 'Backup written.')",
      returns: 'nothing useful — just fires',
      needs: 'notification permission (Set up on the home screen)',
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
      needs: 'notification permission (Set up on the home screen)',
      try: async () => {
        const id = await Phone.remind('Test', new Date(Date.now() + 60000));
        return id
          ? 'Reminder set for about a minute from now. (id ' + id + ')'
          : 'Reminders need the installed app — this is a browser.';
      },
    },
    {
      id: 'cancelReminder',
      group: 'Phone',
      title: 'Cancel a scheduled reminder',
      plain: 'Removes one notification you scheduled with Phone.remind. Use the id remind returned.',
      call: "await Phone.cancelReminder(id)",
      returns: 'nothing useful',
      needs: 'the id from Phone.remind',
    },
    {
      id: 'reminders',
      group: 'Phone',
      title: 'List scheduled reminders',
      plain: 'Everything Shelf has queued to notify later, across all tools.',
      call: 'await Phone.reminders()',
      returns: 'array of pending notification objects',
      needs: 'notification permission',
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
      id: 'openAlarms',
      group: 'Phone',
      title: 'Open the Clock alarms screen',
      plain: 'Opens your phone\'s Clock app to the alarm list. Shelf still cannot read that list — this just takes you there.',
      call: 'await Phone.openAlarms()',
      returns: '{ ok }',
      needs: 'the Clock app',
      try: async () => {
        if (!Phone.isNative) return 'Needs the installed app.';
        await Phone.openAlarms();
        return 'Opened Clock alarms.';
      },
    },
    {
      id: 'copy',
      group: 'Phone',
      title: 'Copy to the clipboard',
      plain: 'Puts text on the clipboard so you can paste it somewhere else.',
      call: "await Phone.copy('text to copy')",
      returns: 'nothing useful',
      needs: '',
      try: async () => {
        await Phone.copy('Hello from Shelf');
        return 'Copied “Hello from Shelf”.';
      },
    },
    {
      id: 'paste',
      group: 'Phone',
      title: 'Read the clipboard',
      plain: 'Reads whatever text is currently on the clipboard.',
      call: 'await Phone.paste()',
      returns: 'a string',
      needs: '',
      try: async () => {
        const t = await Phone.paste();
        return t ? ('Clipboard: ' + t.slice(0, 80)) : 'Clipboard is empty.';
      },
    },
    {
      id: 'online',
      group: 'Phone',
      title: 'Am I online',
      plain: 'Tells you whether the phone has a network connection, and what kind.',
      call: 'await Phone.online()',
      returns: '{ connected, connectionType }',
      needs: '',
      try: async () => {
        const s = await Phone.online();
        return s.connected ? ('Online · ' + (s.connectionType || 'unknown')) : 'Offline';
      },
    },
    {
      id: 'device',
      group: 'Phone',
      title: 'What phone is this',
      plain: 'Model, platform, OS version, and battery if available.',
      call: 'await Phone.device()',
      returns: 'an info object',
      needs: '',
      try: async () => {
        const d = await Phone.device();
        return [d.model || d.name, d.operatingSystem, d.osVersion].filter(Boolean).join(' · ') || JSON.stringify(d).slice(0, 80);
      },
    },
    {
      id: 'keepAwake',
      group: 'Phone',
      title: 'Keep the screen on',
      plain: 'Stops the screen from sleeping while your tool is working. Call allowSleep when you are done.',
      call: 'await Phone.keepAwake()',
      returns: 'true if it worked',
      needs: '',
    },
    {
      id: 'allowSleep',
      group: 'Phone',
      title: 'Allow the screen to sleep again',
      plain: 'Turns keep-awake off.',
      call: 'await Phone.allowSleep()',
      returns: 'true if it worked',
      needs: '',
    },
    {
      id: 'pickFile',
      group: 'Phone',
      title: 'Pick a file',
      plain: 'Opens the system file picker. Text files come back as text; others as a data URL you can show or save.',
      call: "await Phone.pickFile({ accept: '.csv,text/csv' })",
      returns: '{ name, type, size, text } or { name, type, size, dataUrl }',
      needs: '',
    },
    {
      id: 'speak',
      group: 'Phone',
      title: 'Speak out loud',
      plain: 'Reads text aloud with the phone\'s voice.',
      call: "await Phone.speak('Time to log your hours')",
      returns: 'nothing useful',
      needs: '',
      try: async () => {
        await Phone.speak('It works.');
        return 'Spoke.';
      },
    },
    {
      id: 'listen',
      group: 'Phone',
      title: 'Listen for speech',
      plain: 'Listens through the mic and returns what it heard as text.',
      call: 'await Phone.listen()',
      returns: 'a transcript string, or empty if cancelled',
      needs: 'microphone permission (Set up on the home screen)',
    },
    {
      id: 'addEvent',
      group: 'Phone',
      title: 'Put something on the calendar',
      plain: 'Adds an event to every calendar synced to this phone — personal, school, all of them. No separate login.',
      call: "await Phone.addEvent({ title: 'Clinic', start: '2026-07-18T09:00', location: 'Downers Grove' })",
      returns: 'an event id, or null in a browser',
      needs: 'calendar permission (Set up on the home screen)',
    },
    {
      id: 'listEvents',
      group: 'Phone',
      title: 'Read the calendar',
      plain: 'Lists what is actually on the calendar between two dates. Repeating events — birthdays, weekly classes — come back as one entry per occurrence, with startDate and endDate set to that occurrence. Calendars you have hidden in the phone\'s calendar app are skipped; pass { includeHidden: true } to read them too.',
      call: "await Phone.listEvents(new Date(), '2026-08-01')",
      returns: 'an array of events, each with id, title, startDate, endDate, isAllDay, location, description, calendarId, calendarName, isRecurring',
      needs: 'calendar permission (Set up on the home screen)',
    },
    {
      id: 'listCalendars',
      group: 'Phone',
      title: 'Which calendars are on this phone',
      plain: 'Lists the calendar accounts on the phone so a tool can say what it is and is not reading. Useful when listEvents comes back empty.',
      call: 'await Phone.listCalendars()',
      returns: 'an array of { id, name, account, visible, syncing }',
      needs: 'calendar permission (Set up on the home screen)',
    },
    {
      id: 'where',
      group: 'Phone',
      title: 'Where am I',
      plain: 'Reads your current location from the phone. No Google login, no map key.',
      call: 'await Phone.where()',
      returns: '{ lat, lng, accuracy }',
      needs: 'location permission (Set up on the home screen)',
      try: async () => {
        const me = await Phone.where();
        if (!me) return 'Location needs the app, or location is off.';
        return me.lat.toFixed(4) + ', ' + me.lng.toFixed(4) +
          ' (±' + Math.round(me.accuracy) + ' m)';
      },
    },
    {
      id: 'metresBetween',
      group: 'Phone',
      title: 'Distance between two points',
      plain: 'Metres between two lat/lng coordinates. Useful for “am I at the site?” checks after Phone.where().',
      call: 'Phone.metresBetween(me, { lat: 41.79, lng: -88.01 })',
      returns: 'integer metres',
      needs: 'coordinates from Phone.where or elsewhere',
    },
    {
      id: 'watchOrientation',
      group: 'Phone',
      title: 'Watch heading and tilt',
      plain: 'Live compass heading plus tilt (beta/gamma) for level indicators. Uses the phone’s orientation sensors. Returns an unsubscribe function. Phone.watchHeading is the same stream.',
      call: "const off = Phone.watchOrientation(o => {\n  // o.heading · o.beta · o.gamma · o.absolute\n});\n// later: off();",
      returns: 'unsubscribe function; each reading is { heading, beta, gamma, absolute }',
      needs: 'motion permission on iOS (prompted once); Android WebView sensors',
    },
    {
      id: 'scan',
      group: 'Phone',
      title: 'Scan a code',
      plain: 'Opens the camera and reads a QR code or barcode. You get the text inside.',
      call: 'await Phone.scan()',
      returns: 'the text, or null if you cancel',
      needs: 'camera permission (Set up on the home screen)',
    },
    {
      id: 'photo',
      group: 'Phone',
      title: 'Take or pick a photo',
      plain: 'Takes a picture or picks one from your library. You get an image you can show on screen. Pass { asRef: true } (or use Phone.camera.capture) to get { imageRef } for OCR.',
      call: 'await Phone.photo()\nawait Phone.camera.capture()',
      returns: 'data URL, or { imageRef } when capturing for OCR',
      needs: 'camera or photos permission (Set up on the home screen)',
    },
    {
      id: 'ocr',
      group: 'Phone',
      title: 'On-device OCR',
      plain: 'Reads text from a photo on the phone. Uses ML Kit on-device — no cloud, works in airplane mode.',
      call: "const { imageRef } = await Phone.camera.capture();\nawait Phone.ocr.recognize(imageRef)",
      returns: '{ text, blocks }',
      needs: 'camera permission; @shelf/ocr plugin',
    },
    {
      id: 'contacts',
      group: 'Phone',
      title: 'Read contacts',
      plain: 'Reads every contact synced to the phone — names, phones, emails, and birthday when set.',
      call: 'await Phone.contacts()',
      returns: '[{ id, name, birthday, phones, emails }, …]',
      needs: 'contacts permission (Set up)',
    },
    {
      id: 'messages',
      group: 'Phone',
      title: 'Read SMS (delta)',
      plain: 'Reads text messages (SMS) on the phone. Pass sinceId for only new messages since a watermark. No Google login — Android SMS permission. Automatic tracking: arm a Jobs step messages.collect, or listen with Phone.onSms. RCS chat bubbles are not in the SMS provider.',
      call: "await Phone.messages({ limit: 30 })\nawait Phone.messages({ sinceId: '12345', limit: 100 })\nPhone.onSms(ev => { /* wake */ })",
      returns: '[{ id, address, body, date, type }, …]',
      needs: 'messages permission (Set up). READ_SMS / RECEIVE_SMS are Play-restricted — sideload only.',
    },
    {
      id: 'fs',
      group: 'Phone',
      title: 'App filesystem',
      plain: 'Read and write files in app-scoped storage. Paths are relative (no leading /, no ..). In a loaded tool every path lives in that tool\'s own private folder and only Data or Cache are allowed, so one tool cannot read another\'s files or Shelf\'s own data. Use Phone.saveFile for a file the person can find in Files.',
      call: "await Phone.fs.write('notes/a.txt', 'hello')\nawait Phone.fs.read('notes/a.txt')",
      returns: 'string contents, or the path written',
      needs: 'the installed app',
    },
    {
      id: 'secure',
      group: 'Phone',
      title: 'Secure hub key (shell-managed)',
      plain: 'The phone ↔ hub key is Android Keystore-backed and never exposed to a loaded or hosted HTML tool. Configure it under Connect → Hub sync. Tools can only check whether sync is ready.',
      call: 'await Outbox.hasKey()',
      returns: 'true or false — never the key',
      needs: 'Connect → Hub sync',
    },
    {
      id: 'onAppUrl',
      group: 'Phone',
      title: 'Deep-link / app URL',
      plain: 'Listen for shelf:// links opened into Shelf. OAuth com.rohan.shelf:/ stays with Accounts — this hook does not steal those.',
      call: "Phone.onAppUrl(({ url }) => { /* … */ })",
      returns: 'unsubscribe function',
      needs: '',
    },
    {
      id: 'text',
      group: 'Phone',
      title: 'Open Messages to send',
      plain: 'Opens the SMS compose screen with a number and optional body. Does not send by itself.',
      call: "Phone.text('6305151234', 'Running late')",
      returns: 'opens Messages',
      needs: 'a messaging app on the phone',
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
      id: 'shareFile',
      group: 'Phone',
      title: 'Share a file with another app',
      plain: 'Writes a file and opens the share sheet with it attached. Used by Back up on the home screen so you can save a JSON backup to Downloads, Drive, or Files.',
      call: "await Phone.shareFile('backup.json', jsonText, 'application/json')",
      returns: 'whatever the share sheet returns',
      needs: 'the installed app',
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
      id: 'showOnMap',
      group: 'Phone',
      title: 'Show a point on the map',
      plain: 'Opens your map app centered on latitude and longitude, with an optional label.',
      call: "Phone.showOnMap(41.79, -88.01, 'Anchor partner')",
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
      id: 'open',
      group: 'Phone',
      title: 'Open a link or file',
      plain: 'Hands a URL to the phone — tel: numbers, map links, files, anything Android knows how to handle.',
      call: "await Phone.open('tel:6305151234')",
      returns: 'opens the handler app',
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
      id: 'pinHome',
      group: 'Phone',
      title: 'Add to Android home screen',
      plain: 'Asks Android to put a shortcut on your phone\'s home screen. You confirm in the system prompt. Later, tapping it opens Shelf at that tool.',
      call: "await Phone.pinHome({ id: 'tool-1', label: 'counter', path: 'apps/run.html?id=1' })",
      returns: '{ ok: true } when the prompt was shown',
      needs: 'the installed app; Android 8+; a launcher that supports pinned shortcuts',
      try: async () => {
        if (!Phone.isNative) return 'Needs the installed app.';
        return 'Use Add to home screen on a tool in My files.';
      },
    },
    {
      id: 'updateShell',
      group: 'Phone',
      title: 'Update Shelf',
      plain: 'Downloads the newest Shelf install file from GitHub and opens the phone installer. Used by Get update on the home screen — not something tools call.',
      call: 'await Phone.updateShell()',
      returns: '{ upToDate, version }',
      needs: 'the installed app; for a private repo, Sign in with GitHub under Connect (or a baked update token)',
    },

    /* ---------- APIs ---------- */
    {
      id: 'net',
      group: 'APIs',
      title: 'Call an API',
      plain: 'One door only: name a service, Shelf attaches the key or sign-in token. Never fetch(). Never put a key in the HTML. Built-in names include pubmed, weather, openai, gemini, youtube, instagram, traderjoes, gmail, tasks, outlook, github, and more. List what is registered with Net.services() or gate with Net.has("gemini"). Net sends a default Shelf User-Agent unless the service or call already set one.',
      call: "await Net.call('pubmed', '/esearch.fcgi', { params: { db: 'pubmed', term: 'ayahuasca', retmode: 'json' } })\nconst pt = await Net.call('weather', '/points/41.7900,-88.0100');\nconst names = Net.services();\nif (Net.has('youtube')) { /* … */ }",
      returns: 'the parsed response',
      needs: 'a known service (built-in or Connections); a key under Connect → Advanced if the service needs one; or Sign in under Connect for gmail/tasks/outlook/github',
      try: async () => {
        const r = await Net.call('pubmed', '/esearch.fcgi', {
          params: { db: 'pubmed', term: 'ayahuasca', retmode: 'json' },
        });
        return 'PubMed has ' + r.esearchresult.count + ' papers on ayahuasca.';
      },
    },
    {
      id: 'places-search',
      group: 'APIs',
      title: 'Search real places nearby',
      plain: 'Compass-style place lookup. Returns normalized matches nearest-first. Needs the maps key (baked or Connect). Prefer this over asking Gemini for addresses — models hallucinate map data.',
      call: "const hits = await Net.call('places', 'search', {\n  query: 'Trader Joe\\'s',\n  lat: me.lat,\n  lon: me.lng,\n});\n// [{ name, address, lat, lon }, …]",
      returns: 'array of { name, address, lat, lon }, nearest first when lat/lon given',
      needs: 'maps key (SECRETS.maps or Connect); location optional but recommended',
    },
    {
      id: 'places-geocode',
      group: 'APIs',
      title: 'Geocode an address',
      plain: 'Turn a typed address into coordinates. Same maps key as places search.',
      call: "const spot = await Net.call('places', 'geocode', {\n  address: '6400 College Rd, Lisle IL',\n});\n// { lat, lon, address }",
      returns: '{ lat, lon, address }',
      needs: 'maps key (SECRETS.maps or Connect)',
    },
    {
      id: 'net-services',
      group: 'APIs',
      title: 'List or check registered services',
      plain: 'Net.services() returns the built-in and Connections service ids tools may call (shell-only hosts are omitted). Net.has("youtube") is true when that id is registered — useful for Setup screens without making a trial call.',
      call: "const ids = Net.services();\nconst ready = Net.has('gemini') && Net.has('youtube');",
      returns: 'string[] from services(); boolean from has()',
      needs: '',
    },
    {
      id: 'shelf-need',
      group: 'APIs',
      title: 'Declare a connection the tool needs',
      plain: 'When your HTML needs an API that is not built in, put a shelf-need block in the file. Saving under My files opens that https host for Net.call. You still paste any key under Connect → Advanced. The tool itself must never call Connections.add.',
      call: '<script type="application/shelf-need">\n{\n  "id": "canvas",\n  "label": "Canvas",\n  "base": "https://school.instructure.com/api/v1",\n  "auth": { "in": "header", "name": "Authorization", "prefix": "Bearer " },\n  "help": "Canvas → Account → New Access Token"\n}\n</script>\n\nawait Net.call(\'canvas\', \'/users/self\')',
      returns: 'on save: connection added (or already present); then Net.call works',
      needs: 'https base; paste a key under Connect if auth is not "none"',
    },
    {
      id: 'api-recipe',
      group: 'APIs',
      title: 'Recipe: HTML tool + an outside API',
      plain: '1) Prefer a built-in service name. 2) Net.call(service, path, { params or body }). 3) Show err.message if it fails. 4) If the host is new, add application/shelf-need in the HTML and save the file. 5) If it needs a key, tell the user Connect → Advanced. 6) Gate with Keys.has or Accounts.has when useful.',
      call: "try {\n  if (!(await Keys.has('openai'))) {\n    say('Add an OpenAI key under Connect → Advanced.');\n    return;\n  }\n  const r = await Net.call('openai', '/models');\n  say('ok');\n} catch (err) {\n  say(err.message);\n}",
      returns: '',
      needs: '',
    },
    {
      id: 'gmail',
      group: 'APIs',
      title: 'Call Gmail',
      plain: 'List or send mail through Gmail after Connect → Sign in with Google. Same Net.call door — token attached for you.',
      call: "await Net.call('gmail', '/users/me/messages', { params: { maxResults: 10 } })",
      returns: 'the parsed Gmail API response',
      needs: 'Google signed in under Connect',
    },
    {
      id: 'tasks',
      group: 'APIs',
      title: 'Call Google Tasks',
      plain: 'List and edit Google Tasks after the same Connect → Sign in with Google used for Gmail. Re-sign-in once if Google was connected before Tasks was added.',
      call: "const lists = await Net.call('tasks', '/users/@me/lists');\nconst id = lists.items[0].id;\nconst open = await Net.call('tasks', '/lists/' + id + '/tasks', { params: { showCompleted: false } });",
      returns: 'the parsed Tasks API response',
      needs: 'Google signed in under Connect; Tasks API enabled on the OAuth Cloud project',
    },
    {
      id: 'outlook',
      group: 'APIs',
      title: 'Call Outlook',
      plain: 'Mail through Microsoft Graph after Connect → Sign in with Microsoft (personal or school).',
      call: "await Net.call('outlook', '/me/messages', { params: { $top: 10 } })",
      returns: 'the parsed Graph API response',
      needs: 'Microsoft signed in under Connect',
    },
    {
      id: 'github',
      group: 'APIs',
      title: 'Call GitHub',
      plain: 'Read repos and files. Public works with no sign-in; private needs Connect → Sign in with GitHub. My files → Pick from GitHub uses the same door.',
      call: "await Net.call('github', '/repos/owner/name/contents/path/file.html', { params: { ref: 'main' } })",
      returns: 'the parsed GitHub API response (file bodies are base64 in content)',
      needs: 'optional: Sign in with GitHub under Connect for private repos',
    },
    {
      id: 'pullGithub',
      group: 'APIs',
      title: 'Pull a tool from GitHub',
      plain: 'Download one HTML file from a repo and save it under My files. Prefer My files → Pick from GitHub after signing in.',
      call: "await Incoming.pullGithub({ repo: 'owner/name', path: 'tool.html', ref: 'main' })",
      returns: '{ id, name, updated, jobsArmed, source }',
      needs: 'github service; Sign in with GitHub for private repos',
    },
    {
      id: 'addHostedSite',
      group: 'APIs',
      title: 'Open a live hosted site in Shelf',
      plain: 'Register a Firebase (or other) https app to open inside Shelf. The site keeps Firebase/CDN; phone powers go through vendor/shelf-bridge.js (Shelf.notify, Shelf.store, Shelf.net). Browser users hit the same URL without Shelf.',
      call: "await Incoming.addHostedSite('https://your-app.web.app', { name: 'Monthly Question' })",
      returns: '{ id, name, url, origin, updated }',
      needs: 'https URL; site must include shelf-bridge.js for Phone/Store/Net',
    },
    {
      id: 'pullSource',
      group: 'APIs',
      title: 'Pull from a GitHub link',
      plain: 'Same as pullGithub, taking a GitHub file link or owner/repo:path. Tools cannot pull other https pages (that would be a way around Net.call); use My files → Add from link.',
      call: "await Incoming.pullSource('owner/name:tool.html')",
      returns: '{ id, name, updated, jobsArmed, source }',
      needs: '',
    },
    {
      id: 'shelf-bridge',
      group: 'APIs',
      title: 'Call Shelf from a live website',
      plain: 'Inside a live site opened in Shelf, the page loads vendor/shelf-bridge.js and uses window.Shelf. Outside Shelf the same page runs normally (Firebase sync, etc.).',
      call: "const info = await Shelf.ready();\nif (info.embedded) await Shelf.notify('Hi', 'From the hosted app');",
      returns: 'Promise results from Phone / Store / Net / Accounts',
      needs: 'site opened via My files → Open live site; shelf-bridge.js on the site. Only notify/copy/share/speak/directions and its own store work by default; for the rest call await Shelf.request([\'phone\'|\'net\'|\'accounts\'|\'jobs\'|\'sync\'|\'fs\'|\'shared\'|\'power\']) and the user approves.',
    },
    {
      id: 'isolated-mode',
      group: 'APIs',
      title: 'Run tools in a sandbox (beta)',
      plain: 'Connect → Safety → Run tools in a sandbox. Tools then run in a cross-origin sandboxed frame and reach Shelf only through messages. Same API, with a few differences: Store.update runs get→fn→set in the tool, Incoming.parse* and Audit.bytes/host are async, and localStorage / IndexedDB do not exist (use Store).',
      call: "const db = Store.ns('mytool');\nawait db.update('count', 0, n => n + 1);\nconst off = Bus.on('x', v => console.log(v)); // works either way",
      returns: 'same results as the default runner',
      needs: 'Connect → Safety toggle; nothing to change in a tool that sticks to Store / Phone / Net',
    },
    {
      id: 'authCredential',
      group: 'APIs',
      title: 'Google credential for a live site',
      plain: 'Live sites cannot use Google popup/redirect inside Shelf’s iframe. Sign in once under Connect or the top-edge bar in the embed, then the site asks for a credential and finishes Firebase with signInWithCredential. HTML file tools never get this.',
      call: "const { idToken, accessToken } = await Shelf.authCredential('google');\nawait signInWithCredential(auth, GoogleAuthProvider.credential(idToken || null, accessToken));",
      returns: '{ provider, accessToken, idToken }',
      needs: 'Open live site + shelf-bridge.js; Google connected on the phone',
    },

    /* ---------- Keys ---------- */
    {
      id: 'has',
      group: 'Keys',
      title: 'Check if a key is there',
      plain: 'Ask whether a service already has a key. You can check — you cannot read the key itself. AI keys live under Connect → Advanced.',
      call: "await Keys.has('openai')",
      returns: 'true or false',
      needs: '',
      try: async () => {
        const ok = await Keys.has('openai');
        return ok ? 'OpenAI has a key.' : 'No OpenAI key yet. Add one under Connect → Advanced.';
      },
    },

    /* ---------- Accounts ---------- */
    {
      id: 'account-has',
      group: 'Accounts',
      title: 'Check if an account is connected',
      plain: 'True when this phone has signed in (google, microsoft, or github). Calendar and SMS do not use this.',
      call: "await Accounts.has('google')",
      returns: 'true or false',
      needs: '',
      try: async () => {
        if (!window.Accounts) return 'Accounts not loaded.';
        const ok = await Accounts.has('google');
        return ok ? 'Google is connected.' : 'Google not connected. Open Connect.';
      },
    },
    {
      id: 'account-ensure',
      group: 'Accounts',
      title: 'Sign in from a tool',
      plain: 'If Google (or Microsoft / GitHub) is not connected yet, opens the sign-in flow. If it already is, returns the profile. Use this for a one-tap Connect button inside a tool — no need to send the person to the Connect screen first.',
      call: "await Accounts.ensure('google')",
      returns: '{ email, name, connectedAt }',
      needs: 'OAuth client id (secrets.js or Connect builder); installed app',
    },
    {
      id: 'account-connect',
      group: 'Accounts',
      title: 'Sign in (always prompt)',
      plain: 'Starts Google, Microsoft, or GitHub sign-in on the phone even if already connected. Prefer Accounts.ensure unless you need a fresh consent (for example after new scopes like Tasks were added).',
      call: "await Accounts.connect('google')",
      returns: '{ email, name, connectedAt }',
      needs: 'OAuth client id (secrets.js or Connect builder); installed app',
    },

    /* ---------- Limits ---------- */
    {
      id: 'blocked',
      group: 'Limits',
      title: 'Raw calls out are blocked',
      plain: 'A tool cannot phone home on its own. A plain fetch, XHR, or WebSocket to a host that isn\'t a known service is refused, and the attempt is written down. Inside a loaded tool a refused call may hang forever with no error rather than throw. That is Shelf working as designed — not a Capacitor, CORS, or Android bug. Do not change native config to get around it; switch the call to Net.call.',
      call: "fetch('https://example.com')  // refused / hangs — use Net.call instead",
      returns: 'throws or hangs; never reaches the network',
      needs: '',
    },
    {
      id: 'logged',
      group: 'Limits',
      title: 'Every door is logged',
      plain: 'Every API call, calendar read, notification, key use, job arm/run, and blocked attempt shows up on Activity — when, which tool, where it went, which way the data moved, how much. Never what was inside.',
      call: '/* automatic — Net, Phone, Keys, Jobs, and Guard write the log */',
      returns: 'a line on the Activity screen',
      needs: '',
    },

    /* ---------- Jobs (background) ---------- */
    {
      id: 'jobs-arm',
      group: 'Jobs',
      title: 'Schedule background work',
      plain: 'Your HTML declares what to do and when. Shelf stores that and runs it later — even if the tool is closed. Background ticks are about every 15 minutes or more while Shelf is backgrounded (notify steps). Opening Shelf (or returning to it) catches up the rest — store writes, API calls, and so on.',
      call: "await Jobs.arm({\n  id: 'morning',\n  when: '08:00',\n  repeat: 'day',\n  steps: [\n    { do: 'notify', title: 'Morning', body: 'Check in' },\n    { do: 'store.set', ns: 'mytool', key: 'last', value: Date.now() },\n  ],\n})",
      returns: 'the armed job (includes nextRun)',
      needs: '',
      try: async () => {
        const job = await Jobs.arm({
          id: '_manual_demo',
          title: 'Manual demo',
          when: new Date(Date.now() + 90000),
          steps: [{ do: 'notify', title: 'Shelf job', body: 'Scheduled work ran.' }],
        });
        return 'Armed. Next run ~' + new Date(job.nextRun).toLocaleTimeString();
      },
    },
    {
      id: 'jobs-when',
      group: 'Jobs',
      title: 'When a job should run',
      plain: 'Pass when as a clock time ("08:00" — next occurrence), an ISO date string or Date, a number of milliseconds, or { everyMinutes: 30 } for an interval (floor is about 15 minutes on Android). at is accepted as an alias for when. Use repeat for day, week, hour, month, year after the first fire — or omit repeat for a one-shot that removes itself when done. For a notify-only timer you may pass notify: { title, body } instead of steps.',
      call: "await Jobs.arm({ id: 'soon', when: new Date(Date.now() + 120000), steps: [{ do: 'notify', title: 'Soon', body: 'Two minutes later' }] })\nawait Jobs.arm({ id: 'cook', at: Date.now() + 600000, notify: { title: 'Timer up', body: 'Pasta' } })",
      returns: 'armed job',
      needs: '',
    },
    {
      id: 'jobs-html',
      group: 'Jobs',
      title: 'Put the schedule in the HTML file (preferred for loaded tools)',
      plain: 'For My files tools, put the schedule in the HTML itself. A script tag with type application/shelf-job holds JSON (same fields as Jobs.arm). When you add or update the file in My files, Shelf reads every such block and arms those jobs. The file is the source of truth for what and when — the tool does not need to be open for Shelf to follow it.',
      call: '<script type="application/shelf-job">{ "id": "morning", "when": "08:00", "repeat": "day", "steps": [{ "do": "notify", "title": "Morning", "body": "Check in" }] }<\/script>',
      returns: 'jobs armed on save in My files',
      needs: '',
    },
    {
      id: 'shelf-share',
      group: 'Jobs',
      title: 'Receive shares from other apps (loaded tools)',
      plain: 'Put a script tag with type application/shelf-share in your HTML tool. When someone shares text or a file into Shelf — or selects text in another app and picks Shelf — tools with a matching accept list can receive it. Set auto: true to open that tool immediately when a share matches. Otherwise Shelf shows a picker, or opens the only matching tool. See examples/shelf-inbox.html for a catch-all inbox.',
      call: '<script type="application/shelf-share">{ "accept": ["text/plain", "text/*"], "auto": true }<\/script>',
      returns: 'share delivered as window.__incomingShare when the tool opens',
      needs: 'installed Android app; Share → Shelf, or select text → Shelf',
    },
    {
      id: 'incomingShare',
      group: 'Jobs',
      title: 'Read a share your tool just received',
      plain: 'When Shelf routes a share to your tool, window.__incomingShare is set once with fields like text, url, title, mime, and sometimes source (share | selection). Tools may also use Share.take() / Share.consume() for the same consume-once payload shaped as { url, text, title }. You can listen with Share.on(fn) or Incoming.onShare / Shelf.onShare while the tool is open.',
      call: "const share = await Share.take();\n// or: const share = window.__incomingShare;\nShare.on(p => { /* p.url, p.text, p.title */ });",
      returns: 'the share object, or null/undefined if none',
      needs: '',
    },
    {
      id: 'share-take',
      group: 'Jobs',
      title: 'Share.take — consume a share payload',
      plain: 'Share.take() (also Share.consume / Share.get) returns { url, text, title } once and clears the stash. Prefer declaring application/shelf-share so Android opens your tool with the share. Lone https links in text are also exposed as url.',
      call: "const p = await Share.take();\nif (p?.url) { /* YouTube / Instagram / text */ }",
      returns: '{ url, text, title } or null',
      needs: 'installed Android app; Share → Shelf',
    },
    {
      id: 'bring-in',
      group: 'Bring data in',
      title: 'When there is no API — share, select, paste, pick',
      plain: 'Some sources cannot be pulled (Google Keep, Claude.ai history, bank apps without SMS, existing Clock alarms). Share → Shelf, select text → Shelf, or Paste / Pick a file. SMS is tracked automatically via Phone.messages / Jobs messages.collect — not paste. Load examples/shelf-inbox.html for non-SMS catch-all. Real APIs (Gmail, Tasks, calendar) use Net.call / Phone.* when they exist.',
      call: "await Accounts.ensure('google');\nawait Net.call('tasks', '/users/@me/lists');\nawait Phone.messages({ sinceId });\n// non-SMS: Share → Shelf, or:\nconst text = await Phone.paste();\nconst file = await Phone.pickFile({ accept: '.csv,text/csv' });",
      returns: '',
      needs: 'installed app for Share / select-text; rebuild after Incoming plugin changes',
    },
    {
      id: 'bring-in-map',
      group: 'Bring data in',
      title: 'Workaround map (no API → how in)',
      plain: 'RCS / chat bubbles (not SMS): select or share the message text → Shelf. SMS itself: Phone.messages / Jobs messages.collect (automatic). Google Keep: Share note or select text → Shelf. Claude / ChatGPT chats: copy or share → Shelf (API keys under Connect → Advanced). Bank CSV: Share file → Shelf or Pick a file. Clock alarms already on the phone: cannot read — Phone.alarm / Phone.remind.',
      call: '/* no single call — see bring-in and shelf-share */',
      returns: '',
      needs: '',
    },
    {
      id: 'jobs-steps',
      group: 'Jobs',
      title: 'What a step can do',
      plain: 'Each step is { do: "…" } plus fields for that action. Allowed: notify, remind, alarm, speak, store.set, store.update, net, messages.collect (ns, key, watermarkKey, limit — appends SMS deltas into Store and advances a watermark), outbox.push (items), outbox.flush. Unknown do values are refused when you arm.',
      call: "steps: [\n  { do: 'notify', title: 'Hi', body: 'Hello' },\n  { do: 'messages.collect', ns: 'digest', key: 'smsDelta', watermarkKey: 'smsSinceId' },\n  { do: 'outbox.flush' },\n  { do: 'store.set', ns: 'mytool', key: 'n', value: 1 },\n  { do: 'net', service: 'pubmed', path: '/esearch.fcgi',\n    params: { db: 'pubmed', term: 'test', retmode: 'json' },\n    save: { ns: 'mytool', key: 'last' } },\n]",
      returns: '',
      needs: 'messages.collect needs SMS permission; net steps need the service on Connections',
    },
    {
      id: 'outbox-push',
      group: 'Outbox',
      title: 'Push items to the outbox',
      plain: 'Phone → hub only. Push extracted signal (a birthday, a charge, a link) — not raw SMS. Each item needs stable id, signal.* or action.* type, source, and data. Dedupes by id. You can stage source watermarks in the same call; they commit only after a successful encrypted batch write.',
      call: "await Outbox.push([{\n  id: 'sms:99', type: 'signal.link', source: 'sms',\n  data: { url: 'https://example.com', context: null },\n}], { watermarks: { sms: '99' } })",
      returns: '{ added, pending }',
      needs: 'Connect → Hub sync',
    },
    {
      id: 'outbox-attach',
      group: 'Outbox',
      title: 'Encrypt an attachment',
      plain: 'Encrypt a receipt image or other attachment under shelf-sync/up/attachments. Put the returned imageRef in a signal item. Input may be a data URL, bytes, text, or local file/content URI.',
      call: "const a = await Outbox.attach('rcpt:5b2c', imageDataUrl, { mime: 'image/jpeg' });\nawait Outbox.push([{ id: 'rcpt:5b2c', type: 'signal.receipt', source: 'camera', data: { imageRef: a.imageRef } }])",
      returns: '{ imageRef, path, bytes, mime }',
      needs: 'Connect → Hub sync',
    },
    {
      id: 'outbox-flush',
      group: 'Outbox',
      title: 'Flush the outbox to disk / LAN',
      plain: 'Encrypts a versioned envelope and writes a unique append-only batch under Documents/shelf-sync/up for Syncthing. Optionally POSTs if you add an outbox_lan connection. Runs on app open and after SMS wake when pending. Exact background timing is not guaranteed under Doze.',
      call: 'await Outbox.flush()\nawait Outbox.status()',
      returns: '{ ok, v, count, path, watermarks, … }',
      needs: 'installed app for file write; optional outbox_lan Connection for LAN POST',
    },
    {
      id: 'hub-digest',
      group: 'Outbox',
      title: 'Read the hub digest',
      plain: 'Decrypts down/digest-latest.json.enc and returns its digest. The last good value is cached for airplane mode and half-finished folder syncs.',
      call: 'const digest = await Hub.digest()',
      returns: '{ date, today, reading, junk, … } or null',
      needs: 'Connect → Hub sync; Syncthing down file',
    },
    {
      id: 'hub-snapshot',
      group: 'Outbox',
      title: 'Read the money snapshot',
      plain: 'Decrypts down/snapshot-latest.json.enc and returns the redacted, aggregated snapshot. No account numbers or raw transactions belong in this file.',
      call: 'const snapshot = await Hub.snapshot()',
      returns: '{ netWorth, safeToSpend, flags, … } or null',
      needs: 'Connect → Hub sync; Syncthing down file',
    },
    {
      id: 'hub-refresh',
      group: 'Outbox',
      title: 'Refresh hub files and action acknowledgements',
      plain: 'Reads both latest down files. Hub.acks returns action results echoed by the hub so a tool can clear pending action UI.',
      call: 'await Hub.refresh()\nconst acks = await Hub.acks({ refresh: false })',
      returns: '{ digest, snapshot } status and acknowledgement array',
      needs: 'Connect → Hub sync',
    },
    {
      id: 'jobs-list',
      group: 'Jobs',
      title: 'List armed jobs',
      plain: 'See every job Shelf is holding — ids, next run times, last run, last error.',
      call: 'await Jobs.list()',
      returns: 'array of job objects',
      needs: '',
      try: async () => {
        const all = await Jobs.list();
        return all.length
          ? all.map(j => j.id + ' → ' + (j.nextRun ? new Date(j.nextRun).toLocaleString() : 'done')).join(' · ')
          : 'No jobs armed.';
      },
    },
    {
      id: 'jobs-run',
      group: 'Jobs',
      title: 'Run a job now',
      plain: 'Force one job to run immediately (all steps), then reschedule if it repeats.',
      call: "await Jobs.run('morning')",
      returns: '{ ok, nextRun } or { ok, removed } for a finished one-shot',
      needs: '',
    },
    {
      id: 'jobs-cancel',
      group: 'Jobs',
      title: 'Cancel a job',
      plain: 'Stops a scheduled job by id and removes it from Shelf\'s list.',
      call: "await Jobs.cancel('morning')",
      returns: 'nothing',
      needs: '',
      try: async () => {
        await Jobs.cancel('_manual_demo');
        return 'Cancelled _manual_demo (if it was armed).';
      },
    },
    {
      id: 'jobs-bg-register',
      group: 'Jobs',
      title: 'Register a headless background check',
      plain: 'When the tool must re-run its own logic (not fixed Jobs.arm steps), register a background task. Shelf wakes the My files HTML hidden with window.__shelfBackgroundMode === true. Interval floor is about 15 minutes. Pass tool as the My files name or id, or omit it when calling from that open tool. Does not change existing Jobs.arm entries.',
      call: "await Jobs.registerBackgroundTask({\n  id: 'weather-check',\n  intervalMinutes: 360,\n  tool: 'grove.html',\n})",
      returns: 'the registered task (includes nextRun)',
      needs: 'tool already saved under My files',
    },
    {
      id: 'jobs-bg-complete',
      group: 'Jobs',
      title: 'Finish a headless background check',
      plain: 'In the tool HTML, branch on __shelfBackgroundMode. Do Net.call / Store work, Phone.notify only when worth saying, then always call Jobs.backgroundCheckComplete() so Shelf tears down the hidden load. If you never call it, Shelf times out and tears down anyway.',
      call: "if (window.__shelfBackgroundMode) {\n  try {\n    /* check… */\n    await Phone.notify('Heads up', 'Something changed.');\n  } finally {\n    Jobs.backgroundCheckComplete();\n  }\n} else {\n  /* normal UI */\n}",
      returns: 'nothing',
      needs: '',
    },
    {
      id: 'jobs-bg-cancel',
      group: 'Jobs',
      title: 'Cancel a background task',
      plain: 'Stops a registerBackgroundTask schedule by id. Separate from Jobs.cancel (which only removes Jobs.arm entries).',
      call: "await Jobs.cancelBackgroundTask('weather-check')",
      returns: 'nothing',
      needs: '',
    },
    {
      id: 'jobs-limits',
      group: 'Jobs',
      title: 'Background limits',
      plain: 'Android will not keep your tool\'s WebView alive. Shelf uses a background runner (~15 minute floor) for Jobs.arm notify steps and to mark due background tasks; headless HTML wake + full Jobs.arm steps (store, net, …) catch up when Shelf opens or returns. Cross-tool bus.wake / wake uses the same headless path as one-shot tasks. Intervals shorter than about 15 minutes are raised to that floor. Tools never reach outside on their own — net still goes through Net.call and the audit log. Activity lines for headless wakes use kind jobs, action background — id and ok/fail only.',
      call: '/* automatic — open Shelf to catch up; bg tick ≈ notify + pendingWake */',
      returns: '',
      needs: '',
    },

    /* ---------- Inbox (inbound FCM) ---------- */
    {
      id: 'inbox-sub',
      group: 'Inbox',
      title: 'Subscribe to an inbound channel',
      plain: 'Shelf holds one FCM connection. Channels are secrets (like ntfy topics). A Pi or Cloud Function POSTs to shelf_fn /push or /ping; this phone gets a notification while Shelf is closed. Activity logs the receive (channel + size, not the body). Set up under Connect → Inbound first.',
      call: "await Inbox.subscribe('pi')",
      returns: '{ channel }',
      needs: 'Connect → Inbound: enable push, paste Shelf functions key',
    },
    {
      id: 'inbox-html',
      group: 'Inbox',
      title: 'Declare a channel in the HTML file',
      plain: 'For My files tools, put application/shelf-inbox in the HTML. When you add or update the file, Shelf tries to subscribe. Same fields as Inbox.subscribe.',
      call: '<script type="application/shelf-inbox">{ "channel": "pi", "notify": true }<\/script>',
      returns: 'channel subscribed on save in My files',
      needs: 'Connect → Inbound set up',
    },
    {
      id: 'inbox-recent',
      group: 'Inbox',
      title: 'Read recent inbound messages',
      plain: 'Short stash on the phone (bodies capped). Use when the tool opens after a ping.',
      call: "await Inbox.recent('pi', { limit: 20 })\nInbox.on(msg => { /* while open */ })",
      returns: 'array of { channel, kind, title, body, app, at }',
      needs: '',
    },
    {
      id: 'inbox-fn',
      group: 'Inbox',
      title: 'Call a Shelf Cloud Function',
      plain: 'Same door as any API: Net.call("shelf_fn", path, opts). Key is under Connect → Inbound / Advanced — never in the HTML. Add new functions in the repo functions/ folder; they wake phones via the shared push helper.',
      call: "await Net.call('shelf_fn', '/ping', {\n  body: { channel: 'pi', title: 'Check-in', body: 'from tool' },\n})",
      returns: 'parsed JSON from the function',
      needs: 'Keys.has("shelf_fn") / Connect → Inbound',
    },
  ];

  /** Full capability dump. Always append to every copyable packet — never filter by problem. */
  function capabilityAppendix(forLive) {
    const lines = ['', 'CAPABILITIES (from lib/manual.js — if missing here, it does not exist)', ''];
    const groups = ['Data', 'Phone', 'APIs', 'Keys', 'Accounts', 'Jobs', 'Outbox', 'Inbox', 'Bring data in', 'Limits'];
    const by = {};
    for (const g of groups) by[g] = [];
    for (const e of window.MANUAL || []) (by[e.group] || (by[e.group] = [])).push(e);
    for (const g of groups) {
      if (!by[g] || !by[g].length) continue;
      lines.push('## ' + g);
      for (const e of by[g]) {
        lines.push('');
        lines.push(e.title);
        lines.push(e.plain);
        let call = e.call;
        if (forLive) {
          call = call
            .replace(/\bPhone\./g, 'Shelf.')
            .replace(/\bJobs\.arm\b/g, 'Shelf.jobsArm')
            .replace(/\bJobs\.cancel\b/g, 'Shelf.jobsCancel')
            .replace(/\bJobs\.list\b/g, 'Shelf.jobsList')
            .replace(/\bJobs\.run\b/g, 'Shelf.jobsRun')
            .replace(/\bJobs\.registerBackgroundTask\b/g, 'Shelf.jobsRegisterBackgroundTask')
            .replace(/\bJobs\.cancelBackgroundTask\b/g, 'Shelf.jobsCancelBackgroundTask')
            .replace(/\bJobs\.backgroundCheckComplete\b/g, 'Shelf.jobsBackgroundCheckComplete')
            .replace(/\bJobs\.listBackgroundTasks\b/g, 'Shelf.jobsListBackgroundTasks')
            .replace(/\bOutbox\.push\b/g, 'Shelf.outboxPush')
            .replace(/\bOutbox\.attach\b/g, 'Shelf.outboxAttach')
            .replace(/\bOutbox\.flush\b/g, 'Shelf.outboxFlush')
            .replace(/\bOutbox\.status\b/g, 'Shelf.outboxStatus')
            .replace(/\bOutbox\.watermark\b/g, 'Shelf.outboxWatermark')
            .replace(/\bOutbox\.hasKey\b/g, 'Shelf.outboxStatus')
            .replace(/\bHub\.refresh\b/g, 'Shelf.hubRefresh')
            .replace(/\bHub\.digest\b/g, 'Shelf.hubDigest')
            .replace(/\bHub\.snapshot\b/g, 'Shelf.hubSnapshot')
            .replace(/\bHub\.acks\b/g, 'Shelf.hubAcks')
            .replace(/\bHub\.status\b/g, 'Shelf.hubStatus')
            .replace(/\bNet\.call\b/g, 'Shelf.net')
            .replace(/\bStore\.ns\(/g, 'Shelf.store(')
            .replace(/\bAccounts\.has\b/g, 'Shelf.accountsHas')
            .replace(/\bAccounts\.connect\b/g, 'Shelf.accountsConnect')
            .replace(/\bAccounts\.ensure\b/g, 'Shelf.accountsEnsure')
            .replace(/\bAccounts\.disconnect\b/g, 'Shelf.accountsDisconnect')
            .replace(/\bAccounts\.profile\b/g, 'Shelf.accountsProfile');
        }
        lines.push(call);
        if (e.returns) lines.push('Returns: ' + e.returns);
        if (e.needs) lines.push('Needs: ' + e.needs);
      }
      lines.push('');
    }
    return lines.join('\n');
  }

  /** Compact titles for the meta-LLM (mapping only). Full list is appended by Shelf after. */
  function compactManual() {
    const lines = [];
    for (const e of window.MANUAL || []) {
      lines.push('- [' + e.group + '] ' + e.title + (e.needs ? ' (needs: ' + e.needs + ')' : ''));
    }
    return lines.join('\n');
  }

  function responseProtocol(kind) {
    const buildLine =
      kind === 'live'
        ? 'Then implement the live-site changes (bridge + dual path). Prefer incorporating chosen upgrades unless a choice is truly blocking.'
        : kind === 'fix'
          ? 'Then rewrite the HTML file only. Prefer incorporating chosen upgrades unless a choice is truly blocking.'
          : 'Then build one self-contained HTML tool. Prefer incorporating chosen upgrades unless a choice is truly blocking.';
    return [
      'HOW YOU RESPOND (do this in order before you write code)',
      '1. Restate the user\'s problem in one plain sentence — what success looks like on the phone.',
      '2. Shelf offer for this problem — name concrete doors from the CAPABILITIES appendix below that solve it. Do not invent APIs.',
      '3. Pitfalls to design around now — Guard/fetch hangs, keys never in HTML, background cannot keep a WebView, requireDoor/Reach, live vs My files mix-ups, CORS only on laptop, etc. Anticipate; do not wait for the hang.',
      '4. Options the user may not have asked for — 2–4 concrete upgrades that fit the same problem (notify, Jobs, share-in, pinHome, db.report, Bus, Inbox, OCR, …). Say which you include vs skip and why. Do not pad with unrelated powers.',
      '5. ' + buildLine,
      'The full CAPABILITIES list below is always in force — use it; highlighting relevant doors does not remove the rest.',
    ].join('\n');
  }

  function hardRulesHtml() {
    return [
      'KIND: HTML FILE TOOL (My files → Add a tool / Pick from GitHub / Add from link).',
      'One self-contained .html file. Do NOT add it to SHELL_SCREENS or www/apps/.',
      '',
      'HARD RULES',
      '1. Classic scripts only — no modules, no npm, no CDN, no framework.',
      '2. Every path relative; never start with "/".',
      '3. Do NOT re-load store/phone/net/jobs/inbox/bus — Shelf injects window.Shelf plus Store, Phone, Net, Bus, Jobs, Outbox, Hub, Inbox, Incoming, Keys, Accounts, Audit, SERVICES, Connections, guard, and shell.css.',
      '4. One Store namespace: const db = Store.ns(\'<name>\'); call db.report() when useful.',
      '5. Outside world: ONLY Net.call(service, path, opts). Never fetch / XHR / WebSocket. Guard may hang with no error in a loaded tool — that is design.',
      '6. Never put an API key or OAuth token in the code. Name a service; Net attaches it.',
      '7. Device powers: Phone.* (full surface). window.Shelf on HTML tools is a thin helper — not a second permission system. Gate on Phone.isNative when useful.',
      '8. Background — cannot keep a WebView alive: Jobs.arm / application/shelf-job; Jobs.registerBackgroundTask + __shelfBackgroundMode + backgroundCheckComplete; opt-in bus.wake / wake → __shelfWake. No setInterval / service workers after leave.',
      '9. Optional blocks: application/shelf-share, shelf-source, shelf-need, shelf-inbox, shelf-manifest, shelf-job.',
      '10. Permissions = doors under Connect → Phone (Ask) or Connect → Reach (Enable). Hard doors: requireDoor / allow. Cloud mail/GitHub = Connect sign-in. AI keys = Connect → Advanced.',
      '11. New host → application/shelf-need in the HTML (never Connections.add from the tool). Unknown host without shelf-need → STOP.',
      '',
      'APIs: prefer built-in Net.call(\'weather\'|\'pubmed\'|…). Cross-tool: shelf-manifest + Store.publish/shared + Bus. Grove-style: registerBackgroundTask + maybe Phone.notify in __shelfBackgroundMode.',
    ].join('\n');
  }

  function hardRulesLive() {
    return [
      'KIND: LIVE HOSTED WEBPAGE — NOT a Shelf HTML file tool.',
      'Do NOT follow the HTML-file rules that ban CDN / Firebase SDK / fetch to your own backend.',
      '',
      'BRIDGE (required for phone powers)',
      '1. Serve www/vendor/shelf-bridge.js at /shelf-bridge.js; load it BEFORE app scripts.',
      '2. const info = await Shelf.ready(); if (info.embedded) { /* Shelf.* */ } else { /* browser */ }',
      '3. Never assume window.Phone / Store / Net — only window.Shelf when the bridge is loaded.',
      '3b. Live sites are default-deny: before using anything beyond notify/copy/share/speak/store, await Shelf.request([group]) (phone, net, accounts, jobs, sync, fs, shared, power) and handle a refusal.',
      '',
      'NOTIFICATIONS: if embedded, Shelf.notify / remind / jobsArm notify steps. Add a Test control when embedded.',
      'DATA: multi-user → Firebase; phone-local → Shelf.store. Store.update cannot cross the bridge.',
      'bus.wake / shelf-manifest / headless HTML re-eval are My files features, not live-site bridge doors.',
      'Google in iframe: no popup/redirect — Shelf.authCredential(\'google\') → Firebase signInWithCredential.',
      'Permissions: Connect → Phone / Reach on the phone; Shelf.requireDoor / allow when embedded.',
    ].join('\n');
  }

  function hardRulesFix() {
    return [
      'KIND: FIX HANG — Shelf HTML FILE tool (My files), not a live website.',
      '',
      'HARD RULES',
      'Never fetch()/XHR/WebSocket. Only Net.call(). If fetch hangs or says Blocked — that is Guard, not Capacitor/CORS/Android.',
      'Do NOT edit capacitor.config.json, AndroidManifest, CSP, or network_security_config.',
      'Globals are already injected — do not re-load them. Never put keys/tokens in code.',
      'Unknown host → application/shelf-need (or Connect → Connections). Do not Connections.add from the tool.',
      'Change nothing outside the HTML file.',
    ].join('\n');
  }

  function withAppendix(body, forLive) {
    return body + '\n' + capabilityAppendix(!!forLive);
  }

  function kindMeta(kind) {
    if (kind === 'live') {
      return {
        label: 'LIVE WEBSITE',
        forLive: true,
        artifact: 'builder instructions for changing a hosted site (bridge + dual path) — NOT My files HTML rules',
      };
    }
    if (kind === 'fix') {
      return {
        label: 'FIX HANG (HTML file tool)',
        forLive: false,
        artifact: 'builder instructions to rewrite one My files HTML file (Guard/Net.call) — change nothing else',
      };
    }
    return {
      label: 'HTML FILE TOOL',
      forLive: false,
      artifact: 'builder instructions for one self-contained My files .html file',
    };
  }

  function metaSystem(kind) {
    const k = kindMeta(kind);
    return [
      'You are a Shelf prompt engineer on the phone. You do NOT write the HTML tool or hosted site code.',
      'You review the user\'s problem and write a well thought-through PLAN plus BUILDER INSTRUCTIONS',
      'that the user will copy into Cursor, Claude, ChatGPT, or another AI that WILL build the artifact.',
      '',
      'KIND for this request: ' + k.label + '.',
      'Your builder instructions must target: ' + k.artifact + '.',
      '',
      'Output plain text with exactly these sections (use these headings):',
      '## PLAN',
      '1. Restate the problem (one sentence — success on the phone).',
      '2. Shelf offer — which real doors solve it (cite titles from the capability index below; do not invent APIs).',
      '3. Pitfalls to design around now (Shelf-specific).',
      '4. Options the user may not have asked for (2–4); mark include vs skip and why.',
      '## BUILDER_PROMPT',
      'A paste-ready brief for the external builder AI: include HOW YOU RESPOND (restate → map doors → pitfalls → options → then build),',
      'the hard rules for this KIND, the chosen doors and upgrades, and end with:',
      '"Build / implement / rewrite for: <the problem>."',
      'Tell the builder that a full CAPABILITIES appendix will follow below this text — they must treat every listed capability as available and must not invent APIs.',
      'Do NOT reproduce the full capability encyclopedia yourself. Do NOT write HTML.',
      '',
      'Capability index (titles only — full docs are appended by Shelf after your reply):',
      compactManual(),
    ].join('\n');
  }

  async function pickAiService() {
    const order = ['gemini', 'openai', 'anthropic'];
    for (const id of order) {
      if (window.Keys && (await Keys.has(id))) return id;
    }
    return null;
  }

  async function callMetaLlm(service, system, user) {
    if (service === 'gemini') {
      const r = await Net.call('gemini', '/models/gemini-3.5-flash:generateContent', {
        method: 'POST',
        body: {
          contents: [{ role: 'user', parts: [{ text: system + '\n\n---\n\n' + user }] }],
        },
      });
      const parts = r.candidates?.[0]?.content?.parts || [];
      return parts.map(p => p.text || '').join('').trim();
    }
    if (service === 'openai') {
      const r = await Net.call('openai', '/chat/completions', {
        body: {
          model: 'gpt-4o-mini',
          messages: [
            { role: 'system', content: system },
            { role: 'user', content: user },
          ],
        },
      });
      return (r.choices?.[0]?.message?.content || '').trim();
    }
    if (service === 'anthropic') {
      const r = await Net.call('anthropic', '/messages', {
        body: {
          model: 'claude-sonnet-4-20250514',
          max_tokens: 4096,
          system,
          messages: [{ role: 'user', content: user }],
        },
      });
      return (r.content || []).map(c => c.text || '').join('').trim();
    }
    throw new Error('Unknown AI service: ' + service);
  }

  /**
   * Static Copy rules + optional Write prompt (draft).
   * Keep in sync with www/AGENTS.md "prompts to paste".
   * Every copyable string always includes the full capabilityAppendix.
   */
  window.SHELF_AI = {
    capabilityAppendix,
    compactManual,
    pickAiService,

    htmlTool() {
      return withAppendix(
        [
          'This is Shelf: a Capacitor Android shell that lends phone powers to small HTML tools.',
          'Read www/AGENTS.md and follow it exactly. Capabilities are listed in www/lib/manual.js — if it is not there, it does not exist.',
          '',
          responseProtocol('html'),
          '',
          hardRulesHtml(),
          '',
          'Build one self-contained HTML tool that does: <what I want>.',
          'Use shell.css classes when you can. Keep the first screen simple: one job, clear buttons, readable errors.',
        ].join('\n'),
        false,
      );
    },

    liveWebsite() {
      return withAppendix(
        [
          'This website must work TWO ways: (1) normal browser with its own cloud (Firebase Auth/Firestore/CDN is fine),',
          '(2) inside Shelf via My files → Open live site, with phone powers (notifications, etc.).',
          '',
          responseProtocol('live'),
          '',
          hardRulesLive(),
          '',
          'Implement: <what I want>, with notifications when embedded.',
          'Deploy notes + a short phone test checklist.',
        ].join('\n'),
        true,
      );
    },

    fixHang() {
      return withAppendix(
        [
          'This is a Shelf HTML FILE tool (My files), not a live website.',
          'Read www/AGENTS.md if you have it.',
          '',
          responseProtocol('fix'),
          '',
          hardRulesFix(),
          '',
          'Rewrite my tool to follow this. Change nothing outside the HTML file.',
          'Problem / broken behavior: <what I want>.',
        ].join('\n'),
        false,
      );
    },

    /**
     * Draft a tailored plan + builder prompt. Does not generate HTML.
     * Appends the full capability appendix (Shelf-owned — not the LLM).
     * @param {{ kind: 'html'|'live'|'fix', problem: string }} opts
     * @returns {Promise<{ service: string, text: string, plan: string, builder: string }>}
     */
    async draft(opts) {
      const kind = (opts && opts.kind) || 'html';
      const problem = ((opts && opts.problem) || '').trim();
      if (!problem) throw new Error('Describe the problem you want the tool to solve.');

      const service = await pickAiService();
      if (!service) {
        throw new Error('Add a Gemini, OpenAI, or Claude key under Connect → Advanced to write a tailored prompt.');
      }
      if (!window.Net) throw new Error('Net is not available.');

      const k = kindMeta(kind);
      const system = metaSystem(kind);
      const user = [
        'User problem:',
        problem,
        '',
        'Base hard rules for this kind (embed the substance in BUILDER_PROMPT):',
        kind === 'live' ? hardRulesLive() : kind === 'fix' ? hardRulesFix() : hardRulesHtml(),
      ].join('\n');

      const raw = await callMetaLlm(service, system, user);
      if (!raw) throw new Error('The AI returned an empty reply. Try again.');

      let plan = raw;
      let builder = raw;
      const split = raw.split(/##\s*BUILDER_PROMPT\b/i);
      if (split.length >= 2) {
        plan = split[0].replace(/^##\s*PLAN\b/i, '').trim();
        builder = split.slice(1).join('## BUILDER_PROMPT').trim();
      }

      const packet = [
        '## PLAN',
        plan,
        '',
        '## BUILDER_PROMPT',
        '(Copy everything from here through the end of CAPABILITIES into your builder AI.)',
        '',
        builder,
        '',
        '---',
        'The following CAPABILITIES list is complete and authoritative. The builder AI must use it in full.',
        capabilityAppendix(k.forLive),
      ].join('\n');

      return { service, text: packet, plan, builder };
    },
  };
})();
