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

## Tile look on the Shelf home screen

Give the site its own box: `await Shelf.tile({ icon: '🌱', color: '#5A6B4E', title: 'Garden', note: 'Soil + frost' })`,
or add `<script type="application/shelf-tile">{ "icon": "🌱", "color": "#5A6B4E" }</script>` to the page and
`shelf-bridge.js` applies it when the site opens inside Shelf. All fields are optional. The look shows after the
first open, and a site can only style its own box.

## Google / Firebase Auth inside Shelf

**Sites you did not build:** Shelf cannot change their Google login. Use **Browser**
(My files row, or the embed’s top-edge bar — tap the handle at the top of the screen).
Sign-in works in Chrome; you do not get Shelf phone powers there. That is the limit —
not a setting you can flip.

**Sites you build:** Google’s own popup and redirect login **do not work** in the
live-site iframe (Google blocks that). Sign in once under Connect or **Google** on the
top-edge bar, then finish Firebase with a credential from the bridge:

```js
import { getAuth, GoogleAuthProvider, signInWithPopup, signInWithCredential } from 'firebase/auth';

const auth = getAuth();

async function signInWithGoogle() {
  const info = await Shelf.ready();
  if (info.embedded) {
    if (!(await Shelf.accountsHas('google'))) {
      await Shelf.accountsConnect('google'); // or use the top-edge bar button
    }
    const { idToken, accessToken } = await Shelf.authCredential('google');
    return signInWithCredential(
      auth,
      GoogleAuthProvider.credential(idToken || null, accessToken)
    );
  }
  return signInWithPopup(auth, new GoogleAuthProvider());
}
```

Copy an updated `shelf-bridge.js` onto hosting after this Shelf change so
`Shelf.authCredential` exists.

If Firebase rejects the credential, paste **this Firebase project’s Google Web client
id** under Shelf → Connect (builder section) and sign in again.
