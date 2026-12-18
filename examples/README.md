# Examples

These are **tools**, not part of the Shelf shell.

They do jobs for a person — log hours, count taps. The shell only lends them powers
(notify, calendar, keys, APIs) and gets out of the way.

## How to use them

1. Open Shelf on your phone → **My files**.
2. **Add a tool** and pick the `.html` file (or paste its contents).
3. Open it. Edit the file on your computer, add it again when you want a new version.
4. Delete it from My files when you are done with it.

You do **not** copy these into `www/apps/`. You do **not** add them to the home screen
list. That list is the shell's controls and it stays closed.

| File | What it shows |
|------|----------------|
| `starter.html` | **Start here.** The canonical shape a builder AI copies: one namespace, guarded handlers, a built-in API call, a phone call that fails readably |
| `counter.html` | Smallest useful tool — Store, a notification, one built-in API call |
| `need-api.html` | Custom API via `application/shelf-need` + `Net.call` (no fetch, no key in file) |
| `checkin.html` | A real tool — location, reminders, hours on site |
| `jobs-ping.html` | Background job declared in the HTML (`application/shelf-job`) |
| `messages.html` | Read SMS via `Phone.messages` (Set up → Messages) |
| `gmail-inbox.html` | List Gmail via `Net.call('gmail', …)` (Connect → Google) |
| `widget-hours.html` | Home-screen widget (`application/shelf-widget`) + opens from phone search |
| `share-receiver.html` | Minimal share demo (`application/shelf-share`) |
| `shelf-inbox.html` | Catch-all inbox — Share / select text / paste / pick CSV (Keep, Claude, banks, RCS text) |
| `focus.html` | Block or redirect apps on a schedule — all policy in the file; Shelf only enforces (`Phone.launchRules` / `launchLock` / `apps`) |
| `focus-reason.html` | The “why do you need it?” gate Focus redirects to past a limit — grants a few minutes with `Phone.launchAllow` |

### APIs in one minute

1. Built-in: `await Net.call('pubmed', '/path', { params })` — never `fetch()`.
2. New host: put `<script type="application/shelf-need">{ … }</script>` in the HTML, save under My files, then `Net.call('that-id', …)`.
3. Keys: Connect → Advanced. Cloud mail/GitHub: Connect → Sign in. Never put secrets in the file.

When loaded through My files, Shelf injects `Store`, `Phone`, `Net`, `Keys.has`, `Accounts.has`, and
`guard.js`. Do not put `<script src="../lib/...">` tags in a loaded tool — the
Capacitor bridge only exists on the parent page.
