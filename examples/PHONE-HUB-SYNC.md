# Phone ↔ hub sync for HTML tools

Shelf owns encryption, files, keys, dedupe, and hub-file caching. A loaded HTML
tool owns extraction rules and UI. Tools never read the shared key.

## One-time phone setup

1. Shelf → Connect → Hub sync.
2. Either scan the hub's QR containing a base64 32-byte key, paste that key, or
   generate one on the phone and copy it once to the hub keychain.
3. In Syncthing, sync Android `Documents/shelf-sync` with the hub's `/sync`
   folder.
4. The resulting layout is:

```text
shelf-sync/
  up/
    outbox-<timestamp>-<suffix>.json.enc
    attachments/<id>.enc
  down/
    digest-latest.json.enc
    snapshot-latest.json.enc
  meta/
    phone-cursor.json.enc
```

All file contents are encrypted. Names and directory structure are visible to
the folder-sync tool.

## Loaded HTML tool globals

Shelf injects these globals into every My files tool:

- `Phone` — contacts, SMS delta reads, camera/OCR, notifications, files.
- `Jobs` — declared scheduled work. No tool JavaScript stays alive in the background.
- `Outbox` — phone → hub signal/action batches and encrypted attachments.
- `Hub` — hub → phone digest/snapshot readers.
- `Store` — tool-local durable state.

`Phone.secure` and `Outbox.setKey` are deliberately not exposed. Configure the
key on Shelf's Connect screen.

## Collect SMS automatically

Put the job in the HTML file. Shelf arms it whenever the file is added or
updated:

```html
<script type="application/shelf-job">
{
  "id": "money-sms-collect",
  "when": { "everyMinutes": 15 },
  "steps": [
    {
      "do": "messages.collect",
      "ns": "money",
      "key": "smsDelta",
      "watermarkKey": "smsReadCursor",
      "limit": 100
    }
  ]
}
</script>
```

The native SMS receiver marks this job pending when a message arrives. Shelf
runs the full collection when active and always catches up on app open. Android
Doze and OEM battery controls mean exact closed-app timing is not guaranteed.
`READ_SMS` and `RECEIVE_SMS` are Play-restricted; this is for the sideloaded
personal build. RCS is not in Android's SMS provider.

When the tool opens, extract signal from its durable local queue:

```js
const db = Store.ns('money');

async function processSmsQueue() {
  const messages = await db.get('smsDelta', []);
  if (!messages.length) return;

  const items = [];
  let maxId = null;

  for (const m of messages) {
    maxId = maxId == null || Number(m.id) > Number(maxId) ? m.id : maxId;

    // Tool-owned rule. Do not push raw m.body.
    const charge = parseBankCharge(m);
    if (!charge) continue;

    items.push({
      id: 'sms:' + m.id,
      type: 'signal.charge',
      source: 'sms',
      at: new Date(m.date).toISOString(),
      data: {
        merchant: charge.merchant,
        amount: charge.amount,
        currency: charge.currency,
        sourceRef: 'sms:' + m.id,
        context: null,
      },
    });
  }

  await Outbox.push(items, {
    watermarks: maxId == null ? {} : { sms: String(maxId) },
  });
  const result = await Outbox.flush({ reason: 'money-sms' });

  // Clear raw local queue only after the encrypted /up batch is written.
  if (result.ok) await db.set('smsDelta', []);
}
```

`Outbox.push` requires every item to have:

- stable `id`
- `type` beginning with `signal.` or `action.`
- `source`
- object `data`

Shelf adds `collectedAt`. Re-pushing the same id is safe.

## Contacts and birthdays

```js
const contacts = await Phone.contacts();
const birthdayItems = contacts
  .filter(c => c.birthday)
  .map(c => ({
    id: 'contact:' + c.id + ':birthday',
    type: 'signal.birthday',
    source: 'contacts',
    data: {
      name: c.name,
      year: c.birthday.year,
      month: c.birthday.month,
      day: c.birthday.day,
    },
  }));

await Outbox.push(birthdayItems, {
  watermarks: { contacts: new Date().toISOString() },
});
await Outbox.flush({ reason: 'contacts' });
```

## Receipt camera, OCR, and attachment

```js
const { imageRef } = await Phone.camera.capture();
const { text, blocks } = await Phone.ocr.recognize(imageRef);
const receipt = parseReceipt(text); // tool-owned extraction

const attachment = await Outbox.attach('rcpt:' + receipt.id, imageRef, {
  mime: 'image/jpeg',
});

await Outbox.push([{
  id: 'rcpt:' + receipt.id,
  type: 'signal.receipt',
  source: 'camera',
  at: receipt.date,
  data: {
    merchant: receipt.merchant,
    total: receipt.total,
    date: receipt.date,
    imageRef: attachment.imageRef,
    // Keep this short or omit it; the encrypted image is already attached.
    ocrText: text.slice(0, 2000),
  },
}]);
await Outbox.flush({ reason: 'receipt' });
```

## Queue an action from a digest

Echo the exact `targetRef` supplied by the hub:

```js
async function queueAction(action) {
  const id = 'act:' + crypto.randomUUID();
  await Outbox.push([{
    id,
    type: action.type,
    source: 'digest',
    data: { targetRef: action.targetRef },
  }]);
  await Outbox.flush({ reason: 'digest-action' });
  return id; // persist this if the UI shows "pending"
}
```

The hub may put action results in top-level `acks` arrays in either down file:

```js
const acknowledgements = await Hub.acks();
// [{ id: "act:...", status: "done"|"failed", error?: "..." }]
```

## Read the digest and money snapshot

```js
const digest = await Hub.digest();
const snapshot = await Hub.snapshot();

if (digest) renderDigest(digest);
if (snapshot) renderMoney(snapshot);
```

Each call tries the encrypted latest file first, then falls back to the last
valid cached value:

```js
await Hub.refresh();
const digestOffline = await Hub.digest({ refresh: false });
const snapshotOffline = await Hub.snapshot({ refresh: false });
const syncState = await Hub.status();
```

## Hosted webpage equivalents

A live hosted page using `vendor/shelf-bridge.js` calls:

```js
await Shelf.outboxPush(items);
await Shelf.outboxAttach(id, dataUrl, { mime: 'image/jpeg' });
await Shelf.outboxFlush();

const digest = await Shelf.hubDigest();
const snapshot = await Shelf.hubSnapshot();
const acks = await Shelf.hubAcks();
```

## Exact encrypted file format for the Node hub

Each `.enc` file is UTF-8 JSON:

```json
{
  "v": 1,
  "alg": "A256GCM",
  "nonce": "<12 bytes, base64>",
  "ciphertext": "<ciphertext followed by 16-byte auth tag, base64>"
}
```

The key is exactly 32 random bytes encoded as base64. The encrypted plaintext
is the v1 envelope from the phone ↔ hub contract.

Node encryption compatible with Shelf:

```js
import crypto from 'node:crypto';

export function sealJson(value, keyBase64) {
  const key = Buffer.from(keyBase64, 'base64');
  if (key.length !== 32) throw new Error('sync key must be 32 bytes');
  const nonce = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, nonce);
  const body = Buffer.concat([
    cipher.update(JSON.stringify(value), 'utf8'),
    cipher.final(),
  ]);
  const ciphertext = Buffer.concat([body, cipher.getAuthTag()]);
  return JSON.stringify({
    v: 1,
    alg: 'A256GCM',
    nonce: nonce.toString('base64'),
    ciphertext: ciphertext.toString('base64'),
  });
}
```

Node decryption:

```js
export function openJson(fileText, keyBase64) {
  const file = JSON.parse(fileText);
  if (file.v !== 1 || file.alg !== 'A256GCM') {
    throw new Error(`unsupported sync format v${file.v} ${file.alg}`);
  }
  const key = Buffer.from(keyBase64, 'base64');
  const nonce = Buffer.from(file.nonce, 'base64');
  const sealed = Buffer.from(file.ciphertext, 'base64');
  const body = sealed.subarray(0, -16);
  const tag = sealed.subarray(-16);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, nonce);
  decipher.setAuthTag(tag);
  return JSON.parse(Buffer.concat([
    decipher.update(body),
    decipher.final(),
  ]).toString('utf8'));
}
```

The hub writes `device: "hub"` and ISO `generatedAt` in both latest down
envelopes. Shelf refuses newer versions clearly and does not replace its cached
last-good value when a down file is invalid.
