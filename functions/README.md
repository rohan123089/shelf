# Shelf Cloud Functions

Shared Firebase project for **inbound wake** (FCM) and **HTTPS** that HTML tools call via `Net.call('shelf_fn', path, opts)`.

## Setup (once)

1. Create a Firebase project (or use an existing one). Enable **Cloud Messaging**.
2. Add an **Android** app with package `com.rohan.shelf`. Download `google-services.json`.
3. Put the JSON in GitHub Actions secret `SHELF_GOOGLE_SERVICES_JSON` (raw file contents, or base64 — see build workflow).
4. Set the invoke key:

```bash
firebase functions:secrets:set SHELF_FN_KEY
# then bind it on each function, or export SHELF_FN_KEY for local emulator
```

For a first deploy without secrets manager, you can also set `SHELF_FN_KEY` in the function environment in the Firebase console.

5. Update `.firebaserc` with your project id.
6. Deploy:

```bash
cd functions && npm install && cd ..
firebase deploy --only functions
```

7. On the phone: **Connect → Advanced** → paste the same key under **Shelf functions**.
8. Bake (optional) `SHELF_FN_BASE` = `https://us-central1-<project>.cloudfunctions.net` so the APK knows the base URL without Connections.

## Hardening

- The key is compared in constant time (`crypto.timingSafeEqual` over SHA-256 hashes). Repeated wrong keys from one client get `429`.
- CORS is **off** unless you set `ALLOWED_ORIGINS` (comma separated origins, or `*`). The phone calls from native code and does not need it.
- `channel` must match `[A-Za-z0-9_-]{2,64}`; `token` is length- and charset-checked; `title` ≤ 100, `body` ≤ 500, `kind` ≤ 32, `app` ≤ 64.
- Rate limits are per function instance, in memory. They slow abuse; they are not a quota. Use Firebase App Check or Cloud Armor if you need more.
- Server errors return a generic message; details go to the function log.
- Rotate the key by setting the secret again and pasting the new one under Connect → Advanced.

## Envelope

Every wake uses the same FCM data shape (string values):

```json
{
  "channel": "pi",
  "kind": "ping",
  "title": "Pi online",
  "body": "wlan0 up",
  "app": "pi-boot"
}
```

## Add another function

1. Implement logic in `index.js` (or `lib/`).
2. When the phone should wake, call `pushToChannel(channel, envelope)` from `lib/push.js`.
3. Optionally `exports.myFn = onRequest(...)` and assert `X-Shelf-Fn-Key`.
4. Tools call: `await Net.call('shelf_fn', '/myFn', { body: { ... } })`.

Do **not** open a second FCM path inside Shelf. Live sites with their own Firebase keep their data there; to wake the phone they `POST /push` here.

## Pi curl

```bash
curl -sS -X POST "$SHELF_FN_BASE/ping" \
  -H "Content-Type: application/json" \
  -H "X-Shelf-Fn-Key: $SHELF_FN_KEY" \
  -d '{"channel":"pi","title":"Pi online","body":"boot"}'
```

Subscribe the phone to channel `pi` under **Connect → Inbound** first.
