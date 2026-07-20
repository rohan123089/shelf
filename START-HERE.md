# Getting Shelf onto your phone

Written for someone who has never done this. Follow it in order. Don't skip.

**Time:** about 40 minutes, most of it waiting.  
**Cost:** nothing.  
**What you need:** a computer for about 15 minutes, then just your phone.

You are installing the **shell** once. After that you add HTML **tools** on the phone
whenever you want — no rebuild.

---

## Step 1 — Get the files

Download every file from the chat into one folder. Call it `shelf`.

**The folder structure matters.** It has to look exactly like this:

```
shelf/
├── package.json
├── package-lock.json
├── capacitor.config.json
├── README.md
├── START-HERE.md
├── AGENTS.md
├── .gitignore
├── examples/
│   ├── README.md
│   ├── counter.html
│   └── checkin.html
├── assets/
│   ├── icon.png
│   ├── splash.png
│   └── splash-dark.png
└── www/
    ├── index.html
    ├── AGENTS.md
    ├── apps/
    │   ├── activity.html
    │   ├── connect.html
    │   ├── keys.html
    │   ├── loader.html
    │   ├── manual.html
    │   └── run.html
    └── lib/
        ├── audit.js
        ├── connections.js
        ├── guard.js
        ├── keys.js
        ├── manual.js
        ├── net.js
        ├── phone.js
        ├── secrets.example.js
        ├── services.js
        ├── shell.css
        └── store.js
```

If a file is in the wrong folder, the app opens to a blank white screen. That's the
only thing that really goes wrong at this step.

Don't worry about `.github/workflows/build.yml` yet — you'll make that one by hand in
Step 4, because folders starting with a dot are awkward to upload.

---

## Step 2 — Make a GitHub account

Go to **github.com** and sign up. Free. Skip anything it tries to sell you.

GitHub is going to be the machine that builds your shell. You don't need to understand
it beyond that.

---

## Step 3 — Put the files on GitHub

1. Click the **+** in the top right → **New repository**
2. Name it `shelf`
3. Choose **Private**
4. **Do not** tick "Add a README file"
5. Click **Create repository**

You'll land on a mostly empty page. Find the link that says
**uploading an existing file**.

Now drag your `shelf` folder onto that page. Not the files — **the folder itself**, so
the structure is kept. Wait for the list to fill in. Check that `www/lib/store.js` is
in the list. If you only see loose files with no folders, you dragged the wrong thing —
start over and drag the folder.

Scroll down, click **Commit changes**.

---

## Step 4 — Add the build instructions

This is the file that tells GitHub how to make your app.

1. On your repo page, click **Add file** → **Create new file**
2. In the filename box at the top, type exactly:

   ```
   .github/workflows/build.yml
   ```

   As you type each `/`, the box will split into folders on its own. That's correct.

3. Open `build.yml` from the chat, copy **all** of it, paste it into the big box
4. Scroll down, click **Commit changes**

**The moment you do this, GitHub starts building your shell.**

---

## Step 5 — Wait

Click the **Actions** tab at the top of your repo.

You'll see a job running with a spinning yellow dot. Give it **10 to 15 minutes** the
first time — it's downloading Android's entire build system. Later builds take about 4.

- **Yellow dot** = working. Go do something else.
- **Green tick** = ready. Go to Step 6.
- **Red X** = something failed. Go to "If it goes red" at the bottom.

---

## Step 6 — Install it

**Do this part on your phone.**

1. Open your repo in your phone's browser (github.com → your repos → shelf)
2. Tap **Releases** (right-hand side, or under the ⋯ menu on mobile)
3. Tap the newest one
4. Tap **`Shelf.apk`**
5. It downloads. Tap the download notification.
6. Android says *"For your security, your phone isn't allowed to install unknown apps
   from this source."* Tap **Settings** → turn on **Allow from this source** → go back.
   **It only ever asks once.**
7. Tap **Install**

Done. It's in your app drawer, with the icon.

---

## Step 7 — First launch

Open it. It asks for **notifications** and **calendar**. Say yes to both.

Then try these, in order, to prove each layer works:

1. **My files** → add `examples/counter.html` from your computer (or paste it) → **Open**
   → **Notify me now.** A notification appears. → the phone bridge works.

2. Still in that tool → **Call an API.** It tells you how many ayahuasca papers PubMed has.
   → the network layer works, with no key and no setup.

3. Go back → **Activity.** Those calls are listed, with where they went.
   → the log works.

4. **What tools can do** → **In plain words** → try a few **Try it** buttons.
   → you can see every door without reading code.

If those work, the shell works. From here on you only write tools and load them.

---

## From now on

**To make a tool:** write an HTML file → **My files** → add it. Seconds, not minutes.
See `examples/` and `www/AGENTS.md`.

**To change the shell** (rare): edit a file under `www/lib/` or a shell screen, commit,
wait ~4 minutes, install the new release over the old one. **Your data survives an
update.** It does not survive an uninstall — back up first, from the home screen.

**To build shell changes faster:** the computer path in `README.md`. Ten seconds per
change instead of four minutes.

**To make it a proper signed app:** the keystore section in `README.md`. Do this before
you give the app to anyone else, and read the warning — it's the one step you can't undo.

---

## If it goes red

The first build failing is normal and is not your fault. Almost always it's one
package complaining about one line in a config file.

1. Click the red X → click the failed job
2. Scroll to the bottom, to the red text
3. Copy it
4. Paste it to Claude and say "my Shelf build failed"

It'll be one line to fix. Then commit the fix and it builds again on its own.

**Things that are not the build failing:**
- Yellow "deprecated" warnings during install — ignore, always there
- The app opening to a white screen — a file is in the wrong folder. Recheck Step 1.
- "App not installed" on your phone — older CI builds each signed with a different
  key (so updates never stuck). Current builds pin one key and verify it. Back up,
  uninstall, install the newest release once; Get update should work after that.
  If a fresh install (no Shelf on the phone) still fails, that is not a signature
  problem — open an issue with your Android version.
