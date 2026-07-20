# Live sites + AI prompts

## On the phone (preferred)

Shelf → **What tools can do** → **For an AI**:

1. **Copy live-website prompt** — paste into your Firebase / website project chat.
2. **Copy HTML-tool prompt** — paste when building a single `.html` My files tool.
3. **Copy fix-hang prompt** — when an HTML tool’s `fetch` hangs.

Those prompts include the full capability list from `lib/manual.js`.

## Bridge setup (short)

1. Copy [`www/vendor/shelf-bridge.js`](../www/vendor/shelf-bridge.js) → `/shelf-bridge.js` on hosting.
2. In `app.html` before app scripts: `<script src="/shelf-bridge.js"></script>`
3. Notify when inside Shelf:

```js
const info = await Shelf.ready();
if (info.embedded) {
  await Shelf.notify('Monthly Question', 'Still sitting with this month?');
}
```

4. Phone: My files → **Open live site** → your `https://…` URL.

You do **not** need a Firestore Connection in Shelf for sync when the live site uses the
Firebase SDK. Bridge notifications are local (Shelf → Android), not FCM.
