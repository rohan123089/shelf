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
| `counter.html` | Smallest useful tool — Store, a notification, one API call |
| `checkin.html` | A real tool — location, reminders, hours on site |
| `jobs-ping.html` | Background job declared in the HTML (`application/shelf-job`) |
| `messages.html` | Read SMS via `Phone.messages` (Set up → Messages) |
| `gmail-inbox.html` | List Gmail via `Net.call('gmail', …)` (Accounts → Google) |
| `share-receiver.html` | Receive shares from other apps (`application/shelf-share`) |

When loaded through My files, Shelf injects `Store`, `Phone`, `Net`, `Keys`, `Accounts`, and
`guard.js`. Do not put `<script src="../lib/...">` tags in a loaded tool — the
Capacitor bridge only exists on the parent page.
