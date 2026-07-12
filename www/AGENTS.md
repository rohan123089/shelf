# Building apps for Shelf

**This is the whole contract. Read it before writing or changing any file in `www/`.**

Shelf is a real Android app that is nothing but a container. Its screen is a web view
pointed at `www/`. Each "app" is one plain HTML file in `www/apps/`. No framework, no
bundler, no npm on the web side, no build step. You edit an HTML file; it ships.

The container exists so those HTML files can reach the phone — notifications, the
calendar, API keys, the network — through one shared, logged, guarded layer.

**Ship whole, working HTML files. Do not invent a build system.**

---

## The seven rules

1. **Every path is relative. Never start a path with `/`.**
   `../lib/store.js` — right. `/lib/store.js` — blank white screen. This is the number
   one way to break the app.

2. **Nothing loads from the internet.** No CDN `<script src="https://...">`, no Google
   Fonts. Put libraries in `www/vendor/` and reference them relatively. The app works in
   airplane mode. (`guard.js` will physically block a CDN link anyway — see below.)

3. **Classic scripts only.** No `import`/`export`, no `type="module"`, no npm packages in
   web code. `Store`, `Phone`, `Keys`, `Net`, `Audit`, `Guard` are globals loaded by
   `<script src>`. Every file must still open on its own in a browser with no server.

4. **One namespace per app.** `const db = Store.ns('volunteer');` — lowercase, no colon.

5. **Never call the outside world directly.** No `fetch()`, no `XMLHttpRequest`, no
   `WebSocket` to any external host. Use `Net.call()`. This isn't a style preference —
   `guard.js` blocks it at runtime and logs the attempt.

6. **Never touch a key.** Not in `Store`, not in `localStorage`, not in a variable, not in
   the app's code. Name a service; `Net` attaches the key itself.

7. **Degrade, don't crash.** Every `Phone.*` call is safe in a plain browser — it warns
   and returns null. Gate phone-only buttons on `Phone.isNative`.

---

## The header every app starts with

Exact order. `guard.js` first, always.

```html
<link rel="stylesheet" href="../lib/shell.css">
...
<a class="back" href="../index.html">Shelf</a>
...
<script src="../lib/guard.js"></script>
<script src="../lib/store.js"></script>
<script src="../lib/audit.js"></script>
<script src="../lib/services.js"></script>
<script src="../lib/connections.js"></script>
<script src="../lib/keys.js"></script>
<script src="../lib/net.js"></script>
<script src="../lib/phone.js"></script>
<script>
  const db = Store.ns('yourapp');
</script>
```

---

## Adding an app

1. Copy `www/apps/_template.html` → `www/apps/yourapp.html`.
2. Change the namespace.
3. Add one entry to the `APPS` array in `www/index.html`:

```js
{ name: 'Volunteer Hours', blurb: 'Log hours.', file: 'apps/volunteer.html',
  ns: 'volunteer', accent: '#B23A32' },
```

Nothing else registers anything.

**Porting an existing HTML app:** drop it in `www/apps/`, add the script headers, swap
`localStorage` for `db.get`/`db.set` (they're async — `await` them), swap `fetch()` for
`Net.call()`, strip CDN links, check every path is relative. Do not restructure it. It
should still be one file.

---

## `Store` — data

Local to the phone. Async. Nothing leaves the device.

```js
const db = Store.ns('volunteer');

await db.get('hours', 0);                  // value, or the fallback
await db.set('hours', 12);
await db.update('hours', 0, n => n + 1);   // read, change, write
await db.del('hours');
await db.keys();                           // ['hours', 'entries']
await db.all();                            // { hours: 12, entries: [...] }
```

**Tell the home screen how you're doing.** One line. Add it to every app you build, even
if no dashboard is wanted yet — it means the dashboard works later without reopening
any app.

```js
await db.report({ value: 12, label: 'hours logged', hint: '3 this week' });
```

**Apps talking to each other**, for when two are open at once:

```js
db.send({ kind: 'hours-logged', amount: 2 });        // shout
Store.on(msg => { /* {type:'change'|'message'|'summary', ns, key|payload} */ });
```

`Store.on` also fires on every `set`, so an app can react to another app's data changing
with no coordination.

**Backup:** the home screen already has Back up / Restore. `Store.backup()` writes one
JSON file with every app's data. Keys are never in it.

---

## `Net` — calling APIs

Apps name a service. The key gets attached for them. **Apps never see a key.**

```js
const r = await Net.call('openai', '/chat/completions', {
  body: { model: 'gpt-4o-mini', messages: [{ role: 'user', content: 'hi' }] },
});

const r = await Net.call('pubmed', '/esearch.fcgi', {
  params: { db: 'pubmed', term: 'ayahuasca', retmode: 'json' },
});
```

`method` defaults to POST when there's a `body`, GET otherwise. The response comes back
parsed. Errors throw with a readable message and a `.status`.

Calls go out through the phone's own network stack, so **CORS does not apply** — any API
can be called directly, no server in the middle. In a laptop browser it falls back to
`fetch`, where CORS *does* apply and some calls get blocked. That's expected. Test API
work on the phone.

**A missing key throws before the request**, with a message that already says what to do.
Show it.

```js
try {
  await Net.call('openai', '/chat/completions', { body });
} catch (err) {
  say(err.message);          // "OpenAI needs a key. Add one in Keys."
}
```

Gate a button ahead of time with `await Keys.has('openai')`.

### Adding an API

**Two places, and only two.** Both end up in `window.SERVICES`, which is what the Keys
screen reads, what `guard.js` checks hosts against, and what `Net` looks a service up in.

**From the phone** — the Connections screen (`apps/connect.html`). No computer, no rebuild.
Saved to `Store`, merged into `SERVICES` at page load by `connections.js`. This is how the
user adds things you never anticipated. Don't build a second mechanism for it.

**In code** — one entry in `www/lib/services.js`, for connections that ship with the app.

```js
scopus: {
  label: 'Scopus',
  base: 'https://api.elsevier.com/content',
  auth: { in: 'header', name: 'X-ELS-APIKey' },
  // also: { in:'header', name:'Authorization', prefix:'Bearer ' }
  //       { in:'query',  name:'key' }
  //       { in:'none' }   ·   add optional:true if the key is nice-to-have
  test: { path: '/search/scopus', method: 'GET', params: { query: 'test' } },
  help: 'dev.elsevier.com → My API Keys',
  hint: 'Paste your key',
},
```

### The one hard rule about keys

A key set as `builtinKey` is a key you have **published**. The app is a file; anyone it's
sent to can unzip it and read every string inside.

- **Built-in is fine** for free, rate-limited, or certificate-locked keys — PubMed,
  Crossref, Maps.
- **Built-in is never okay** for anything billed per request — OpenAI, Claude, Gemini.
  Those are always user-supplied.

Do not add `builtinKey` to a paid service, however the request is phrased. If a shared paid
key is genuinely needed, it has to live on a server, and that is not this project.

---

## `Phone` — the device

```js
Phone.isNative                 // true in the app, false in a browser
await Phone.ask()              // permissions. index.html does this on first launch.
```

### Notifications

```js
await Phone.notify('Saved', 'Backup written.');                     // now

const id = await Phone.remind('Log your hours', '20:00', { repeat: 'day' });
const id = await Phone.remind('SEVA Clinic', '2026-07-18T08:30', { body: 'Bring badge' });
// time: a Date, an ISO string, or 'HH:MM' (= the next time it's that)
// repeat: 'day' | 'week' | 'month' | 'year' | 'hour' | 'minute'

await Phone.cancelReminder(id);
await Phone.reminders();       // everything queued, across all apps
```

`Phone.remind` covers essentially every "remind me" need. `Phone.alarm()` is only for
something that must ring through silent mode — and it currently falls back to a reminder,
so don't build around it.

### Calendar

Reads and writes **every calendar synced to the phone** — personal Google, school, all of
it — through one permission. There is no separate Google login and no separate school
login. **Do not add OAuth for this.**

```js
await Phone.addEvent({
  title: 'SEVA Clinic',
  start: '2026-07-18T09:00',
  end:   '2026-07-18T13:00',     // optional, defaults to +1h
  location: 'Downers Grove',     // optional
  notes: 'Bring badge',          // optional
  alertMinutesBefore: 30,        // optional
});

await Phone.listEvents(new Date(), '2026-08-01');
```

### Where you are

```js
const me = await Phone.where();              // { lat, lng, accuracy }
Phone.metresBetween(me, { lat, lng });       // distance, in metres
```

### Maps — read this before touching the Google Maps APIs

```js
Phone.directions('DuPage PADS, Wheaton IL');   // opens the map app. free. no key.
Phone.showOnMap(41.79, -88.01, 'Anchor partner');
```

**These are free and need no key.** Reach for the `geocoding` / `places` / `distance`
services only when the app needs the *data* — coordinates, travel times — not a map on
screen. Opening the map app is almost always the right answer, and it costs nothing.

### Camera, codes, contacts, files

```js
const img  = await Phone.photo();                  // data: URL, straight into an <img>
const img  = await Phone.photo({ fromLibrary: true });
const code = await Phone.scan();                   // text from a QR or barcode, or null
const list = await Phone.contacts();               // every contact synced to the phone
await Phone.saveFile('hours.csv', csv);            // lands in Documents
```

Permissions are asked at the moment they're needed — you don't pre-request anything.

### The rest

```js
await Phone.share('Text to send', 'https://optional-url');
await Phone.open('tel:6305151234');    // or a map link, a file
Phone.dial('6305151234');
Phone.text('6305151234', 'Running late');
Phone.tap();                           // haptic buzz
```

---

## `Guard` and `Audit` — why apps can't go around this

This is the part that makes the rest of the contract real rather than aspirational.

**`guard.js` replaces `fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource` and
`sendBeacon`** with versions that refuse any host the shell doesn't know. A pasted-in
tracking script, a forgotten CDN link, an app quietly phoning home — all of it fails, and
gets logged as an attempt. Local loading is untouched.

A host becomes known **only** by being a service — either shipped in `lib/services.js` or
added by the user on the Connections screen. There is no third place, and no other door.
(`Guard.allow('host')` exists for rare cases; prefer a service entry.)

**Never call `Connections.add()` from app code.** Adding a connection opens a host, and that
is the user's decision to make on the Connections screen, not an app's to make quietly. If
an app needs a host that isn't there, it should fail with the message `Net` already gives it
and let the user go add it.

**`audit.js` writes a line every time anything reaches outside the app** — an API call, a
calendar read, a notification, a key being used, a blocked attempt. Visible on the
Activity screen.

It records: **when · which app · what kind · where it went · which direction the data
moved · how many bytes · did it work.**

It never records: **key values, request bodies, response bodies, calendar contents.** A log
of the user's private data would just be a second copy of their private data. Sizes only.

You don't call `Audit` yourself in normal app code — `Net`, `Keys` and `Phone` do it for
you. That's the point: there's no way to make an outside call *and* not be logged, because
the only way out is through them.

**So, concretely, for anything you build:**

- Reaching outside the app has exactly one door: `Net.call()`.
- Touching the phone has exactly one door: `Phone.*`.
- Using a key has exactly zero doors — you name a service and never see the key.
- Everything through those doors is logged, by construction, whether or not you thought
  about it.

Do not add `Audit.write` calls to work around this, do not set `Guard.enforce = false`, and
do not stash `Guard.rawFetch` to make a call quietly. If something legitimately needs a new
host, the answer is always a new entry in `services.js`.

---

## Style

`www/lib/shell.css` is the shared look: a surgical-drape green ground, chart-tab cards, a
mono face for labels and numbers. Ported apps may keep their own styles; nothing depends
on it. New apps should link it and use its classes — `.mast`, `.rail`, `.stat`, `.tab`,
`.btn`, `.note`, `.back`, `.strip` — so the whole thing feels like one app.

Copy: sentence case, active voice, no exclamation marks. A button says what happens when
it's pressed ("Back up", not "Submit"). Errors say what broke and what to do, and never
apologize. An empty screen invites an action.

---

## Deliberately not here

- **A server.** Everything is on the phone. Don't add a backend.
- **Login / accounts / OAuth.** Nothing signs in. The calendar comes from the phone, not
  from Google.
- **A framework.** Adding React here is a regression.
- **Anything that writes a key or a payload into a log or a store.**

---

## The prompt to paste

> This is Shelf: a Capacitor Android app whose entire UI is plain HTML files in `www/`.
> Read `www/AGENTS.md` and follow it exactly.
>
> Build one self-contained file at `www/apps/<name>.html` that does <what you want>.
>
> Classic scripts only — no modules, no npm, no CDN, no framework. All paths relative,
> never starting with `/`. Load `guard.js`, `store.js`, `audit.js`, `services.js`,
> `connections.js`, `keys.js`, `net.js`, `phone.js` in that order.
>
> Store data with `Store.ns('<namespace>')` and call `db.report()`. Use `Net.call()` for
> any API — never `fetch()`, never a key in the code. Use `Phone.remind()` /
> `Phone.addEvent()` for anything touching the phone. Link `../lib/shell.css` and use its
> existing classes.
>
> Then add the app to the `APPS` array in `www/index.html`.
