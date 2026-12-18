## Status: 🟢 live
_Last updated: 2026-09-07_

**One-line:** Shelf is the bridge and the ledger — HTML tools reach phone powers they'd never get alone; every door is tracked.

**Built / working:**
- Core shell: `Store`, `Phone`, `Net`, network allow-list (`guard.js`), Activity log for all network calls
- Cross-tool: `Bus`, `Store.shared` / `Store.publish`, `application/shelf-manifest` (shell `_shared:…` only; existing tool Store untouched); opt-in `bus.wake` / `wake` → `__shelfWake`
- Net: default User-Agent on outbound HTTP; built-in `weather` (NWS, no key)
- Jobs: `Jobs.registerBackgroundTask` + headless wake (`__shelfBackgroundMode`) alongside notify-only `Jobs.arm`
- Share → `MainActivity` + ClipData (share sheet / select-text / PROCESS_TEXT)
- Phone doors: `Phone.usage` / `usageActive`; `Phone.notifyMute` / `notifyUnmute`; `Phone.overlayShow` / `overlayHide`; `Phone.launchArm` / `launchDisarm` (`@shelf/launch`); `Phone.settingsOpen` / `Phone.grayscale` (`@shelf/display`)
- CI builds the Android APK via `.github/workflows/build.yml` (no-computer install path)
- Local dev install path via Capacitor + Android Studio
- Hosts Mise, Sift, Monthly Question (via `shelf-bridge.js`), QR generator, "My Summer" tracker
- `.cursor/rules/second-brain.mdc` — Cursor logs sessions to `SESSION_LOG.md`

**Not built / known issues:**
- Automatic grayscale write needs one-time `adb shell pm grant … WRITE_SECURE_SETTINGS` (or toggle Color correction by hand via `settingsOpen`)
- Laptop ↔ phone bridge (not Shelf's job; planned separately)
- Home screen redesign ("shelf of objects on planks" metaphor) in progress
- Money + Digest Hub phone-side collector role still being extended
- Landscape↔portrait may still remount some tools in edge cases

**Current focus:**
- HTML tools using hard doors via `Phone.requireDoor` / examples (`deep-focus`, `home-assistant`)
- Keep storage upgrades additive — no wipe of existing tool / `_apps` / `_jobs` data

**Next steps:**
- [ ] Wire Nest/Google Home devices through Home Assistant (or laptop Matter hub)
- [ ] Roll Cursor↔vault bridge to other `C:\Projects` folders
- [ ] Laptop↔phone bridge — planned separately (not Shelf's job)

---

<!-- Existing README/setup content goes below this line -->

# Shelf

A shell that lends your HTML tools real phone powers — notify, calendar, location,
keys, APIs — and stays out of the way.

Set the shell up once. Then make tools forever. The measure is how many seconds pass
between "I wrote an HTML file" and "it's running on my phone."

---

## Two ways to get the shell on your phone

**The no-computer way.** Put this folder in a GitHub repo. GitHub builds the `.apk` and
posts it under **Releases**. Open that page on your phone, tap the file, install.
`.github/workflows/build.yml` is already here.

Rebuilds take about five minutes — fine for shipping a shell change, poor for fiddling
with a tool. **Tools don't need a rebuild:** add them on the phone under **My files**.

**The computer way.** Below. Ten seconds per shell change. Worth setting up once. You can
do both; they don't conflict.

---

## Setting the shell up on a computer

About twenty minutes. You only do this once.

**1. Install the two tools.**

- [Node.js](https://nodejs.org) — take the big green button, click through.
- [Android Studio](https://developer.android.com/studio) — big download, ~10 GB. Open it once when it finishes and let it install whatever it asks for.

**2. Open a terminal in this folder and paste these lines.**

```
npm install
npx cap add android
npx cap sync android
```

**3. Turn on developer mode on your phone.**

Settings → About phone → tap **Build number** seven times. Then Settings → System → Developer options → turn on **USB debugging**. Plug the phone into the computer with a cable and tap **Allow** when it asks.

**4. Open the project and press play.**

```
npx cap open android
```

Android Studio opens. Your phone appears in the dropdown at the top. Press the green ▶.

Shelf installs. It's in your app drawer. That's the shell — you never do this again for
day-to-day tools.

---

## Day to day: make a tool

1. Write (or edit) an HTML file — start from `examples/counter.html` if you want.
2. On the phone: **My files** → **Add a tool** → pick the file (or paste the HTML).
3. Open it. It has `Store`, `Phone`, `Net`, and the same guard as everything else.
   Optional: **Add to home screen** puts an Android launcher shortcut for that tool.
4. To leave a tool: press back, or tap the small bar at the very top edge → **Shelf**.
   That bar is the only chrome Shelf puts over a tool, and it fades out of the way.

No sync wait for local edits. When you change the file on this computer, add it again
(same name replaces). To keep a tool in a repo and refresh it on the phone: **Connect** →
**Sign in with GitHub**, then **My files** → **Pick from GitHub**. Public repos work without
sign-in; private ones need the GitHub sign-in (or a baked update token).

### Share into Shelf (from other apps)

Shelf already appears in Android’s **Share** sheet and in the **select text** menu
(Keep, Messages, Claude, Chrome, bank apps, …).

1. Rebuild/install after Incoming plugin changes (`npx cap sync android`, then ▶).
2. Load `examples/shelf-inbox.html` under **My files** (auto-opens on share).
3. From another app: **Share → Shelf**, or select text → **Shelf**.

Use that path for anything with no API (Keep notes, Claude chats, RCS bubbles, bank CSV).
Gmail / Tasks / SMS / calendar still use `Net.call` / `Phone.*` when available.

### Live websites (Firebase, etc.)

For an app that already lives on the web and needs its own cloud (Firebase Auth/Firestore)
**and** phone powers (notifications, camera, …): **My files** → **Open live site**. Shelf
embeds the real URL. Copy `www/vendor/shelf-bridge.js` into that project and call
`Shelf.notify(…)` when embedded. Same URL still works in a normal browser.

Google popup login does not work inside that embed — sign in once under Connect (or the
bar behind the top-edge handle), then the site uses `Shelf.authCredential('google')` for Firebase. See
[`examples/HOSTED-SITES.md`](examples/HOSTED-SITES.md).

**AI prompts:** on the phone, **What tools can do** → **For an AI** → **Copy live-website
prompt** (HTML file tools use a different button). Details:
[`examples/HOSTED-SITES.md`](examples/HOSTED-SITES.md).

### Updating the shell (Get update)

On the home screen, **Get update** downloads the newest `Shelf.apk` from GitHub Releases
and opens the Android installer — no browser, no hunting for files.

Because the repo is private, the phone needs read access to Releases. Prefer
**Connect → Sign in with GitHub**. Or bake a read-only token:

1. GitHub → Settings → Developer settings → Fine-grained personal access token  
2. Access: only the `shelf` repo · Permissions: **Contents: Read**  
3. Repo → Settings → Secrets and variables → Actions → New secret  
   Name: `SHELF_UPDATE_TOKEN` · Value: that token  

The next build bakes it in. After you install **that** build once (last manual APK),
**Get update** works on its own.

Rebuild / sync only when you change the **shell** (`www/lib/`, shell screens). Then
push to `main`, wait for Actions, tap **Get update**.

The full contract is `www/AGENTS.md`. Capabilities are in `www/lib/manual.js` and on
**What tools can do**.

---

## Your data

Everything lives on the phone. Nothing goes anywhere.

**Which means: if you uninstall the app, the data goes with it.** The home screen has a **Back up** button that writes one file with everything in it. Use it. Put it in Drive.

Moving data from an old browser version of a tool: open that tool inside Shelf once and run `await Store.adoptLocalStorage('yournamespace')` in the console.

---

## Connect, keys, and APIs

**Connect** is the main screen: phone permissions, then **Sign in or Skip** for Google
(Gmail), Microsoft (Outlook / school mail), and GitHub. Advanced · AI keys is optional —
Gemini, Claude, and OpenAI still need each person’s own API key (Open AI Studio / Console);
signing into those websites with Google does not unlock them here.

**Keys** is the quiet paste list (mostly Advanced). Prefer Connect for sign-in.

To add a new API you can either edit `www/lib/services.js` on the computer, or — better — use the **Connections** screen. Add it from your phone, no rebuild. It shows up on Keys when it needs a pasteable key.

**Already in there, working, with no key at all:** OpenAlex, Europe PMC, Unpaywall, Semantic Scholar, ClinicalTrials.gov, RxNorm, openFDA, the NPI registry, Crossref and PubMed.

**About Google Maps.** `Phone.directions('DuPage PADS')` opens the map app — free, no key, no billing. Only use the paid Maps services when a tool needs the *data* (coordinates, travel times) rather than a map on screen. And if you do build a Maps key into the shell, restrict it first: Google Cloud Console → Credentials → your key → Android apps → add `com.rohan.shelf` and your signing certificate's SHA-1.

**One rule, and it matters.** You can build a key *into* the shell so nobody has to paste anything — but the app is just a file, and anyone you send it to can unzip it and read that key in about a minute. So build in only the keys that are free or locked down. **Never build in a key that bills you per request** — OpenAI, Claude, Gemini. Those, each person adds their own under Connect → Advanced. The warning is written at the bottom of `services.js` too.

Builder (once): bake OAuth client ids via Actions secrets `GOOGLE_ANDROID_CLIENT_ID`,
`MICROSOFT_ANDROID_CLIENT_ID`, `GITHUB_OAUTH_CLIENT_ID` (+ `GITHUB_OAUTH_CLIENT_SECRET`
for GitHub), or paste them under Connect → builder section. Do **not** use Connect sign-in
for calendar, contacts, or SMS — those stay under phone permissions.

---

## Knowing what your tools are doing

**Nothing gets out on its own.** If a tool tries to call a website that isn't declared in `lib/services.js` or Connections — a tracking script, a CDN link, quietly phoning home — the call fails. There is exactly one way out: `Net.call()`.

**Everything that does get out is written down.** There's an **Activity** screen. Every API call, every calendar read, every notification, every time a key or account was used, every blocked attempt. Who, where, which way, how much, whether it worked — never what was in it.

---

## Handing this to Cursor or Claude

**What tools can do** on the phone has a copy button for a full brief. The real contract is `www/AGENTS.md`. Cursor reads it on its own if you open this folder. Capabilities: `www/lib/manual.js`.

---

## Making it a real, signed app

Until you do this, GitHub builds a **debug** app. It installs and runs fine, but it's signed with a throwaway key — it can't go on the Play Store, and it isn't really *yours*.

**Read this part before you do it, because one thing here is permanent.**

Your app is identified by a signing key. Android will only let a new version install over an old one if it's signed with **the same key**. Lose that key and you can never update the app again — not for you, not for anyone you've sent it to. They'd have to uninstall (losing their data) and start over. There is no recovery, no reset, no support line. Back it up somewhere you will still have in five years.

**Why do it soon:** the debug key is in this repo (`scripts/debug.keystore.b64`, password `android`). Anyone can sign an APK with it and Android will accept that APK as an update to a debug-signed Shelf, with every power Shelf has. A private key closes that. CI warns on every debug-signed build until you add one.

**Easiest — one script, on your computer** (needs a JDK; it ships with Android Studio):

```
scripts/make-release-keystore.sh            # writes ~/shelf-signing/
scripts/make-release-keystore.sh --set-secrets   # also sets the three GitHub secrets via gh
```

It makes a random password, writes the key outside any git folder, and prints the certificate fingerprint. Then **back up that folder**. If you have an older debug-signed Shelf on a phone, uninstall it once before installing the first release-signed build (Android won't let a different key update it).

**By hand instead — make the key:**

```
keytool -genkey -v -keystore shelf.jks -alias shelf \
        -keyalg RSA -keysize 2048 -validity 10000
```

It asks for a password and your name. Keep both.

**Give it to GitHub:**

```
base64 -w0 shelf.jks          # copies out as one long line
```

In your repo → Settings → Secrets and variables → Actions → New secret. Add three:

| Name | Value |
|---|---|
| `KEYSTORE` | that long base64 line |
| `KEYSTORE_PASSWORD` | the password you chose |
| `KEY_ALIAS` | `shelf` |

That's it. The next build is a proper signed release. Nothing in the workflow changes — it notices the key and switches on its own.

**Then put `shelf.jks` somewhere safe and don't lose it.** Not in the repo — it's in `.gitignore` for a reason.

---

## The icon

`assets/icon.png` (and optional `icon-foreground.png` / `icon-background.png` for Android adaptive icons) plus `splash.png` live in `assets/`. CI generates launcher icons **after** it creates the Android project — the next push to `main` picks up changes. Nothing else to do.

**Get update says “App not installed”:** older GitHub builds each used a *different* signing key (so every update looked like a foreign APK). That is fixed — CI now pins and verifies one debug keystore. One last time: **Back up → uninstall Shelf → install the newest `Shelf.apk` from Releases**. After that build, Get update should install over itself. If you still see the error on a *fresh* install (nothing on the phone), say so — that is a different bug.

---

## Sharing it with someone

The shell is a file — an `.apk`. Android Studio → **Build → Build Bundle(s)/APK(s) → Build APK(s)**. Send them the file, they tap it, they install it. Free, no store, no account.

That works fine for a few people. If it ever needs to go to a whole class, that's the Play Store: $25 once, and a review process. Nothing about the shell has to change. They bring their own tools via My files.

---

## Alarms and other phone doors

`Phone.remind()` schedules a notification. `Phone.alarm('Label', '06:30')` sets a real
Clock alarm. `Phone.openAlarms()` opens the Clock alarm list (Shelf still cannot *read*
those alarms — Android does not allow that).

Clipboard, network, device info, keep-awake, file pick, speak, and listen are also on
`Phone` — see **What tools can do** / `www/AGENTS.md`.

## Background jobs

Tools cannot keep running when you leave them. Instead the HTML **declares** what to do
and when; Shelf stores that and carries it out — on a background tick (~15+ minutes while
Shelf is backgrounded, notify steps), and fully when you open Shelf again.

Put a schedule in the file itself:

```html
<script type="application/shelf-job">
{ "id": "morning", "when": "08:00", "repeat": "day",
  "steps": [{ "do": "notify", "title": "Morning", "body": "Check in" }] }
</script>
```

My files arms those blocks on add/update. Or call `Jobs.arm({ ... })` from the tool.
Try `examples/jobs-ping.html`. Details: `www/AGENTS.md` → Jobs.

### Inbound (Pi / Cloud Functions)

Shelf has no always-on listener for the outside world. The shell can hold **one** Firebase
Cloud Messaging connection so a Pi (or any Cloud Function) can wake the phone while Shelf
is closed. Activity logs each receive.

1. Deploy `functions/` (see `functions/README.md`).
2. Bake `SHELF_GOOGLE_SERVICES_JSON` + optional `SHELF_FN_BASE` in Actions secrets.
3. On the phone: **Connect → Inbound** — enable push, paste the invoke key, subscribe a channel (e.g. `pi`).
4. Load `examples/inbox-pi.html` under My files, or call `Inbox.subscribe` / `Net.call('shelf_fn', …)` from a tool.

Details: `www/AGENTS.md` → Inbox.

---

## Future development
_Updated 2026-09-07. First-wave platform doors (Bus / shared Store, Net UA + weather, share→MainActivity, headless Jobs) are in the tree — see Status. What remains:_

**Name clash (still true):** `www/lib/guard.js` is the **network allow-list**, not a FocusGate product. If a future HTML tool named Guard lands, rename one before APIs collide.

---

### Native phone doors (Agent D — complete for this plan)

**Shipped:** usage stats; notification policy mute/block; overlay; launch intercept
(`Phone.launchArm` / `launchDisarm`, `@shelf/launch`, AccessibilityService); settings
open + grayscale (`Phone.settingsOpen` / `Phone.grayscale`, `@shelf/display`).
Grayscale *write* needs `adb shell pm grant com.rohan.shelf android.permission.WRITE_SECURE_SETTINGS`
(Android will not grant that via a dialog). Without it, `settingsOpen('daltonizer')`
opens Accessibility for a manual Color correction toggle.

Pattern stays: HTML tools **ask** → Shelf **grants** → Activity **logs**. No Guard/FocusGate product
in the shell.

---

### Still open — laptop ↔ phone bridge

**Not Shelf's job to own.** Shelf is Android-only (phone / Android tablet). Shape: laptop hub ↔
transport (Tailscale or small relay) ↔ clients; Shelf is the phone client. Planning happens
separately. Device-connection / BLE ideas stay deliberate — one transport should serve Shelf,
Sprint, Organizer, Capture.

**Also not Shelf:** tools with a different interaction model (e.g. Bench — always-visible dashboard).

---

### Shipped (do not re-list as gaps)

- **Cross-tool:** `Bus`, `Store.publish` / `Store.shared`, `application/shelf-manifest`; opt-in `bus.wake` / `wake`
- **Background re-eval:** `Jobs.registerBackgroundTask`, `__shelfBackgroundMode`, `backgroundCheckComplete`; publish-driven one-shot wakes via `__shelfWake`
- **Net:** default User-Agent; built-in `weather` (NWS)
- **Share-in:** filters on `MainActivity` + ClipData fallback
- **Usage stats:** `Phone.usage` / `Phone.usageActive` (`@shelf/usage`)
- **Notify policy:** `Phone.notifyMute` / `notifyUnmute` (`@shelf/notify-policy`)
- **Overlay:** `Phone.overlayShow` / `overlayHide` (`@shelf/overlay`)

Minor polish still possible (share edge cases, orientation remounts). Contract details live in
`www/AGENTS.md` / `www/lib/manual.js`.
