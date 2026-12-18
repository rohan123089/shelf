# Shelf

The contract for building **tools** in this project lives at
**[`www/AGENTS.md`](www/AGENTS.md)**.

Shelf is a shell. Tools are HTML files you load on the phone. Read the contract in full
before writing or changing anything in `www/`. Building a tool? Start at **Quick start for a
builder AI** in that file and copy [`examples/starter.html`](examples/starter.html). It covers the shared data layer, the API
layer, the phone layer, background Jobs, inbound Inbox (FCM), and the two rules enforced
at runtime:

- **Tools never reach outside on their own.** `guard.js` blocks any `fetch` to a host
  that isn't declared in `lib/services.js` / Connections. The only door out is `Net.call()`.
- **Everything that goes through that door is logged.** `audit.js` records who called,
  where it went, which direction the data moved, and how much — never the contents.

Capabilities (including how HTML tools schedule automatic work) are listed in
[`www/lib/manual.js`](www/lib/manual.js). Setup and the day-to-day loop are in
[`README.md`](README.md).
