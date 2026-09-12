# Session log

Newest entry on top. Cursor appends here at the end of a session with meaningful changes — see `.cursor/rules/second-brain.mdc`.

---

## 2026-09-12 — CI: fix Jobs/seal/SHELF_AI tests after door + prompt changes

**Failures:** Jobs missing `Store.__ns` in test harness; seal `Phone.notify` now needs notifications door; audit still expected old `APIs — THE RECIPE` string.

**Fix:** `baseWindow` exposes `Store.__ns`; seal test grants LocalNotifications; audit asserts HOW YOU RESPOND / draft / CAPABILITIES. Full suite green (179 pass).

---

## 2026-09-12 — AI: Shelf drafts builder prompts (not HTML)

**For an AI** now: optional **Write prompt** (problem + kind → `SHELF_AI.draft` via gemini/openai/anthropic) returns a plan + paste for Cursor/Claude/ChatGPT. Shelf does **not** generate the HTML. **Copy rules** (html/live/fix) stay always available even when a key is set. Every paste ends with full `capabilityAppendix` (Shelf-appended after the LLM). Synced AGENTS “prompts to paste”. Test: `tests/shelf-ai.test.js`.

---

## 2026-09-12 — AI prompts: door access corrected

**Was wrong:** HTML prompt preferred `window.Shelf` for phone (thin facade has no doors); only listed Reach “hard” doors; MANUAL still said Set up →.

**Now:** HTML tools use `Phone.*` for permissions; Connect → **Phone** (popups) vs **Reach** (Settings); APIs fail-closed via `requireDoor`. Live sites use `Shelf.allow` / `requireDoor` / `status` after bridge. Synced `SHELF_AI`, AGENTS prompts, manual brief, MANUAL needs.

---

## 2026-09-12 — Door audit: every Phone/Reach permission

**Doors** = permissions HTML tools use via `Phone.*` (Connect: **Phone** popups · **Reach** Settings).

**Fixed:** `allow('notifications')` + notify/remind fail-closed; soft APIs (where/photo/scan/contacts/messages/listen) use `requireDoor`; calendar status falls back to ShelfCalendar; `notifyUnmute` requires door; mute policy persisted in SharedPreferences (listener can see it after process death). Tests: `tests/phone-doors.test.js`. On-device: `examples/doors-check.html`.

**Already OK after earlier sync:** usage, overlay, launch, secureSettings plugin wiring. `secureSettings` still needs adb `pm grant … WRITE_SECURE_SETTINGS`.

---

## 2026-09-12 — Focus doors: sync + Connect UX

**Audit:** Agent D plugins existed in `package.json` / `plugins/` but were missing from `android/capacitor.settings.gradle` — APK had no Usage/Overlay/Launch/NotifyPolicy/Display. `Phone.ask` never opens those (special Settings, not dialogs). Setup treated `prompt` as OK so Fix never showed.

**Shipped:** `npx cap sync android` (all five in Gradle). Connect section named **Reach** (was “Focus doors”) — Enable per door + Enable all. Clearer `requireDoor` / AGENTS copy. Fixed build blockers: incoming `android:exported="true"`; OverlayPlugin `getDouble(..., 0.0)`. `assembleDebug` succeeds.

---

## 2026-09-12 — Compass: places shortcuts + watchOrientation

**Shipped for [[Compass]]:** `Net.call('places','search',{query,lat,lon})` → `[{name,address,lat,lon}]` nearest-first; `Net.call('places','geocode',{address})` → `{lat,lon,address}` (via geocoding + shared maps key). Expanded Places FieldMask. `Phone.watchOrientation` / `watchHeading` stream heading + beta/gamma from deviceorientation(absolute). MANUAL + AGENTS updated.

**Needs on phone:** `SECRETS.maps` (or Connect maps key) restricted to the app. Rebuild APK to pick up JS.

---

## 2026-09-12 — Doorman audit: lockParent broke Phone/Jobs

**From:** Doorman HTML self-test on phone (14 pass / 22 fail). Most Phone fails shared one root cause: under `ToolAPI.lockParent`, `window.Audit` is a deny stub whose `write` is still a function — Phone/Jobs/Guard called it and threw (`Audit.write is not available` / `Audit.bytes is not a function`). Jobs.arm also needed unfenced `Store.__ns` for `_jobs`.

**Fix:** Route shell logging through `window.__ShelfAudit` (Phone, Jobs, Outbox, Hub, Inbox, Guard, Net, Keys, Connections, Bus, Store). Sealed Audit still denies write but keeps `bytes`/`host`. Jobs/Inbox capture `Store.__ns` at load. Regression: `lockParent keeps Phone/Jobs working via __ShelfAudit`.

**Not Shelf bugs in that run:** user-cancelled scan/photo/OCR; manual confirm fails (ask/allowSleep); Jobs if Doorman itself calls `Store.ns('_…')`.

**Still open (vault Compass):** richer tilt/orientation if needed — `places` already listed in Doorman’s Net.services.

---

## 2026-09-07 — AI copy prompts: wake + background limits

**Updated:** `SHELF_AI.htmlTool()` / `liveWebsite()` in `manual.js`, AGENTS “prompts to paste”, Manual `buildBrief()` — full background story (arm vs registerBackgroundTask vs bus.wake), Grove weather example, `__shelfWake`, `requireDoor`, timing caveat (headless mainly on open). Phone → What tools can do → Copy HTML-tool prompt is the paste source.

---

## 2026-09-07 — Background wake on Bus/Store.publish (opt-in)

**Shipped:** Event-driven headless wake (not polling). Manifest `bus.wake: true|[]` and top-level `wake` / `sharedWake`. On `Bus.publish` / `Store.publish`, `Jobs.wakeConsumers` queues one-shot `wake:<toolId>` with `__shelfWake` + `__shelfBackgroundMode`. Headless allowed; if Shelf UI not alive → `pendingWake` until open (same as bg tasks). Fixed `resolveToolApp` for `file:` grant ids.

**Examples:** `pomodoro-bus.html` publishes; `deep-focus.html` opts into `bus.wake` and arms protocol in headless branch.

**Bg tasks today:** Yes — `registerBackgroundTask` + ~15m floor; notify tick in bg; full headless HTML mainly when Shelf open/returns. Cross-tool wake reuses that path.

**File into:** Shelf.md / Guard.md — prefer wake grants over naming tools; polling still valid as fallback.

---

## 2026-09-07 — Focus ↔ Pomodoro: Shelf-mediated talk (no hardcode)

**Want:** Pomodoro marks “session started” in Shelf; Focus/Guard reacts with its own protocol. Neither HTML file imports or names the other — only shared topics/keys + shelf-manifest grants.

**Already the model:** `Bus.publish` / `Bus.on` + `Store.publish` / `Store.shared` + `application/shelf-manifest`. Tools agree on a *contract* (e.g. topic `session/pomodoro` or shared `pomodoro:session` with `v`), not on each other’s code. Shelf is the mailbox; Connect/My files grants the door.

**Gap closed:** opt-in `bus.wake` / `wake` headless consumers (see entry above). Polling via `registerBackgroundTask` still fine as backup.

**File into:** `Projects/Guard.md` / Shelf.md — coupling rule = topics, not tool ids.

---

## 2026-09-07 — Can Guard (FocusGate→HTML) work on Shelf?

**Verdict:** Yes as an HTML My files tool for MVP focus (block apps + mute + wash/overlay + usage UI). Shelf doors already cover mechanism; tool is policy. Name the tool **Focus** (not Guard) — `guard.js` is network allow-list.

**Vault:** `Projects/Guard.md` / `Declared-Intent.md` not readable from Cursor; intent reconstructed from README brain dump + SESSION_LOG. No FocusGate source under `C:\Projects`.

**Works now:** `requireDoor` + usage / notifyMute / overlayShow / grayscaleLevel / launchArm (persist without WebView) + Bus/Store.shared for Sprint/Sift context + `examples/deep-focus.html` as seed.

**Still thin for full intent-Guard:** no single `Focus.arm(policy)` composite (tool must orchestrate doors); launch action is Home-only (no custom block UI tied to intercept); intent classification needs Sprint/Sift publishing; true OS grayscale still on/off+ADB.

**Shelf changes only if you want:** optional `Phone.focusArm({ packages, mute, wash, overlay })` convenience that arms several doors atomically — not required to ship Focus HTML.

---

## 2026-09-07 — Backlog: door preview before grant (untrusted HTML)

**File into:** `Projects/Shelf.md` (open / later).

**Decision:** Activity still logs every door after use — keep that. Gap for HTML shared by someone you don't know: today My files save auto-opens `shelf-need` / grants `shelf-manifest`, and built-in Net + Phone.* use already-unlocked keys/permissions with no per-tool ask. Want later: on save/open, show what doors the file wants (declared needs + Net/Phone hints), confirm, then grant. Not building now.

---

## 2026-09-07 — Deep tools for HTML (requireDoor + Home Assistant)

**Shipped:** `Phone.requireDoor(name)` — hard doors fail closed until user grants (usage/notifyPolicy/overlay/launch/secureSettings; APIs call it). Examples: `examples/deep-focus.html`, `examples/home-assistant.html` (smart home via Net + shelf-need, not Phone). Google Home/Nest = through HA or hub; no SDM. Docs AGENTS map of in-reach vs out-of-reach.

---

## 2026-09-07 — Variable grayscaleLevel (overlay wash)

**API:** `Phone.grayscaleLevel(0..1)` via Overlay `setWash` — pass-through gray veil. Needs `allow('overlay')`. Not true OS desaturation (impossible for 3p apps at partial strength). Keep `Phone.grayscale(bool)` for full system mono (+ adb). Docs/MANUAL/AGENTS updated. File into Shelf.md phone-doors note.

---

## 2026-09-07 — Agent D complete: launch intercept + settings/grayscale

**File into:** `Projects/Shelf.md` — Agent D native doors done for this plan.

**Shipped:**
- `@shelf/launch` — AccessibilityService; `Phone.allow('launch')`, `launchArm` / `launchDisarm` / `launchStatus` / `launchIntercept` alias. Arms package list → Home on match. Persists in native prefs. Audit: counts only.
- `@shelf/display` — `Phone.settingsOpen(which)` (accessibility/display/daltonizer/…); `Phone.grayscale()` get/set. Set needs `adb shell pm grant com.rohan.shelf android.permission.WRITE_SECURE_SETTINGS` (no dialog exists). Fallback: open Color correction by hand.

**Compat:** additive plugins only; no Store wipe.

**Verify:** `npm install` → `npx cap sync android` → APK; Set up → Accessibility + optional adb grant; arm a package; try grayscale get/set.

---

## 2026-09-07 — Session synthesis (file into vault)

**File into:** `Projects/Shelf.md` (replace status/focus); note Agent D progress in platform doors; Guard/FocusGate is not the active milestone.

**One-liner:** Shelf is the bridge and the ledger — HTML tools reach phone powers they'd never get alone; every door is tracked.

**Shipped this session (additive; existing tool Store / My files / Jobs.arm safe on APK upgrade):**
1. Cross-tool — `Bus`, `Store.shared`/`publish`, `shelf-manifest` under `_shared:…` only
2. Net — default User-Agent; built-in `weather` (NWS)
3. Share — intents → MainActivity + ClipData (IG/YT / rotate path)
4. Background — `Jobs.registerBackgroundTask` + headless `__shelfBackgroundMode`
5. Phone doors — `usage`/`usageActive`; `notifyMute`/`notifyUnmute`; `overlayShow`/`overlayHide`

**Still open:** launch intercept (AccessibilityService stub); laptop↔phone bridge (separate); home redesign; Money/Digest collector.

**Storage:** data in IndexedDB `shell`/`kv` by `ns:key`, not in HTML. File replace and in-place APK keep tool pockets. Wipe only via uninstall, Clear data, or restore-with-replace.

**Current focus:** use new doors from real tools (Grove frost, cross-tool, usage-aware); ship APK and verify on device.

---

## 2026-09-07 — Agent D: notify policy + overlay

**Shipped:** `@shelf/notify-policy` (NotificationListenerService + optional DND policy assist) — `Phone.notifyMute` / `notifyUnmute`, `Phone.allow('notifyPolicy')`. `@shelf/overlay` (SYSTEM_ALERT_WINDOW) — `Phone.overlayShow` / `overlayHide`, `Phone.allow('overlay')`. Set up checklist entries. Activity: `notify-mute` / `notify-unmute` / `overlay-show` / `overlay-hide` — counts / shown only, never contents or package names. Bridged + MANUAL/AGENTS. Tests `phone-notify-overlay.test.js`.

**Deferred:** launch intercept (`Phone.launchIntercept` / `allow('launch')` stub → unavailable). AccessibilityService left out of this PR.

**Compat:** additive plugins + Phone APIs only. No IndexedDB / Store namespace / usage / Jobs / Net changes.

**Verify:** `npm test`; sync APK → Set up → enable Notification access + Overlay → What tools can do try mute/overlay; Activity lines must omit titles/bodies/packages.

---

## 2026-09-07 — Agent D (partial): Phone.usage

**Shipped:** `@shelf/usage` Capacitor plugin (PACKAGE_USAGE_STATS). `Phone.usage({ since, until, limit })` → per-app foreground ms; `Phone.usageActive()` → current foreground package. Ask/grant: Set up lists Usage access; `Phone.allow('usage')` opens system Usage access (not a runtime dialog); batch `Phone.ask` reports status only. Activity `kind: phone` actions `usage` / `usage-active` — counts/window only, never package names. Sealed via existing ToolAPI Phone seal; bridged in `bridge.js` + `shelf-bridge.js`. Docs AGENTS/manual; tests `phone-usage.test.js`.

**Deferred:** overlay (SYSTEM_ALERT_WINDOW), notification policy mute/block, launch intercept (AccessibilityService).

**Compat:** additive Phone APIs + new plugin only. No IndexedDB/`_apps`/`_jobs`/`_connections`/`_shared` migration; no WebView clear on upgrade; existing Phone/Jobs/Net unchanged.

**Verify:** `npm test` (phone-usage); on device sync APK → Set up → enable Usage access → What tools can do → try usage, or from a tool `Phone.usage({ limit: 10 })` and confirm Activity line has a count only.

---

## 2026-09-07 — Docs: first-wave platform doors shipped

**Shipped in tree (docs only this entry):** Bus / `Store.shared` / `shelf-manifest`; Net default User-Agent + built-in `weather`; share → MainActivity + ClipData; `Jobs.registerBackgroundTask` + headless `__shelfBackgroundMode`. README Status + Future rewritten — no Guard-as-current-blocker; Agent D (usage/overlay/notification/launch) and laptop bridge remain future.

**Storage compat:** additive only. Shared data under shell `_shared:…`; existing tool `Store.ns` / `_apps` / `_jobs` arm list / `_connections` untouched. No wipe on upgrade.

**File into:** `Projects/Shelf.md` (status + remaining doors). Guard/FocusGate is not the active Shelf milestone.

---

## 2026-09-07 — PR-B2: Jobs.registerBackgroundTask + headless wake

**Shipped:** `Jobs.registerBackgroundTask` / `cancelBackgroundTask` / `backgroundCheckComplete` / `listBackgroundTasks`. Registry is additive under `_jobs` key `bgTasks` (does not touch `list` / Jobs.arm). BackgroundRunner marks `pendingWake` on tick (~15m floor); on open/resume `runDue` loads tool HTML hidden with `__shelfBackgroundMode`, same ToolAPI seal as run.html; complete or 45s timeout tears down. Audit `kind: jobs` action `background` (id, ok/fail). Sealed in ToolAPI + bridge + shelf-bridge; docs AGENTS/manual; example `examples/jobs-background.html`; tests in jobs + tool-seal.

**Compat:** no Store.ns key format change; no wipe of `_apps` / `_jobs` arm list / `_connections`; notify-only Jobs.arm path unchanged; no WebView clear on upgrade. Phone.notify uses `__ShelfAudit` so it survives lockParent during wake.

**Verify:** `npm test` (jobs + tool-seal); on device load example → Register → background Shelf → reopen → notification / Activity line / `lastBgCheck` in Store.

---

## 2026-09-07 — Agent A: Bus + Store.shared + shelf-manifest

**Shipped:** `Store.publish` / `Store.shared` under shell-only `_shared:…` (grants in `_shared:__grants`). `Bus.publish` / `Bus.on` / `Bus.get` with last-value retain (`_shared:__bus:…`), Audit `kind: shared|bus` (sizes only). `application/shelf-manifest` parsed/applied on My files save like shelf-job. Sealed in ToolAPI + bridge. Docs in AGENTS/manual. Tests: grant required, empty-bus degrade, last-value retain.

**Compat:** no change to `Store.ns` key format, existing tool/`_apps`/`_jobs`/… keys, Guard/Jobs/Net/Phone seals for old APIs. Tools without a manifest behave as before; new APIs fail closed without grants.

**Verify:** `npm test` (esp. `tests/bus-shared.test.js`); two My files tools with matching publish/consume; Activity shows shared/bus lines.

---

## 2026-09-07 — Agent C: share → MainActivity + ClipData

**Shipped:** Incoming share/VIEW/PROCESS_TEXT filters now target `com.rohan.shelf.MainActivity` (not bare `BridgeActivity`). CI patch `scripts/patch-android-share-mainactivity.py` keeps `singleTask` + `configChanges`, injects filters if missing, `tools:node=remove` on BridgeActivity. `IncomingPlugin` adds ClipData fallback and prefers EXTRA_TEXT URL when stream is image-only. Manifest-only — no Store/WebView/`_apps` wipe. `run.html` srcdoc guard deferred (MainActivity configChanges should suffice).

**Verify:** share YT/IG with a tool open; rotate on normal + post-share session — tool must not remount.

---

## 2026-09-07 — PR-B1: Net User-Agent + weather built-in

**Shipped:** Default `User-Agent: Shelf (local HTML tool shell)` on `Net.raw` / CapacitorHttp unless service or opts already set one (GitHub keeps `Shelf`). Built-in `weather` → `https://api.weather.gov` (no key, `Accept: application/geo+json`). Connections load/remove skip overwriting or wiping built-ins if a stale user `weather` row exists in Store. Docs in AGENTS/manual; unit + live smoke tests.

**Not in this PR:** `Jobs.registerBackgroundTask` / headless wake (PR-B2).

**Grove:** `Net.call('weather', '/points/{lat},{lon}')` then `Net.call('weather', pathname of properties.forecast)`.

---

## 2026-09-04 — One-liner + implementation plan (4 agents)

**One-liner:** Shelf is the bridge and the ledger — HTML tools reach phone powers they'd never get alone; every door is tracked.

**Agents (parallel where noted):**
1. **JS platform** — `Bus` / `Store.shared` / `shelf-manifest`; rename plan for network vs Focus; Guard HTML stub + `Focus.arm` JS API (persist only until native lands).
2. **Native doors** — usage stats → overlay → notification policy → launch intercept; ask/grant + Activity; enforce armed policy with WebView dead.
3. **Background wake** — headless (or lighter) tool re-eval; `registerBackgroundTask` / `__shelfBackgroundMode` / `Phone.notify` / `backgroundCheckComplete`; native User-Agent on `Net`.
4. **Tool doors + bugs** — register `weather`; Grove frost path; share-in reliability; orientation reload fix.

**Out of band:** laptop↔phone bridge — Claude, separate plan. Shelf = phone client only.

**Seq:** 1∥ early 2; Guard HTML can start on 1's stub; real Guard needs 2; Grove frost needs 3+4; intent-aware Guard needs 1+2.

---

## 2026-09-04 — Platform gaps brain dump (Guard + Grove + bridge)

**File into:** `Projects/Shelf.md`, `Projects/Guard.md`, `Projects/_Shared/Shelf-Platform/Declared-Intent.md`, Grove frost note if one exists.

**Four gaps (not built):**
1. **Capability surface** — HTML tools need native reach (overlay other apps, usage/settings, mute/block notifications, intercept launches) via ask/grant, not hardwired per-tool. First consumer: Guard HTML tool inside Shelf. (Name clash: existing `guard.js` = network allow-list.)
2. **Cross-tool bus** — `Bus` + `Store.shared` + `shelf-manifest` (already designed in README).
3. **Background re-eval** — `Jobs.arm` only delivers pre-written text; Grove frost needs headless tool wake (`__shelfBackgroundMode`), `Jobs.registerBackgroundTask`, `Phone.notify` from background, `backgroundCheckComplete`. Also: register `weather` + native NWS User-Agent; share-in (IG/YT) unreliable; dynamic API registration without hardwire; future audio in→out; orientation reload bug.
4. **Laptop↔phone bridge** — out of Shelf; Claude planning separately. Shelf stays phone client.

**Current work:** Guard HTML (policy UI) — blocked on native primitives (#1). README Future section rewritten to match.
