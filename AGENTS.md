# Shelf

The contract for building apps in this project lives at **[`www/AGENTS.md`](www/AGENTS.md)**.

Read it in full before writing or changing anything in `www/`. It covers the shared
data layer, the API layer, the phone layer, and the two rules that are enforced at
runtime rather than by convention:

- **Apps never reach outside on their own.** `guard.js` blocks any `fetch` to a host
  that isn't declared in `lib/services.js`. The only door out is `Net.call()`.
- **Everything that goes through that door is logged.** `audit.js` records who called,
  where it went, which direction the data moved, and how much — never the contents.

Setup, sharing, and the day-to-day loop are in [`README.md`](README.md).
