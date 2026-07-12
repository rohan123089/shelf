# Shelf

Your HTML apps, in one real Android app, with access to your phone.

---

## Two ways to get it on your phone

**The no-computer way.** Put this folder in a GitHub repo. GitHub builds the app for you and posts the finished `.apk` under **Releases**. Open that page on your phone, tap the file, and it installs. `.github/workflows/build.yml` is already here — you don't have to write anything.

Every time you change a file, GitHub rebuilds and posts a new one. There's a **Run workflow** button on the Actions tab you can tap from your phone.

The catch: a rebuild takes about five minutes, so it's a poor way to fiddle with a colour. It's a good way to ship.

**The computer way.** Below. Ten seconds per change instead of five minutes. Worth setting up once if you're building often — and you can do both; they don't conflict.

---

## Setting it up on a computer

About twenty minutes.

**1. Install the two tools.**

- [Node.js](https://nodejs.org) — take the big green button, click through.
- [Android Studio](https://developer.android.com/studio) — big download, ~10 GB. Open it once when it finishes and let it install whatever it asks for.

**2. Open a terminal in this folder and paste these five lines.**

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

The app installs on your phone. It's in your app drawer. It has an icon. That's the whole thing — you never do any of this again.

---

## Using it after that

Three steps, every time:

1. Edit a file in `www/`
2. In the terminal: `npx cap sync android`
3. Press ▶ in Android Studio

Takes about ten seconds. If you'd rather not type step 2 at all: in Android Studio, **Run → Edit Configurations → Before launch → + → Run External Tool**, point it at `npx` with the arguments `cap sync android`. Now step 2 happens on its own when you press ▶, and you never touch a terminal again.

---

## Adding an app

1. Copy `www/apps/_template.html` and rename it.
2. Add one line to the `APPS` list at the top of `www/index.html`.

Done. `AGENTS.md` has the full rules — hand that file to Cursor or Claude and it will build apps that fit correctly the first time.

---

## Your data

Everything lives on the phone. Nothing goes anywhere.

**Which means: if you uninstall the app, the data goes with it.** The home screen has a **Back up** button that writes one file with everything in it. Use it. Put it in Drive.

Moving data from an old browser version of an app: open that app inside Shelf once and run `await Store.adoptLocalStorage('yournamespace')` in the console.

---

## API keys

There's a **Keys** screen in the app. Paste a key, press **Test**, done. It goes into the phone's encrypted store and never leaves the device. Every app in Shelf can then call that API — they ask for the service by name and the key gets attached for them, so a key is never sitting in any app's code.

To add a new API you can either edit `www/lib/services.js` on the computer, or — better — use the **Connections** screen in the app. Add it from your phone, no rebuild. It shows up on the Keys screen straight away, and it's the only way to let the app reach somewhere new.

That screen also has a **Describe it** mode: say what you want to reach in plain words, Claude drafts the connection, and you read it and tap to add. Nothing is saved and no new website is opened until you do.

**Already in there, working, with no key at all:** OpenAlex, Europe PMC, Unpaywall, Semantic Scholar, ClinicalTrials.gov, RxNorm, openFDA, the NPI registry, Crossref and PubMed. That's most of a research toolkit for free.

**About Google Maps.** `Phone.directions('DuPage PADS')` opens the map app — free, no key, no billing. Only use the paid Maps services when an app needs the *data* (coordinates, travel times) rather than a map on screen. And if you do build a Maps key into the app, restrict it first: Google Cloud Console → Credentials → your key → Android apps → add `com.rohan.shelf` and your signing certificate's SHA-1. That makes the key useless to anyone who pulls it out of the app file. It's the one case where a built-in key is genuinely safe — but only once it's locked.

**One rule, and it matters.** You can build a key *into* the app so nobody has to paste anything — but the app is just a file, and anyone you send it to can unzip it and read that key in about a minute. So build in only the keys that are free or locked down (PubMed, Crossref, a Maps key tied to your app's certificate). **Never build in a key that bills you per request** — OpenAI, Claude, Gemini. Those, each person adds their own. The warning is written at the bottom of `services.js` too, so future-you and Cursor both see it.

---

## Knowing what your apps are doing

Two things run underneath every app, and you don't have to do anything to get them.

**Nothing gets out of the app on its own.** If an app tries to call a website that isn't declared in `lib/services.js` — a tracking script that came along with some code you pasted, a CDN link you forgot to strip, an app quietly phoning home — the call fails. It doesn't get quietly allowed. There is exactly one way out of the app, and that's `Net.call()`, which goes through the key vault.

**Everything that does get out is written down.** There's an **Activity** screen. Every API call, every calendar read, every notification, every time a key was used, every blocked attempt. It shows who called it, where it went, which direction the data moved, how much of it, and whether it worked.

It does **not** record what was in any of it — no keys, no request bodies, no calendar contents. Just sizes. A log of your private data would only be a second copy of your private data.

---

## Handing this to Cursor or Claude

There's a **For agents** screen in the app with a copy button, and the real file is `www/AGENTS.md`. Cursor reads it on its own if you open this folder.

It's the whole contract: every function an app can call, the script tags to load, and the rules that get enforced at runtime. Point an AI at it and what it builds will fit the first time instead of you re-explaining the setup every session.

---

## Making it a real, signed app

Until you do this, GitHub builds a **debug** app. It installs and runs fine, but it's signed with a throwaway key — it can't go on the Play Store, and it isn't really *yours*.

**Read this part before you do it, because one thing here is permanent.**

Your app is identified by a signing key. Android will only let a new version install over an old one if it's signed with **the same key**. Lose that key and you can never update the app again — not for you, not for anyone you've sent it to. They'd have to uninstall (losing their data) and start over. There is no recovery, no reset, no support line. Back it up somewhere you will still have in five years.

**Make the key** (needs a computer once — Java is in Android Studio):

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

`assets/icon.png` and `assets/splash.png` are already there. Replace them with your own (1024×1024 and 2732×2732) and the next build picks them up. Nothing else to do.

---

## Sharing it with someone

The app is a file — an `.apk`. Android Studio → **Build → Build Bundle(s)/APK(s) → Build APK(s)**. Send them the file, they tap it, they install it. Free, no store, no account.

That works fine for a few people. If it ever needs to go to a whole class, that's the Play Store: $25 once, and a review process. Nothing about the app has to change.

---

## Later: a real ringing alarm

`Phone.remind()` handles reminders. If you ever want an alarm that goes off in your **Clock app** and rings through silent mode, that needs about twenty lines of Android code — a small add-on that hands the alarm to the Clock app. Ask Claude for "a Capacitor plugin named Clock that fires `AlarmClock.ACTION_SET_ALARM`" when you want it.

Until then, `Phone.alarm()` quietly sets a reminder instead, so nothing breaks.
