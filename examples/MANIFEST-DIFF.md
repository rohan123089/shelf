# Manifest diff — phone collector plumbing

Sideload personal build. **`READ_SMS` and `RECEIVE_SMS` are Play-restricted** — do not ship this APK to Play as a general app.

## Added permissions

| Permission | Where | Why |
|------------|--------|-----|
| `android.permission.RECEIVE_SMS` | [android/app/src/main/AndroidManifest.xml](../android/app/src/main/AndroidManifest.xml), [plugins/messages/.../AndroidManifest.xml](../plugins/messages/android/src/main/AndroidManifest.xml) | Wake on new SMS (sideload). Marks dirty flag; Jobs catch-up drains it. |
| `android.permission.CAMERA` | app `AndroidManifest.xml` | Explicit runtime camera prompts for capture / OCR. |

Already present (unchanged): `READ_SMS`, `READ_CONTACTS`, `POST_NOTIFICATIONS` (via LocalNotifications), calendar, location, etc.

## Added intent-filters

| Filter | Where | Why |
|--------|--------|-----|
| `VIEW` + `BROWSABLE` + `android:scheme="shelf"` | MainActivity in app manifest | Future tool / OAuth-style callbacks via `shelf://…`. Does **not** replace AppAuth `com.rohan.shelf:/`. |
| `SMS_RECEIVED` receiver | `@shelf/messages` plugin manifest | `SmsReceivedReceiver` for RECEIVE_SMS wake. |
| `SEND` / `SEND_MULTIPLE` / `PROCESS_TEXT` / HTML `VIEW` | **MainActivity** via `@shelf/incoming` + `scripts/patch-android-share-mainactivity.py` | Must not land on a bare `BridgeActivity` (no `configChanges`) — that caused flaky IG/YT shares and rotate-reload. |

**Share / orientation (Agent C):** Incoming declares filters on `com.rohan.shelf.MainActivity`. CI patch after `cap sync` (1) keeps `launchMode=singleTask` + full `configChanges`, (2) injects filters onto MainActivity if missing, (3) `tools:node="remove"` on bare `BridgeActivity`. Manifest-only — does not clear IndexedDB / WebView / `_apps`. If MainActivity rotate still remounts a tool, second pass is `www/apps/run.html` srcdoc guard (not required for the BridgeActivity bug).

## New native module

- `@shelf/ocr` — ML Kit Latin text recognition on-device (`plugins/ocr`). No network.

## Guarantees that still do not hold

- Exact daily notification time under Doze — use `Phone.remind` + Jobs catch-up on open; `Phone.alarm` for Clock-hard wake.
- Instant SMS → outbox while the process is killed and OEM kills receivers — dirty flag + next open / ~15 min BackgroundRunner tick still collect.
- RCS / Google Messages chat bubbles — not in the SMS provider; use share for those only.
