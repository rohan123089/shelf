# Building tools for Shelf

**This is the whole contract. Read it before writing or changing any file in `www/`.**

## What Shelf is

Shelf is a **shell**, not a product. The person using it writes small HTML tools
constantly — that is their habit, and it works. The only thing those tools cannot do
on their own is act like real software: notify, know where they are, write to the
calendar, hold a key, call an API. Shelf lends them those powers and gets out of the
way.

The shell is plumbing. **The tools are the point.** The measure of this project is one
number: how many seconds pass between "I wrote an HTML file" and "it's running on my
phone with real powers." Every decision serves that number.

No framework, no bundler, no npm on the web side. You edit an HTML file; you load it
on the phone. Rebuild only when the shell itself changes.

**Capabilities live in one place:** [`lib/manual.js`](lib/manual.js) (`window.MANUAL`).
The on-phone screen **What tools can do** renders from it (plain words, For an AI, cheat
sheet). If you add a capability to `Phone` / `Net` / `Store` / `Bus` / `Jobs`, add a `MANUAL`
entry in the **same commit**. If it isn't in `MANUAL`, it doesn't exist.

---

## What does NOT go in the shell

The shell may contain only plumbing and the screens that operate it:

`lib/` — store, bus, phone, net, keys, accounts, guard, audit, connections, services, manual, jobs, outbox, hub, inbox, bridge, shell.css
`apps/` — loader, run, run-hosted, manual, keys, accounts, setup, connect, activity
`vendor/shelf-bridge.js` — guest script for **live websites** (copy into the hosted project)
`functions/` — Shelf Firebase Cloud Functions (shared FCM wake + HTTPS for `shelf_fn`)

Do **not** put in the shell:

- Anything that does a **job for the user** (tracks hours, reads papers, plans a day)
- Anything one person would want and another would not
- Anything that could be a **loaded file** instead

**Default:** if you are asked to add a feature, the answer is a loaded tool — unless the
shell physically cannot express it (a new phone capability, a new guard rule, a new
shell screen that operates the plumbing). Worked examples belong in `examples/`, not in
`www/apps/`.

---

## The eight rules

1. **Every path is relative. Never start a path with `/`.**
   `../lib/store.js` — right. `/lib/store.js` — blank white screen. This is the number
   one way to break the shell.

2. **Nothing loads from the internet.** No CDN `<script src="https://...">`, no Google
   Fonts. Put libraries in `www/vendor/` and reference them relatively. The shell works in
   airplane mode. (`guard.js` will physically block a CDN link anyway — see below.)

3. **Classic scripts only.** No `import`/`export`, no `type="module"`, no npm packages in
   web code. `Store`, `Phone`, `Keys`, `Net`, `Jobs`, `Audit`, `Guard` are globals loaded by
   `<script src>` (or injected by the loader for a loaded tool). Every file must still
   open on its own in a browser with no server when it carries its own script tags.

4. **One namespace per tool.** `const db = Store.ns('volunteer');` — lowercase, no colon.

5. **Never call the outside world directly.** No `fetch()`, no `XMLHttpRequest`, no
   `WebSocket` to any external host. Use `Net.call()`. This isn't a style preference —
   `guard.js` blocks it at runtime and logs the attempt.

6. **Never touch a key or OAuth token.** Not in `Store`, not in `localStorage`, not in a
   variable, not in the tool's code. Name a service; `Net` attaches the key or account
   token itself.

7. **Degrade, don't crash.** Every `Phone.*` call is safe in a plain browser — it warns
   and returns null. Gate phone-only buttons on `Phone.isNative`.

8. **Background work is declared, not kept alive.** Tools cannot run JS after the user
   leaves. Put what + when in the HTML (`application/shelf-job` or `Jobs.arm`), or
   register a headless re-eval with `Jobs.registerBackgroundTask` (tool HTML runs with
   `__shelfBackgroundMode` — mainly when Shelf is open/returns; OS tick marks pendingWake).
   Opt-in cross-tool: manifest `bus.wake` / `wake` → `__shelfWake` on publish. Never rely
   on `setInterval` / service workers in a loaded tool. Inbound wake from outside uses
   `Inbox` / FCM — not a tool WebView.

---

## The header a local file starts with

Exact order. `guard.js` first, always. Use this when opening an HTML file under `www/`
directly. **Loaded tools skip this** — the runner injects the globals and guard.

```html
<link rel="stylesheet" href="../lib/shell.css">
...
<a class="back" href="../index.html">Shelf</a>
...
<script src="../lib/guard.js"></script>
<script src="../lib/store.js"></script>
<script src="../lib/bus.js"></script>
<script src="../lib/audit.js"></script>
<script src="../lib/services.js"></script>
<script src="../lib/connections.js"></script>
<script src="../lib/keys.js"></script>
<script src="../lib/accounts.js"></script>
<script src="../lib/net.js"></script>
<script src="../lib/phone.js"></script>
<script src="../lib/jobs.js"></script>
<script src="../lib/outbox.js"></script>
<script src="../lib/hub.js"></script>
<script>
  const db = Store.ns('yourtool');
</script>
```

---

## Adding a tool

1. Write one HTML file (start from `examples/counter.html` if you want a skeleton).
2. On the phone: **My files** → add the file (or paste the HTML).
3. Open it. Edit, add again when you want a new version.

That is the whole loop. Do **not** add a line to `SHELL_SCREENS` in `index.html`. That
list is the shell's controls and it is closed.

**Porting an existing HTML page:** swap `localStorage` for `db.get`/`db.set` (they're
async — `await` them), swap `fetch()` for `Net.call()`, strip CDN links, check every path
is relative. Do not restructure it. Load it through My files.

**Automatic / background work in a loaded HTML tool:** do not try to keep a timer alive
after the user leaves. Put a `<script type="application/shelf-job">` JSON block in the
file (or call `Jobs.arm` when the tool runs). Shelf arms it on My files save and runs the
steps later. See **Jobs** below and `examples/jobs-ping.html`.

---

## Loaded tools (after install)

**My files** (`apps/loader.html`) saves HTML in `Store.ns('_apps')`. **Run**
(`apps/run.html`) opens one in a same-origin `iframe` with `srcdoc`.

Before the tool's HTML, the runner injects, in order: a **sealed** shim from
`ToolAPI` (Store without `_` namespaces, `Store.publish`/`shared`, `Bus`,
`Net.call`/`test` only — no `raw`,
`Keys.has` only — no `get`, Accounts.has only, read-only Connections, no
`Guard.rawFetch`); then `guard.js` inside the iframe (which does **not** expose
`rawFetch` when `__app` is `file:…`); then a strict CSP; then `shell.css` plus a
full-bleed override; then the file. While the tool is open the parent window is
also sealed (`ToolAPI.lockParent`) so `parent.Keys.get` cannot steal vaulted
secrets. Do not re-load `store.js` / `phone.js` / `net.js` in the iframe —
Capacitor's plugin bridge only exists on the parent.

**Preferred tool API:** loaded tools also receive `window.Shelf`, a nested facade
over the same `Phone` / `Outbox` / `Hub` plumbing. Use `Shelf.contacts.list()`,
`Shelf.sms.query()`, `Shelf.camera.capture()`, `Shelf.ocr.recognize()`,
`Shelf.fs.read/write`, `Shelf.outbox.push()`, `Shelf.sync.flush()`,
`Shelf.notify()`, and `Shelf.schedule.daily()`. Existing globals remain supported.
`Shelf.secure.get/set/delete` deliberately reject: returning a token would put a
secret in the WebView. Configure service tokens under Connect and call `Net.call`;
configure the hub key under Connect → Hub sync.

**Getting back out.** A tool owns the whole screen, so the runner keeps one piece of
chrome: a hairline grab bar at the top edge that fades until you look for it. Tap it and
a small pill offers **← Shelf** (on a live site, also **Browser** and **Google**); the
pill closes itself. Android's back button leaves the tool too — the runner claims it with
`window.__shelfBack`, because the tool's own navigations pile up in the window's history
and plain back would walk through them instead of leaving. A loaded tool does **not** need
its own back link.

Adding a file with the **same name** replaces the existing tool in place (same id). Use
**Update** on a row, or **Add or update**, so you do not collect duplicates.

**Pick from GitHub** (My files) lists repos after Connect → Sign in with GitHub, then
pulls one HTML file via the `github` service. Public repos need no sign-in; private ones
need Sign in with GitHub (or a baked update token). Tools may call `Incoming.pullGithub(…)` or
`Incoming.pullSource(…)` for GitHub sources only — there is no `pullHttp` for tools, since it
would be a side door around `Net.call`. Never `fetch()`. URL paste remains as a collapsed fallback.

**Open live site** (My files) embeds a real https app (Firebase Hosting, etc.) in an
iframe. The site keeps its own cloud (Firebase SDK works). Shelf powers reach it through
a **postMessage bridge**: copy [`vendor/shelf-bridge.js`](vendor/shelf-bridge.js) into the
hosted project, then `await Shelf.notify(…)`, `Shelf.store('ns')`, `Shelf.net(…)`, etc.
Only that site’s origin may call the bridge. Browser visitors without Shelf still use the
same URL; `Shelf.isEmbedded` is false and the site runs normally.

**Live sites are default-deny.** With no approval a site gets only the `basic` group:
notify, tap, copy, share, online, device, speak, directions, showOnMap, and its own
private `Shelf.store(ns)` (silently prefixed `site-<host>-<hash>-` so it can never see
shell data or another site's). Everything else needs the user to approve a group:

| Group | Opens |
|---|---|
| `phone` | camera, scan, location, contacts, messages, calendar, reminders, alarms, files you pick, open/dial/text |
| `power` | overlays, app-launch blocking, notification muting, usage stats, grayscale |
| `net` | `Net.call` through your connected services |
| `accounts` | `Shelf.authCredential`, connect/disconnect |
| `jobs` | background jobs |
| `sync` | outbox, hub, inbox |
| `fs` | `Phone.fs` inside its own `sites/<host>-<hash>/` folder (DATA/CACHE only, no `..`) |
| `shared` | `Store.publish` / `Store.shared` / Bus |

The site asks with `await Shelf.request(['net'])` (resolves with what is now granted;
`Shelf.grants()` lists it). The user sees a plain prompt. Grants are stored on the site's
entry in My files and reset if the site is removed and re-added or its address changes.
Consent only: the site's own page still runs in an iframe next to Shelf's, so approve groups
only for sites you trust.

**Revoking:** Connect → Safety → *What tools and sites may do* lists every tool power and every
site group you approved, each with Revoke (and Revoke all). Backed by the shell-only
`Store.revokePower` / `Store.revokeAllPowers` / `Incoming.revokeHostedGrant`, which are not on
the tool seal. A revoked power is refused on the tool's next call.

**Google sign-in on a live site:** popup/redirect Google login does **not** work in the
iframe (Google blocks it). For a site **you did not build**, use **Open in browser** —
Shelf cannot rewrite someone else’s login. For a site **you build**, sign in once under
Connect / the top-edge bar, then call `Shelf.authCredential('google')` and finish Firebase with
`signInWithCredential`. See [`examples/HOSTED-SITES.md`](../examples/HOSTED-SITES.md).

**Add from link** (My files) pulls a hosted **https** HTML page into My files and runs it
like any other tool (same-origin `srcdoc`). Prefer that for single-file Shelf tools; use
**Open live site** when the app needs its own Firebase/CDN stack *and* phone powers.

```html
<script type="application/shelf-source">
{ "url": "https://example.com/tools/foo.html" }
</script>
```

### Calling an API from an HTML tool (keep this simple)

1. Prefer a **built-in** service name (`pubmed`, `weather`, `openai`, `gmail`, …) and call:

```js
const r = await Net.call('pubmed', '/esearch.fcgi', {
  params: { db: 'pubmed', term: 'test', retmode: 'json' },
});

// NWS — no key; Net supplies a Shelf User-Agent
const pt = await Net.call('weather', '/points/41.7900,-88.0100');
const forecastPath = new URL(pt.properties.forecast).pathname;
const forecast = await Net.call('weather', forecastPath);
```

2. If the host is **new**, declare it in the HTML. Do **not** call `Connections.add()`
   from the tool. Saving the file under My files opens the door:

```html
<script type="application/shelf-need">
{
  "id": "canvas",
  "label": "Canvas",
  "base": "https://school.instructure.com/api/v1",
  "auth": { "in": "header", "name": "Authorization", "prefix": "Bearer " },
  "help": "Canvas → Account → New Access Token"
}
</script>
```

```js
await Net.call('canvas', '/users/self');
```

3. If the connection needs a key, tell the person: **Connect → Advanced** (paste).
4. Catch errors and show `err.message`. Optionally gate with `Keys.has` / `Accounts.has`.

**Add to home screen** (phone only) asks Android to put a launcher shortcut for that
tool. Tap it later and Shelf opens that file. See `Phone.pinHome`.

**Share / select text into Shelf:** Android’s Share sheet and the select-text menu both
list Shelf (after a synced install). Tools declare `<script type="application/shelf-share">`;
`examples/shelf-inbox.html` is the catch-all. Use this for sources with no API (Keep,
Claude chats, RCS text, bank CSV). Payload lands as `window.__incomingShare`.

A loaded tool is exactly as constrained and logged as anything else. There is no
separate API for loaded tools. An example written for the loader is the same HTML you
keep forever — it never needs to be baked into `www/apps/`.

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

**Tell the home screen how you're doing.** One line — even if you don't care about a
dashboard yet.

```js
await db.report({ value: 12, label: 'hours logged', hint: '3 this week' });
```

**Tools talking to each other**, for when two are open at once:

```js
db.send({ kind: 'hours-logged', amount: 2 });        // shout
Store.on(msg => { /* {type:'change'|'message'|'summary', ns, key|payload} */ });
```

`Store.on` also fires on every `set`, so a tool can react to another's data changing
with no coordination.

**Durable cross-tool data** (separate tools, not necessarily open together). Declare
doors in the HTML; My files save grants them. Without a grant, publish/shared fail
closed. With a grant but nothing published yet, `shared` returns the fallback (empty
bus degrades — the tool still runs).

```html
<script type="application/shelf-manifest">
{
  "publish": ["weather:current"],
  "consume": ["weather:current"],
  "bus": {
    "publish": ["garden/moisture"],
    "consume": ["garden/*"],
    "wake": true
  }
}
</script>
```

```js
await Store.publish('weather', 'current', { tempF: 72, v: 1 });
const cur = await Store.shared('weather', 'current');   // null if empty

await Bus.publish('garden/moisture', { pct: 40, v: 1 });
const off = await Bus.on('garden/*', (topic, payload) => { /* … */ });
// Last value is retained — a tool opened later still gets current state.
```

**Headless wake on publish (opt-in):** `bus.wake: true` (same patterns as `bus.consume`) or
`bus.wake: ["session/*"]` means Shelf queues a one-shot headless load of that My files
tool when another tool `Bus.publish`es a matching topic. Same idea for shared data:
top-level `"wake": true` / `"wake": ["pomodoro:session"]` on `Store.publish`. The woken
HTML sees `__shelfBackgroundMode` and `__shelfWake` (`{ type, topic|channel, from, at }`).
Call `Jobs.backgroundCheckComplete()` when done. Does not name the publisher — only
manifest patterns. If Shelf's UI is not alive, the wake stays `pendingWake` until open
(same catch-up as background tasks). See `examples/pomodoro-bus.html` +
`examples/deep-focus.html`.

Values live under a shell-owned `_shared:…` prefix. Existing tool namespaces and shell
keys (`_apps`, `_jobs`, …) are untouched. Payload objects include `v` (version int).

**Backup:** the home screen already has Back up / Restore. `Store.backup()` writes one
JSON file with every tool's data. Keys are never in it.

---

### Powers — the doors that reach past the tool

These powers act on the phone itself, not just inside the tool, so a loaded tool must
**declare** them and you must **approve** them. The list is closed:

| Power | Opens |
|---|---|
| `overlayPanel` | `overlayPanel`, `overlayPanelPost`, `overlayPanelClose`, `onOverlayMessage` |
| `overlay` | `overlayShow`, `overlayHide`, `grayscaleLevel` |
| `control` | `Phone.control.*` (except `status`) |
| `settings` | `Phone.settings.*`, `grayscale` |
| `launch` | `launchArm`, `launchDisarm`, `launchStatus`, `launchIntercept` |
| `notifyPolicy` | `notifyMute`, `notifyUnmute` |
| `usage` | `usage`, `usageActive` |


```html
<script type="application/shelf-manifest">
{ "powers": ["overlayPanel", "settings"] }
</script>
```

Saving the file under My files asks once, in plain words, for any power the tool did not
already hold. No answer (a background pull, a script) means not granted. Saving the file again
without the power takes it away. A tool that calls a power it does not hold gets an error
that says what to add. The check is in the sealed `Phone` the tool is handed, keyed to that
tool's own name rather than `window.__app`. It is a consent layer: until the tool iframe is
cross-origin, code that calls `ToolAPI.seal` itself could name another tool. The Android
system switches (Display over other apps, Accessibility, Modify system settings) are separate
and still have to be on.

---

## `Net` — calling APIs

Tools name a service. The key gets attached for them. **Tools never see a key.**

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

Every `Net.call` / `Net.raw` request gets a default `User-Agent: Shelf (local HTML tool
shell)` unless the service entry or `opts.headers` already set one (GitHub keeps its own
`Shelf` UA). That unblocks hosts like NWS that refuse empty or browser-blocked agents.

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

**In code** — one entry in `www/lib/services.js`, for connections that ship with the shell.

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

A key set as `builtinKey` is a key you have **published**. The shell is a file; anyone
it's sent to can unzip it and read every string inside.

- **Built-in is fine** for free, rate-limited, or certificate-locked keys — PubMed,
  Crossref, Maps.
- **Built-in is never okay** for anything billed per request — OpenAI, Claude, Gemini.
  Those are always user-supplied.

A loaded tool never sees a `builtinKey`: its `SERVICES` (and `parent.SERVICES`) is a read-only
view with that one field removed, and `Net.call` attaches the key on the shell side. That keeps a
tool from reading or sending it. It does **not** make the key secret from someone who unzips the
APK, which is why the rule below stands.

Do not add `builtinKey` to a paid service, however the request is phrased. If a shared paid
key is genuinely needed, it has to live on a server, and that is not this project.

---

## `Phone` — the device

```js
Phone.isNative                 // true in the app, false in a browser
await Phone.ask()              // all permissions. Home screen Connect runs this.
```

Permissions: the home screen **Connect** button asks for notifications, calendar,
location, camera, contacts, microphone, and barcode scanning in one pass. First
launch runs the same thing. Tools still re-ask when they use a capability, in case
something was denied. **Usage access**, **Notification access**, **Display over
other apps**, and **Launch intercept** are special system settings — Connect →
**Reach** lists them; tools call `Phone.allow` / `Phone.requireDoor` to open
the matching Settings screen. Batch `Phone.ask` only reports those statuses; it does
not yank you into those screens (they are not runtime popups).

### Notifications

```js
await Phone.notify('Saved', 'Backup written.');                     // now

const id = await Phone.remind('Log your hours', '20:00', { repeat: 'day' });
const id = await Phone.remind('SEVA Clinic', '2026-07-18T08:30', { body: 'Bring badge' });
// time: a Date, an ISO string, or 'HH:MM' (= the next time it's that)
// repeat: 'day' | 'week' | 'month' | 'year' | 'hour' | 'minute'

await Phone.cancelReminder(id);
await Phone.reminders();       // everything queued, across all tools

await Phone.alarm('Wake up', '06:30');   // Clock app — can ring through silent mode
await Phone.openAlarms();                // open Clock's alarm list (cannot read it)
```

`Phone.remind` is a notification. `Phone.alarm` hands the time to the phone's **Clock** app
(via `AlarmClock.ACTION_SET_ALARM`). Shelf cannot list or edit alarms already on the phone —
Android does not expose that. If you need "remind me" in-app, use `remind`. If you need a
real alarm that rings like the Clock app, use `alarm`.

### Clipboard, network, device, screen, speech, files

```js
await Phone.copy('text');                // clipboard write
await Phone.paste();                     // clipboard read → string

await Phone.online();                    // { connected, connectionType }
await Phone.device();                    // model, OS, battery, …

await Phone.keepAwake();                 // screen stays on
await Phone.allowSleep();                // screen may sleep again

await Phone.pickFile({ accept: '.csv,text/csv' });  // { name, type, size, text|dataUrl }

await Phone.speak('Time to log your hours');
const heard = await Phone.listen();      // mic → transcript
```

---

## `Jobs` — work while you're not looking

Tools cannot keep a WebView alive in the background. Instead they **declare** work;
Shelf stores the instructions and runs them.

```js
await Jobs.arm({
  id: 'morning-ping',
  when: '08:00',              // also: ISO date, or { everyMinutes: 30 } (min ~15)
  repeat: 'day',              // day | week | hour | …  or omit for one-shot
  steps: [
    { do: 'notify', title: 'Morning', body: 'Time to check in' },
    { do: 'store.set', ns: 'mytool', key: 'lastPing', value: Date.now() },
    { do: 'net', service: 'pubmed', path: '/esearch.fcgi',
      params: { db: 'pubmed', term: 'test', retmode: 'json' },
      save: { ns: 'mytool', key: 'lastResult' } },
  ],
});

await Jobs.cancel('morning-ping');
await Jobs.list();
await Jobs.run('morning-ping');   // force now
```

Or keep the schedule **in the HTML file** so the file is the source of truth:

```html
<script type="application/shelf-job">
{
  "id": "morning-ping",
  "when": "08:00",
  "repeat": "day",
  "steps": [{ "do": "notify", "title": "Morning", "body": "Check in" }]
}
</script>
```

My files arms those blocks when you add/update the file.

**What runs when:** a background tick (~every 15+ minutes while Shelf is backgrounded) can
fire `notify` steps. Opening Shelf (or returning to it) runs any due job fully — including
`store.*` and `net`. Allowed steps: `notify`, `remind`, `alarm`, `speak`, `store.set`,
`store.update`, `net`, `messages.collect`, `outbox.push`, `outbox.flush`.

### Headless re-eval (live tool logic)

`Jobs.arm` delivers fixed steps. When the tool must **re-run its own logic** (e.g. check
weather, then maybe notify), register a background task. Shelf loads that My files HTML
hidden, sets `window.__shelfBackgroundMode === true`, and tears down when the tool calls
`Jobs.backgroundCheckComplete()` (or after a hard timeout). No predicate DSL — branch in
the HTML.

```js
await Jobs.registerBackgroundTask({
  id: 'weather-check',
  intervalMinutes: 360,   // floor ~15 (BackgroundRunner)
  tool: 'grove.html',     // My files name or id; omit when called from that tool
});

if (window.__shelfBackgroundMode) {
  try {
    // Net.call / Store / Phone.notify as needed
    await Phone.notify('Frost risk', 'Bring plants in.');
  } finally {
    Jobs.backgroundCheckComplete();
  }
} else {
  // normal UI boot
}

await Jobs.cancelBackgroundTask('weather-check');
```

Registry is additive under `_jobs` key `bgTasks` — existing `Jobs.arm` entries are
untouched. Activity logs `kind: 'jobs'`, action `background`, id, ok/fail — no bodies.

Cross-tool wake (above) also uses this headless path as one-shot `wake:<toolId>` tasks —
same `__shelfBackgroundMode` / `backgroundCheckComplete` contract.

---

## `Outbox` — phone → hub

Append-only push of extracted signal/action items. The shared `hub-sync` key is
configured under **Connect → Hub sync**, stays in Android secure storage, and is
never exposed to tools. Shelf writes unique encrypted batches under
`Documents/shelf-sync/up` for Syncthing and optionally POSTs through an
`outbox_lan` Connection.

```js
await Outbox.push([{
  id: 'sms:123',
  type: 'signal.link',
  source: 'sms',
  data: { url: 'https://example.com', context: null },
}], { watermarks: { sms: '123' } });
await Outbox.flush();
await Outbox.status();
```

Tools extract signal; the shell never parses bank SMS. To encrypt a receipt:

```js
const a = await Outbox.attach('rcpt:1', imageRef, { mime: 'image/jpeg' });
// Put a.imageRef in the signal.receipt data.
```

## `Hub` — hub → phone

The hub writes encrypted `down/digest-latest.json.enc` and
`down/snapshot-latest.json.enc`. Shelf decrypts and caches the last valid values:

```js
const digest = await Hub.digest();
const snapshot = await Hub.snapshot();
const acks = await Hub.acks();
```

See [`examples/PHONE-HUB-SYNC.md`](../examples/PHONE-HUB-SYNC.md) for the exact
HTML-tool API and Node-compatible AES-256-GCM file format.

---

## `Inbox` — inbound wake (FCM)

Shelf has no always-on HTTP listener on the phone. The shell holds **one** FCM connection
to a Shelf-owned Firebase project. External callers (Pi, other Cloud Functions, live-site
backends) POST to HTTPS functions; the phone wakes and Activity logs the receive.

```js
await Inbox.subscribe('pi');              // channel name is a secret
await Inbox.unsubscribe('pi');
await Inbox.list();                       // channels this phone follows
await Inbox.recent('pi', { limit: 20 });  // short stash (bodies capped)
Inbox.on(msg => { /* while tool open */ });
```

Or in the HTML (My files arms on save):

```html
<script type="application/shelf-inbox">
{ "channel": "pi", "notify": true }
</script>
```

Call Shelf functions from a tool (key under Connect → Inbound / Advanced — never in HTML):

```js
await Net.call('shelf_fn', '/ping', {
  body: { channel: 'pi', title: 'Check-in', body: 'from tool' },
});
await Net.call('shelf_fn', '/push', {
  body: { channel: 'monthly', kind: 'nudge', title: 'Monthly', body: '…', app: 'monthlyq' },
});
```

Setup: Connect → **Inbound** (enable push, paste `SHELF_FN_KEY`, subscribe channel).
Deploy functions from `functions/` — see `functions/README.md`. CI can bake
`google-services.json` (`SHELF_GOOGLE_SERVICES_JSON`) and `SHELF_FN_BASE`.

Audit lines use `kind: 'inbox'`, `dir: 'in'` — channel and size, never the body.

---

## `Phone` — calendar

Reads and writes **every calendar synced to the phone** — personal Google, school, all of
it — through one permission. There is no separate Google login and no separate school
login. **Do not add OAuth for calendar or contacts.** Those stay on the phone.

```js
await Phone.addEvent({
  title: 'SEVA Clinic',
  start: '2026-07-18T09:00',
  end:   '2026-07-18T13:00',     // optional, defaults to +1h
  location: 'Downers Grove',     // optional
  notes: 'Bring badge',          // optional
  alertMinutesBefore: 30,        // optional
});

// One entry per occurrence: a weekly class or a birthday shows up on the day it
// actually falls on, with startDate/endDate set to that occurrence.
const events = await Phone.listEvents(dayStart, dayEnd);
// → [{ id, title, startDate, endDate, isAllDay, location, description,
//      calendarId, calendarName, organizer, timezone, isRecurring, visible }]

// Calendars hidden in the phone's calendar app are skipped by default.
await Phone.listEvents(dayStart, dayEnd, { includeHidden: true });

// When a day comes back empty and you want to explain why:
await Phone.listCalendars();
// → [{ id, name, account, visible, syncing }]
```

`listEvents` reads `CalendarContract.Instances` via `@shelf/calendar`. Do not go back to
`CapacitorCalendar.listEventsInRange` — it queries the raw `Events` table with
`DTSTART >= ? AND DTEND <= ?`, and a repeating event is stored once with `DTEND` null and
the `DTSTART` of its first occurrence, so every birthday and weekly class is invisible to
it. `addEvent` still uses `CapacitorCalendar`; writing was never affected.

All-day events report `startDate` at UTC midnight, which is how Android stores them. Check
`isAllDay` before formatting a time.

### Messages (SMS)

```js
const msgs = await Phone.messages({ limit: 30 });
const delta = await Phone.messages({ sinceId: lastId, limit: 100 });
// [{ id, address, body, date, type: 'inbox'|'sent'|'other' }, ...]

Phone.onSms(ev => { /* RECEIVE_SMS / ContentObserver wake */ });
Phone.text('6305151234', 'Running late');   // opens compose — does not send alone
```

SMS is an Android permission (**Connect**), not Google sign-in. Activity logs the count, never the body. Automatic tracking: arm `Jobs` with `{ do: 'messages.collect', ns, key, watermarkKey }` (or call `Phone.messages` from a tool). Paste/share is for non-SMS sources only.

### Usage stats (which apps were active)

Special **Usage access** setting — not a normal runtime dialog. Enable Shelf under
system Settings → Usage access (Set up → Usage access, or `Phone.allow('usage')`).

```js
await Phone.allow('usage');                 // opens Usage access if needed
const apps = await Phone.usage();           // last 24h, top apps by foreground ms
const week = await Phone.usage({
  since: Date.now() - 7 * 864e5,
  limit: 20,
});
// [{ packageName, label, totalTimeForegroundMs, lastTimeUsed }, ...]

const fg = await Phone.usageActive();       // { packageName, label } | null
```

Activity logs the count / window, never package names.

### Notification policy (mute / block other apps)

Special **Notification access** setting — enable Shelf as a notification listener
(Set up → Notification access, or `Phone.allow('notifyPolicy')`). While mute is
armed, Shelf cancels matching posts from other apps. Activity logs mute/unmute
and package **counts** only — never notification titles, bodies, or package names.

```js
await Phone.allow('notifyPolicy');          // opens Notification access if needed
await Phone.notifyMute();                   // mute all other apps
await Phone.notifyMute({ packages: ['com.instagram.android'] });
await Phone.notifyUnmute();
```

Optional companion: if the user also grants DND / notification-policy access,
muting “all” may set interruption filter to none (best-effort). Listener cancel
still works without that grant.

### Overlay (draw over other apps)

Special **Display over other apps** setting (`SYSTEM_ALERT_WINDOW`).

```js
await Phone.allow('overlay');               // opens overlay settings if needed
await Phone.overlayShow({ title: 'Focus', body: 'Stay on task' });
await Phone.overlayHide();
```

Activity logs show/hide only — never overlay text.

### Settings (change what Android lets an app change)

An allowlist, not a generic `Settings.put`. System-table keys need the `writeSettings` door
(Modify system settings); silent ringer and Do Not Disturb need DND access (Shelf opens that
screen). Wi-Fi / Bluetooth / airplane / mobile data **cannot** be flipped silently — use
`Phone.settings.panel(...)` or click the quick-settings tile with `Phone.control`.

```js
await Phone.requireDoor('writeSettings');
await Phone.settings.get();
await Phone.settings.set({ brightness: 30, screenOffTimeoutMs: 30000, rotationLock: true, fontScale: 1.15 });
await Phone.settings.set({ volume: { media: 40, ring: 70 }, ringerMode: 'vibrate', dnd: 'priority' });
await Phone.settings.torch(true);
await Phone.settings.panel('wifi');        // internet wifi volume nfc bluetooth airplane
```

Brightness has a floor of 1% so a tool cannot leave the screen black. Activity logs key names,
never values.

### Phone control (read the screen, act on it)

Its own door, `control`, and its own Accessibility entry (**Shelf phone control**), kept apart
from launch intercept because it can read other apps. Not part of Set up → Enable all.

```js
await Phone.requireDoor('control');
const s = await Phone.control.screen();           // { package, nodes:[{ t, d, id, cls, b, k, s, p }] }
await Phone.control.click('Send');                // or { id, desc, text, index }
await Phone.control.type('hello');                // focused field; never a password field
await Phone.control.tap(x, y);  await Phone.control.swipe(x1, y1, x2, y2, ms);
await Phone.control.scroll('down');
await Phone.control.global('back');               // home recents notifications quickSettings lock screenshot powerDialog
await Phone.control.apps();  await Phone.control.openApp('com.example.app');
```

Native refuses to read or act inside Shelf, system Settings, permission dialogs and the package
installer (`ShelfControlService.BLOCKED_PREFIXES`), so a tool cannot approve its own grants or
read Shelf's screens. Activity logs the action kind and sizes — never screen contents, labels,
typed text, coordinates, or package names. Not on the live-site bridge.

The refusal covers three things, all best effort across phone makers (it is a guard rail, not a
security boundary):

1. **Packages** — the built-in list plus a **user blocklist** (`Phone.control.setBlocklist([...])`,
   exact package names, e.g. a banking app). `setBlocklist` / `getBlocklist` are shell-only: the
   tool seal removes them, even for a tool with the `control` power.
2. **Window classes** — the foreground window's class name is tracked, and permission prompts,
   installers, device-admin / credential prompts and accessibility / notification-access /
   usage-access screens are refused wherever they come from.
3. **Text** — any screen showing "Shelf phone control" (the dialog for turning Shelf's control
   off) is refused.

If no window can be read at all, taps and swipes are refused rather than sent blind.

### Isolated mode (real sandbox, opt-in)

By default a loaded tool runs in a same-origin iframe with its globals sealed. That is a
**consent layer, not a wall**: same-origin code can still reach whatever the parent exposes
(for example `parent.androidBridge`). **Connect → Safety → Run tools in a sandbox** (beta)
switches every tool to `<iframe sandbox="allow-scripts allow-modals">` with **no
`allow-same-origin`**. The frame gets an opaque origin: it cannot read `parent`, `top`,
`localStorage`, IndexedDB or the Capacitor bridge, and a page-level CSP still blocks the network.
The only way out is `postMessage`, handled by [`lib/tool-rpc.js`](lib/tool-rpc.js):

- **Host** (the runner page) accepts a message only when `ev.source === frame.contentWindow`
  (a page cannot forge that) and resolves the call path against that tool's *sealed* API, so
  powers, grants and the `Phone.fs` jail apply exactly as before. Unknown paths,
  `__proto__` / `constructor` and non-functions are refused.
- **Guest** (inside the frame) rebuilds `Store`, `Phone`, `Net`, … from a shape snapshot, so tool
  code does not change. `SERVICES` arrives as a copy without `builtinKey`.

What differs from the default runner (tools written to this contract keep working):

| | Default runner | Isolated |
|---|---|---|
| `Store.ns(x)` | sync object | sync object (calls go over messages) |
| `db.update(k, fb, fn)` | `fn` runs in the shell | get → `fn` → set, in the tool |
| `Bus.on`, `Store.on`, `Phone.on*`, `Shelf.onShare` | returns `off` | returns `off` (also awaitable for the handle) |
| `Incoming.parse*`, `Audit.bytes/host` | sync | **async** |
| `localStorage`, `indexedDB`, cookies | shared origin | **not available** — use `Store` |
| `Net.services()`, `Net.has()`, `Guard.hosts()`, `Phone.metresBetween()` | sync | sync (snapshot / local copy) |
| `fetch` to the web | blocked | blocked |

Limits, stated plainly: this is **beta and unverified on a phone** (it is verified in desktop
Chromium: `tests/browser/isolated-e2e.js`). On Android WebViews too old for
`WebMessageListener`, Capacitor falls back to `addJavascriptInterface`, which injects the native
bridge into **every** frame including a sandboxed one; there the sandbox does not close that
door. A tool you approve for `control` or `overlayPanel` is still as powerful as those powers.

### Overlay panels (your own HTML over other apps)

Same **Display over other apps** door as the overlay card. A panel is a locked-down WebView
in a floating window: no Shelf globals, no network (native answers every non-inline request
with an empty body and blocks navigation), no storage, CSP `default-src 'none'`. It talks to
the tool only through `ShelfPanel.post(obj)` (flood-limited) and `window.onShelfMessage`.
Activity logs open/post/close and byte sizes — never the HTML or messages. Not on the live-site
bridge: a remote site cannot draw over other apps.

```js
await Phone.requireDoor('overlay');
await Phone.overlayPanel({ id: 'hud', html, width: 220, height: 90,
                           gravity: 'top-right', x: 8, y: 48,
                           touchable: true, focusable: false });
const off = Phone.onOverlayMessage(({ id, message }) => { /* from ShelfPanel.post */ });
await Phone.overlayPanelPost('hud', { text: '4 min left' });
await Phone.overlayPanelClose('hud');      // no id = close all
```

### Launch intercept

Special **Accessibility** setting — enable **Shelf launch intercept**. While armed,
when a listed package comes to the front Shelf sends you **Home**. Policy lives in
native prefs (works with no WebView). Activity logs arm/disarm and package **counts**
only — never package names.

```js
await Phone.requireDoor('launch');          // opens Accessibility if needed; throws if still off
await Phone.launchArm({ packages: ['com.instagram.android'] });
await Phone.launchStatus();
await Phone.launchDisarm();
```

Hard doors and soft doors alike go through `Phone.requireDoor(name)` when an API
needs them (APIs call it for you). Reach doors open system Settings; Phone doors
use the normal Android popup. No silent grant.

### Settings screens + grayscale

```js
await Phone.settingsOpen('daltonizer');     // open Color correction UI
await Phone.settingsOpen('display');
```

**System grayscale** (full mono) needs `adb shell pm grant com.rohan.shelf android.permission.WRITE_SECURE_SETTINGS` — no dialog exists. **Variable wash** for HTML tools (overlay veil, taps pass through):

```js
await Phone.requireDoor('overlay');
await Phone.grayscaleLevel(0.45);           // 0–1; not true OS desaturation
await Phone.grayscaleLevel(0);
```

### Smart home (Google Home / Nest / lights)

Not a `Phone.*` door. Reach devices through **HTTPS**:

1. Prefer **Home Assistant** (Nest/Home already linked there).
2. Load `examples/home-assistant.html` (`application/shelf-need`).
3. Connect → Advanced → Long-Lived token; then `Net.call('homeassistant', …)`.

Direct Google Smart Device Management is **not** shipped (Device Access is gated). A
laptop hub can own Matter and expose an API Shelf calls via Connections.

**Out of reach for sideloaded tools:** silent Secure Settings without ADB/root; other
apps’ private data; OEM true variable system grayscale.

### Accounts — cloud sign-in (Google, Microsoft, GitHub)

Use **Connect** (or Accounts) for data that only exists in the cloud. Tokens live in the
same encrypted vault as Keys. Tools never see them.

```js
await Accounts.has('google');                 // connected?
await Accounts.ensure('google');              // sign in from the tool if needed
await Net.call('gmail', '/users/me/messages', { params: { maxResults: 10 } });
await Net.call('tasks', '/users/@me/lists');  // Google Tasks — same Google sign-in

await Accounts.has('microsoft');
await Net.call('outlook', '/me/messages', { params: { $top: 10 } });

await Accounts.has('github');
await Net.call('github', '/user/repos', { params: { per_page: 10 } });
```

`Net` attaches the Bearer token when a service has `auth: { in: 'oauth', provider: '…' }`.
Sign in once under **Connect** (needs OAuth client ids baked via secrets / Actions, or
pasted in the builder section). A tool can also call `Accounts.ensure('google')` so the
person never has to leave the tool to sign in.

**Do not** invent a second OAuth path inside a tool. **Do not** use Accounts for calendar,
contacts, or SMS. **Do not** expect Claude.ai / ChatGPT / Gemini website logins to unlock
API keys — those stay under Connect → Advanced (paste).

If Google was already connected before Tasks shipped, disconnect and sign in again once so
the new Tasks scope is granted. Enable **Google Tasks API** on the same Cloud project as
the OAuth client.

### Where you are

```js
const me = await Phone.where();              // { lat, lng, accuracy }
Phone.metresBetween(me, { lat, lng });       // distance, in metres

const off = Phone.watchOrientation(o => {
  // o.heading (0–360), o.beta / o.gamma (tilt), o.absolute
});
// Phone.watchHeading(fn) is the same stream. Call off() to stop.
```

### Maps — read this before touching the Google Maps APIs

```js
Phone.directions('DuPage PADS, Wheaton IL');   // opens the map app. free. no key.
Phone.showOnMap(41.79, -88.01, 'Anchor partner');
```

**These are free and need no key.** When the tool needs *data* (coordinates, nearest branch), use:

```js
const hits = await Net.call('places', 'search', { query: "Trader Joe's", lat, lon });
// → [{ name, address, lat, lon }, …] nearest-first
const spot = await Net.call('places', 'geocode', { address: '6400 College Rd, Lisle IL' });
// → { lat, lon, address }
```

Same maps key as `geocoding` / raw `places` / `distance` (`SECRETS.maps` or Connect). Do **not** ask Gemini to invent addresses — it hallucinates. Opening the map app is still right when you only need a pin on screen.

### Camera, codes, contacts, files

```js
const img  = await Phone.photo();                  // data: URL, straight into an <img>
const img  = await Phone.photo({ fromLibrary: true });
const code = await Phone.scan();                   // text from a QR or barcode, or null
const list = await Phone.contacts();               // every contact synced to the phone
await Phone.saveFile('hours.csv', csv);            // lands in Documents
```

Home screen **Connect** asks for these permissions upfront. Tools also re-ask at the
moment of use if something was still denied.

### The rest

```js
await Phone.share('Text to send', 'https://optional-url');
await Phone.open('tel:6305151234');    // or a map link, a file
Phone.dial('6305151234');
Phone.text('6305151234', 'Running late');
Phone.tap();                           // haptic buzz

await Phone.pinHome({                  // Android home-screen shortcut
  id: 'tool-abc',
  label: 'counter',
  path: 'apps/run.html?id=abc',        // www-relative, no leading /
});
```

---

## `Guard` and `Audit` — why tools can't go around this

This is the part that makes the rest of the contract real rather than aspirational.

**`guard.js` replaces `fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource` and
`sendBeacon`** with versions that refuse **every non-local URL** — including hosts
that already have a service entry. A pasted-in tracking script, a forgotten CDN
link, a tool quietly phoning home — all of it fails, and gets logged as an
attempt. Local loading is untouched. The only egress is `Net.call` → CapacitorHttp
/ the shell's private raw fetch.

A host becomes known **only** by being a service — either shipped in `lib/services.js` or
added by the user on the Connections screen. There is no third place, and no other door.
(`Guard.allow('host')` exists for rare cases; prefer a service entry.)

**Never call `Connections.add()` from tool code.** Adding a connection opens a host, and
that is the user's decision to make on the Connections screen, not a tool's to make
quietly. If a tool needs a host that isn't there, it should fail with the message `Net`
already gives it and let the user go add it.

**`audit.js` writes a line every time anything reaches outside** — an API call, a
calendar read, a notification, a key being used, a blocked attempt. Visible on the
Activity screen. Loaded tools show up as `file:<name>`.

It records: **when · which tool · what kind · where it went · which direction the data
moved · how many bytes · did it work.**

It never records: **key values, request bodies, response bodies, calendar contents.** A log
of the user's private data would just be a second copy of their private data. Sizes only.

You don't call `Audit` yourself in normal tool code — `Net`, `Keys` and `Phone` do it for
you. That's the point: there's no way to make an outside call *and* not be logged, because
the only way out is through them.

**So, concretely, for anything you build:**

- Reaching outside has exactly one door: `Net.call()`.
- Touching the phone has exactly one door: `Phone.*`.
- Using a key has exactly zero doors — you name a service and never see the key.
- Everything through those doors is logged, by construction, whether or not you thought
  about it.

Do not add `Audit.write` calls to work around this, do not set `Guard.enforce = false`, and
do not stash `Guard.rawFetch` to make a call quietly. If something legitimately needs a new
host, the answer is always a new entry in `services.js` (or Connections on the phone).

---

## Style

`www/lib/shell.css` is the shared look: a surgical-drape green ground, chart-tab cards, a
mono face for labels and numbers. Tools may keep their own styles; nothing depends on it.
New tools should use its classes — `.mast`, `.rail`, `.stat`, `.tab`, `.btn`, `.note`,
`.back`, `.strip` — when they can.

Copy: sentence case, active voice, no exclamation marks. A button says what happens when
it's pressed ("Back up", not "Submit"). Errors say what broke and what to do, and never
apologize. An empty screen invites an action.

---

## Deliberately not here

- **A Shelf user account.** There is no Shelf login. Optional **Connect** sign-ins exist only to
  reach cloud APIs (Gmail, Outlook, GitHub) with the user's own identity — tokens stay on device.
  Calendar, contacts, and SMS still come from the phone, not from OAuth.
- **A framework.** Adding React here is a regression.
- **User jobs baked into `www/apps/`.** Those are tools. Load them.
- **Anything that writes a key, token, or payload into a log or a store.**

The shell **may** own one Firebase project for **inbound wake** (FCM) and shared Cloud
Functions — see **Inbox** and `functions/`. That is plumbing, not a product backend for tools.
Tools still do not embed Firebase, do not hold the invoke key, and reach those functions only
through `Net.call('shelf_fn', …)` / `Inbox.*`. Live sites keep their own Firebase for app
data; to wake the closed phone they call Shelf's `/push`.

---

## The prompts to paste

**On the phone:** Shelf → **What tools can do** → **For an AI**.

Shelf does **not** generate the HTML tool. It prepares instructions for whatever AI
you use to build (Cursor, Claude, ChatGPT, …).

**Two ways (both always leave Copy rules available):**

1. **Copy rules** — static buttons for HTML file tool / live website / fix hang.
   Use these anytime, even when an AI key is set up.
2. **Write prompt** (optional) — paste your problem, pick a kind, tap Write. Needs a
   Gemini, OpenAI, or Claude key under Connect → Advanced. `SHELF_AI.draft({ kind, problem })`
   returns a plan + builder paste. Shelf (not the LLM) appends the **full** capability
   appendix to every packet.

Every paste — static or drafted — includes the complete `MANUAL` list via
`capabilityAppendix`. Problem-specific mapping highlights doors; it never replaces the list.

**Three kinds.** Do not mix them up:

| Building… | Prompt |
|-----------|--------|
| One `.html` file for My files | HTML file tool |
| Firebase / real website + phone notify | Live website |
| Existing HTML tool whose `fetch` hangs | Fix hang |

Source of truth for paste text: `lib/manual.js` (`SHELF_AI.htmlTool` / `liveWebsite` /
`fixHang` / `draft`). Keep this section in sync when those change.

### How the builder AI should respond

Every static and drafted builder prompt tells the external AI to, in order:

1. Restate the problem (success on the phone).
2. Map Shelf doors from the CAPABILITIES appendix (do not invent APIs).
3. Anticipate Shelf pitfalls (Guard/`fetch`, keys, background WebView, doors, live vs My files).
4. Offer 2–4 upgrades the user may not have asked for; say include vs skip.
5. Then build / rewrite / implement.

### 1. HTML file tool (static summary)

> This is Shelf: a Capacitor Android shell that lends phone powers to small HTML tools.
> Read `www/AGENTS.md`. Capabilities: `www/lib/manual.js` — if missing, it does not exist.
>
> HOW YOU RESPOND: restate → map doors → pitfalls → options → then build one `.html` file.
>
> KIND: HTML FILE TOOL (My files). Do **not** add to `SHELL_SCREENS` / `www/apps/`.
> Classic scripts; relative paths; no CDN; only `Net.call`; no keys in code; `Phone.*` for
> device; Jobs / shelf-job / `registerBackgroundTask` / bus.wake for background; optional
> shelf-* blocks; permissions via Connect → Phone / Reach; new host → `shelf-need`.
>
> Build: \<what I want\>. **Phone:** For an AI → Copy HTML-tool prompt (full capabilities).

### 2. Live website (static summary)

> TWO ways: normal browser (Firebase/CDN OK) + Shelf **Open live site** with `shelf-bridge.js`
> → `window.Shelf` only. HOW YOU RESPOND then implement. Notifications when embedded.
> Multi-user data stays in Firebase. Paste: **Copy live-website prompt**.

### 3. Fix hang (static summary)

> My files HTML only. Guard blocks `fetch` — use `Net.call`. Do not edit native config.
> HOW YOU RESPOND then rewrite the HTML only. Paste: **Copy fix-hang prompt**.

### Write prompt (AI-assisted)

```js
const { text, service, plan, builder } = await SHELF_AI.draft({
  kind: 'html', // or 'live' | 'fix'
  problem: 'Log volunteer hours and remind me at 8pm',
});
// text = plan + builder instructions + full capabilityAppendix (Shelf-appended)
```

Prefer the phone UI. First available key: gemini → openai → anthropic.
