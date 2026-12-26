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

## Quick start for a builder AI

You are writing **one `.html` file** that the person loads on their phone under **My files**.
Do this and it works the first time. Everything below was checked against the real runner
(`apps/run.html`), not just the source.

**Start from [`examples/starter.html`](../examples/starter.html).** It is the canonical shape:
one namespace, guarded handlers, a built-in API call, a phone call that fails readably.
`SHELF_AI.starterHtml()` returns the same text and a test keeps them identical.

### What your page is

| Fact | So you… |
|------|---------|
| Runs full screen in a same-origin `srcdoc` iframe. `shell.css` is already loaded and `body` already has safe-area padding. | Write markup only. No back button, no `<link>` to `shell.css`, no `<script src="../lib/…">`. |
| These globals are already there: `Store`, `Bus`, `Phone`, `Net`, `Keys` (`has`, `isBuiltIn`), `Accounts` (`has`, `profile`, `ensure`, `connect`, `providers`), `Jobs`, `Inbox`, `Outbox`, `Hub`, `Incoming`, `Share`, `Shelf`, `Audit`, `SERVICES`, `Connections` (read-only). | Never load or import them. |
| A strict **CSP** blocks remote `<img>` / `<script src>` / `<link>` / fonts / audio / video, `<iframe>`, workers, `<form action>` posts, and all network calls. Allowed: inline `<script>`, inline `<style>`, `style=""`, `data:` and `blob:` media. | One file, all code inline. System fonts. `Phone.photo()` returns a `data:` URL you can put straight in `<img src>`. |
| `fetch` / `XMLHttpRequest` / `WebSocket` are refused by `guard.js` and by the CSP. You get a rejected promise (`Blocked: this app tried to reach …`) or no response at all. | Use `Net.call` for every outside request. It is not a Capacitor, CORS or Android problem — never touch native config. |
| `localStorage` works but is **not** in Back up / Restore. | Use `Store.ns('yourtool')`. |
| `Store.ns` names: no colon, no leading `_`. Both throw. | Lowercase, one per tool. |
| `db.get(key, fallback)` returns `fallback`; with no fallback it returns `null`. | Always pass a fallback. |
| Most `Phone.*` calls in a plain browser warn and return `null` / `[]` / `false`. Permission-gated calls (`notify`, `remind`, `where`, …) **throw** an `Error` whose message says what to enable. | Wrap every `Phone.*` call in `try/catch`, show `err.message`, gate phone-only buttons on `Phone.isNative`, and never run an unguarded `await Phone.*` at page start. |
| `Net.call(service, path, { params, body, method, headers })`: `body` is sent as JSON (JSON only — no `FormData`, text or binary). The reply is parsed JSON, or a string. HTTP 400+ throws with `.status` and `.data`. An unknown service or missing key throws a message that already says what to do. | `catch (err) { say(err.message) }`. Never invent a service id. |
| `application/shelf-*` blocks are found by **plain-text match** when the file is saved. A block inside an HTML comment or a JS string is still active. | Never write the literal opening tag of a block you do not want. Delete a block to disable it. In a JS string write `<\/script>`. |

### Pre-flight checklist

1. One `.html` file; classic `<script>` only; no CDN, no remote asset, no `import`.
2. `const db = Store.ns('…')` — one lowercase name; every read passes a fallback.
3. No `fetch` / XHR / WebSocket anywhere. Outside calls are `Net.call('<known id>', …)`.
4. No key or token in the code or the Store. A key-needing service tells the person to use
   **Connect → Keys**; Gmail/Tasks/Outlook/GitHub use **Connect → Sign in**.
5. A host that is not built in → one `shelf-need` block (see below), never `Connections.add`.
6. Every handler body is in `try/catch` and ends in something the person can read.
7. Anything that must run while the tool is closed is **declared** (`shelf-job`, `Jobs.arm`,
   `registerBackgroundTask`, `bus.wake`) — never `setInterval`. In headless mode
   (`window.__shelfBackgroundMode`) draw no UI and always call `Jobs.backgroundCheckComplete()`.
8. The first screen does one job with one or two buttons.

### When it fails

| You see | It means | Fix |
|---------|----------|-----|
| `Blocked: this app tried to reach …`, or a request that never answers | `fetch`/XHR used | `Net.call` |
| `No connection called "x"` | not a built-in or saved service | add a `shelf-need` block, save under My files |
| `… needs a key. Open Connect → Keys …` | service needs a key | tell the person; gate with `Keys.has(id)` |
| `notifications is still default. Connect → Phone → …` | permission door not granted | show `err.message`; the person taps Connect |
| `No publish grant for …` / `No bus consume grant for …` | no `shelf-manifest` grant | add the manifest, save under My files |
| `Tools cannot use shell namespaces` | `Store.ns('_…')` | pick a plain name |
| Blank white screen | a path starting with `/`, or a `<script src>` that was blocked | relative paths, inline code |

---

## What does NOT go in the shell

The shell may contain only plumbing and the screens that operate it:

`lib/` — store, bus, phone, net, keys, accounts, guard, audit, connections, services, manual, jobs, outbox, hub, inbox, bridge, shell.css
`apps/` — loader, run, run-hosted, manual, setup (Connect: phone, accounts, keys, APIs, sync), welcome, activity, incoming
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

7. **Degrade, don't crash.** In a plain browser most `Phone.*` calls warn and return
   `null` / `[]` / `false`; permission-gated ones (`notify`, `remind`, `where`, …) **throw** an
   `Error` that says what to enable. Gate phone-only buttons on `Phone.isNative` and wrap every
   `Phone.*` call in `try/catch`.

8. **Background work is declared, not kept alive.** Tools cannot run JS after the user
   leaves. Put what + when in the HTML (`application/shelf-job` or `Jobs.arm`), or
   register a headless re-eval with `Jobs.registerBackgroundTask` (tool HTML runs with
   `__shelfBackgroundMode` — mainly when Shelf is open/returns; OS tick marks pendingWake).
   Opt-in cross-tool: manifest `bus.wake` / `wake` → `__shelfWake` on publish. Never rely
   on `setInterval` / service workers in a loaded tool. Inbound wake from outside uses
   `Inbox` / FCM — not a tool WebView.

---

## The header a local file starts with

Exact order. `guard.js` first, always. Use this only for an HTML file that lives **inside
`www/` in this repo** and is opened directly. **Never put these tags in a My files tool** —
the runner injects the globals and guard, and a second copy breaks the Capacitor bridge.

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

1. Write one HTML file (start from `examples/starter.html`; read **Quick start for a builder AI** above).
2. On the phone: **My files** → add the file (or paste the HTML).
3. Open it. Edit, add again when you want a new version.

That is the whole loop. Do **not** add a row to the Settings menu in `index.html`. That
list is the shell's controls and it is closed.

**Declaration blocks** (`shelf-job`, `shelf-need`, `shelf-manifest`, `shelf-inbox`,
`shelf-share`, `shelf-source`, `shelf-widget`) are read from the file **as text** when you add or update it.
Commenting one out with `<!-- -->` or putting it in a string does **not** disable it: a
commented `shelf-job` still arms and a commented `shelf-need` still opens that host. Delete a
block to turn it off, and never write the literal opening tag unless you mean it.

**First launch:** `index.html` sends a fresh install to `apps/welcome.html` (a stepped
tour: what Shelf can do → phone permissions → Reach doors → accounts → first tool). It
sets `_shell.welcomed`; installs that already ran Connect are marked welcomed silently.
Replay: `apps/welcome.html?restart=1` (linked from Connect).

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
`ToolAPI` (Store without `_` namespaces plus `on` / `publish` / `shared`, `Bus`,
`Net` = `call` / `test` / `services` / `has` — no `raw`, `Keys` = `has` / `isBuiltIn` — no `get`,
`Accounts` = `has` / `profile` / `ensure` / `connect` / `providers` — never a token,
read-only `Connections`, no `Guard.rawFetch`); then a strict CSP (`default-src 'none'`,
`connect-src 'none'`, `img-src data: blob:`, `font-src 'none'`, `frame-src 'none'`,
`worker-src 'none'`, `form-action 'none'`, inline script and style allowed); then `guard.js`
inside the iframe (which does **not** expose `rawFetch` when `__app` is `file:…`); then
`shell.css` plus a full-bleed override with safe-area padding; then the file.
`tests/tool-runtime.test.js` pins this surface in the same lock-then-seal order the runner uses.
While a tool is open, `window.ToolAPI` on the parent is cut down to `seal`; shell code captures the
full `ToolAPI` before calling `lockParent()` and unlocks with the function it returns, so tool code
cannot call `parent.ToolAPI.unlockParent()` to get `Keys.get` or `Net.raw` back. While the tool is open the parent window is
also sealed (`ToolAPI.lockParent`) so `parent.Keys.get` cannot steal vaulted
secrets. While locked, `window.ToolAPI` is a frozen stub with no `seal` or
`unlockParent`; the unlock closure is returned only to the shell caller of
`lockParent()`, and the sealed API reaches the iframe through a one-shot
handoff. Do not re-load `store.js` / `phone.js` / `net.js` in the iframe —
Capacitor's plugin bridge only exists on the parent.

**Two different `Shelf` objects — do not mix them.** A **My files tool** gets the facade below
(`Shelf.contacts.list()`, `Shelf.notify()`, …). A **live site** gets a different `window.Shelf`
from `vendor/shelf-bridge.js` (`Shelf.ready()`, `Shelf.store(ns)`, `Shelf.net()`, …) and has no
`Phone` / `Store` / `Net` globals. Prompts and `MANUAL` keep the two apart (`live:` / `for:` flags).

**Optional tool facade:** loaded tools also receive `window.Shelf`, a nested facade
over the same `Phone` / `Outbox` / `Hub` plumbing. Use `Shelf.contacts.list()`,
`Shelf.sms.query()`, `Shelf.camera.capture()`, `Shelf.ocr.recognize()`,
`Shelf.fs.read/write`, `Shelf.outbox.push()`, `Shelf.sync.flush()`,
`Shelf.notify()`, `Shelf.schedule.daily()`, `Shelf.data.get()`, `Shelf.onShare()` and
`Shelf.onAppUrl()`. It is a thin helper over the same `Phone` / `Outbox` / `Hub` calls, not a
second permission system; every existing global remains supported.
`Shelf.secure.get/set/delete` deliberately reject: returning a token would put a
secret in the WebView. Configure service tokens under Connect and call `Net.call`;
configure the hub key under Connect → Sync.

**Getting back out.** A tool owns the whole screen, so the runner keeps one piece of
chrome: a hairline grab bar at the top edge that fades until you look for it. Tap it and
a small pill offers **← Shelf** (on a live site, also **Browser** and **Google**); the
pill closes itself. That is the only way out. Android's back button stays inside the
tool: Shelf sends it to the tool, which handles it in this order — (1) a `shelfback` event
you can claim with `e.preventDefault()`; (2) an open `<dialog>` is closed; (3) the tool's own
hash or `pushState` history steps back; (4) a visible on-screen back or close control is
clicked (`[data-shelf-back]`, `[data-back]`, `#back`, `.back`, `aria-label`/`title` of "Back"
or "Close", or a button reading Back, Close, ← or ×). If none applies, back does nothing.
A tool with several screens should either mark its back control `data-shelf-back` or listen
for `shelfback`:

```js
addEventListener('shelfback', e => { if (screen !== 'home') { e.preventDefault(); show('home'); } });
```

A tool does **not** need a link back to Shelf.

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

3. If the connection needs a key, tell the person: **Connect → Keys** (paste).
4. Catch errors and show `err.message`. Optionally gate with `Keys.has` / `Accounts.has`.

**Tile look.** A tool picks how its home-screen box looks with a block in the file:

```html
<script type="application/shelf-tile">
{ "icon": "⏱", "color": "#C45C26", "title": "Focus", "note": "Pomodoro timer" }
</script>
```

All four are optional: `icon` is an emoji or up to 3 characters, `color` is `#RGB`/`#RRGGBB`,
`title` replaces the file name (28 chars), `note` replaces "Tool" under it (24 chars). Plain
text only. My files saves it with the file; a tool with no block gets a colour and initial
from its name.

A **live site** sets its tile through the bridge: `await Shelf.tile({ icon, color, title, note })`,
or the same JSON in a `<script type="application/shelf-tile">` block in its page, which
`shelf-bridge.js` applies when the site opens inside Shelf. It can only style its own box, and
the look shows after the first open.

**Add to home screen** (phone only) asks Android to put a launcher shortcut for that
tool. Tap it later and Shelf opens that file. See `Phone.pinHome`.

**Home-screen widget:** a tool declares `<script type="application/shelf-widget">{ "label":
"Hours", "ns": "hours" }</script>` (`{}` is enough). Saving it under My files adds **Add
widget** to its row, and the widget appears in the launcher's Widgets list as **Shelf tool**.
A widget is native and cannot run HTML or JS, so it shows only what the tool last handed
over: with `ns` set it follows every `db.report()` of that Store namespace; otherwise call
`Phone.widgetSet({ value, label, hint })` (also `Shelf.widget.set`). Tapping it opens the
tool. To refresh while Shelf is closed, call `widgetSet` from a `Jobs.registerBackgroundTask`
run. See `examples/widget-hours.html` and **`Phone` — widget and search** below.

**Phone search:** every My files tool is published to Android as a dynamic shortcut, so
typing its name in the Pixel search bar or app drawer offers it. Nothing for a tool to
declare. Android caps how many one app may publish (about 15), so the most recently opened
tools go first. My files has a switch to hide them. Only names reach the launcher.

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

**Passive activity stream — shared unless private.** With no manifest at all, Shelf publishes
`shelf/activity/<tool>` (`{ state: 'opened'|'active'|'closed', openedAt, at, durationMs }`,
heartbeat every 60s while open) and mirrors `db.report()` to `shelf/progress/<tool>`. Any tool
reads them with `Bus.on('shelf/*', …)` / `Bus.get(…)`, no grant. To be started by another tool,
add `"bus": { "wake": ["shelf/activity/pomodoro"] }` (wake stays opt-in; heartbeats don't wake).
Tools cannot publish under `shelf/`. **Opt out** with `"private": true` in
`application/shelf-manifest` — nothing is emitted for that tool (its own declared
`Store.publish`/`Bus.publish` doors still work). Headless wakes emit nothing.

Values live under a shell-owned `_shared:…` prefix. Existing tool namespaces and shell
keys (`_apps`, `_jobs`, …) are untouched. Payload objects include `v` (version int).

**Backup:** the home screen already has Back up / Restore, which writes one JSON file with
every tool's data. Keys are never in it. `Store.backup()` is the shell's call behind that
button — it is **not** on the tool seal, so a tool cannot call it. Data a tool keeps in
`localStorage` is not in the backup; keep it in `Store.ns`.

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

`method` defaults to POST when there's a `body`, GET otherwise. `body` is sent as **JSON**
(no `FormData`, plain-text or binary bodies). The response comes back parsed — JSON, or a string
when the reply is not JSON. Errors throw with a readable message plus `.status` and `.data`.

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

**From the phone** — Connect → APIs (`apps/setup.html`). No computer, no rebuild.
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
configured under **Connect → Sync**, stays in Android secure storage, and is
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

Call Shelf functions from a tool (key under Connect → Sync / Advanced — never in HTML):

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

**Rules, redirect and lock (all policy lives in the tool).** Shelf stores what the tool
hands it and enforces it natively with no WebView. It decides nothing: not which apps,
not the hours, not the destination, not how strict the lock is.

```js
await Phone.launchRules([{                      // replaces all rules
  id: 'morning-social',
  packages: ['com.instagram.android', 'com.facebook.katana'],
  days: [1,2,3,4,5],                            // 0 Sun … 6 Sat; omit = every day
  from: '06:00', to: '12:00',                   // omit = all day; to < from wraps midnight
  until: Date.now() + 7 * 864e5,                // optional expiry
  action: { open: { package: 'com.ichi2.anki' } }, // or 'home' | { open: { path, id } } (a Shelf tool)
}]);
await Phone.launchRulesClear();
await Phone.launchLock({ until: Date.now() + 6 * 36e5, blockSettings: true }); // extend-only
const list = await Phone.apps();                // [{ packageName, label }] for a picker
```

**Usage meter, veil and “I have a reason”.** Add a `meter` to a rule and Shelf counts
foreground time natively (screen-on only), deepens a gray veil and fires an action as you cross
each step — the tool supplies every number. `per` is `'session'` (resets after `resetAfter` away)
or `'day'`. Crossing a step with an `action` sends you there; re-opening the app past it is
gated again. A rule set with `allowGrants: true` can be paused by the tool:

```js
meter: { per: 'session', resetAfter: '1m', steps: [
  { at: '5m',  veil: 0.2 }, { at: '10m', veil: 0.5 },
  { at: '15m', veil: 0.8, action: { open: { path: 'apps/run.html?id=why' } } },
] }
await Phone.launchAllow({ rule: 'focus-limit', minutes: 5 });   // veil + gate pause, then return
```

The veil is a gray wash drawn by the accessibility service, not true desaturation. The reason
you type stays in the tool's own Store; Activity only logs that an allow happened.
`launchAllow` works while locked, but only for rules the tool marked `allowGrants`.

While locked, `launchRules` / `launchRulesClear` / `launchArm` / `launchDisarm` are refused.
Uninstalling Shelf or safe mode still gets around it. See `examples/focus.html` and `examples/focus-reason.html`.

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
3. Connect → Keys → Long-Lived token; then `Net.call('homeassistant', …)`.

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
API keys — those stay under Connect → Keys (paste).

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

### Widget and search

```js
await Phone.widgetSet({ value: '12', label: 'hours logged', hint: '3 this week' });
// value ≤24 chars, label ≤60, hint ≤120. Repaints now; the card shows when it was set.
await Phone.widgetPin();          // ask the launcher to place this tool's widget
```

- Only the tool that declared `application/shelf-widget` can write or pin its own widget.
- `ns` in the declaration makes `db.report()` update the widget with no extra call
  (`Store` hands the report to a shell-only `window.__ShelfLauncher`, which tools do not
  receive on their sealed `Phone`).
- Launchers that cannot pin from an app return `{ supported: false }`; the person adds the
  widget by hand: long-press home → Widgets → Shelf tool.
- Search is `Incoming.syncLauncher()` → `searchSync`: dynamic shortcuts `tool-<id>`, the same
  ids `pinHome` uses. It runs on save, remove, open and Shelf start. Activity logs
  `widget-set` (sizes), `widget-pin`, `search-publish` (a count) — never tool names or values.
- Native code is `@shelf/homescreen` (`ShelfWidgetProvider`, `ShelfWidgetConfigActivity`,
  `WidgetStore`). No new plugin, no rebuild of `package.json`.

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
added by the user under Connect → APIs. There is no third place, and no other door.
(`Guard.allow('host')` exists for rare cases; prefer a service entry.)

**Never call `Connections.add()` from tool code.** Adding a connection opens a host, and
that is the user's decision to make under Connect → APIs, not a tool's to make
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
New tools should use its classes — `.mast`, `.rail`, `.stat`, `.box`, `.btn`, `.note`,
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
you use to build (Cursor, Claude, ChatGPT, …). The AI may have **no access to this repo**
(a chat window, a phone app), so every paste is **self-contained**: it carries the page facts,
the hard rules, the starter tool and the full capability list. Nothing in it says "go read
`AGENTS.md`".

**Three ways to get a paste (all always available):**

1. **Copy rules** — static buttons: HTML file tool / live website / fix hang. Work anytime,
   even with no AI key.
2. **Write prompt** (optional) — paste your problem, pick a kind, tap Write. Needs a
   Gemini, OpenAI, or Claude key under Connect → Keys. `SHELF_AI.draft({ kind, problem })`
   asks that model for a **plan + builder instructions** (it never writes the HTML). Shelf — not
   the model — appends the **full** capability list, so nothing is dropped or invented.
3. **Copy full capability brief** — one long general brief covering both kinds, built from the
   same parts (`SHELF_AI.runtimeFacts()`, `SHELF_AI.starterHtml()`, `MANUAL`).

**Three kinds.** Do not mix them up:

| Building… | Prompt | Capability list |
|-----------|--------|-----------------|
| One `.html` file for My files | HTML file tool | everything except `for: 'live'` entries |
| Firebase / real website + phone notify | Live website | only entries that cross the bridge, written as `Shelf.*` (`live: false` entries are left out) |
| Existing HTML tool whose `fetch` hangs | Fix hang | same as HTML file tool |

Source of truth for all paste text: `lib/manual.js` (`SHELF_AI.htmlTool` / `liveWebsite` /
`fixHang` / `draft` / `runtimeFacts` / `starterHtml`). This section describes it; it does not
duplicate it.

### How the builder AI should respond

Every static and drafted builder prompt tells the external AI to, in order:

1. Restate the problem (success on the phone).
2. Map Shelf doors from the CAPABILITIES list (do not invent APIs).
3. Anticipate Shelf pitfalls (Guard/`fetch`, keys, background WebView, doors, live vs My files,
   commented-out `shelf-*` blocks, unguarded `Phone.*`).
4. Offer 2–4 upgrades the user may not have asked for; say include vs skip.
5. Then build / rewrite / implement.

### The three static prompts

- **HTML file tool** — page facts (CSP, injected globals, storage, errors), nine hard rules,
  the starter tool, then CAPABILITIES. Build one `.html` file. Do not touch the Settings menu.
- **Live website** — two-path site (browser + inside Shelf). Load `shelf-bridge.js` first;
  decide with `(await Shelf.ready()).embedded` (never `Shelf.isNative`, always false on the
  bridge); Firebase/CDN are fine; Google sign-in via `Shelf.authCredential('google')`. Bus,
  `Store.publish/shared`, `shelf-*` blocks and headless wake are My files features and are not
  offered.
- **Fix hang** — My files HTML only. `fetch` → `Net.call`; also checks for remote assets,
  `localStorage`, keys in code, unguarded `Phone.*`. Change nothing outside the HTML file.

### Write prompt (AI-assisted)

```js
const { text, service, plan, builder } = await SHELF_AI.draft({
  kind: 'html', // or 'live' | 'fix'
  problem: 'Log volunteer hours and remind me at 8pm',
});
// text = plan + builder instructions + full capability list (Shelf-appended)
```

Prefer the phone UI. First available key: gemini → openai → anthropic.

---

## Keeping these docs true

The docs are the product for a builder AI, so they are tested like code.

- **Adding or changing a capability** → edit its `MANUAL` entry in the **same commit**. Then
  decide two flags: `live: false` if it only works in a My files tool (not over the
  bridge), `for: 'live'` if it only exists on the bridge object. Optional `livePlain` rewrites
  the prose for the live packet.
- **`tests/manual-contract.test.js`** fails if `MANUAL`, `examples/*.html`, the starter, or any
  `js`/`html` code fence in this file names a `Global.method` that a **loaded tool** does not
  actually have (checked after `lockParent` → `seal`, the order `run.html` uses), or if the live
  packet names a `Shelf.*` method `vendor/shelf-bridge.js` does not define.
- **`tests/tool-runtime.test.js`** pins what a loaded tool can really do: `Bus`, `Store.publish`,
  `Hub`, `Outbox`, `Accounts.ensure`, and wake-on-publish all work from inside a locked tool.
- **`examples/starter.html`** and `SHELF_AI.starterHtml()` must stay identical (tested).
- When a doc claim is about runtime behavior (CSP, what throws, what returns `null`), check it
  in the real runner — serve `www/`, seed `Store.ns('_apps').set('files', […])`, open
  `apps/run.html?id=…` — rather than from reading the source.
