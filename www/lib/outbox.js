/* ============================================================
   outbox.js — encrypted phone → hub batches.
   Classic script. Exposes window.Outbox. Load after phone.js + keys.js.

   Wire format v1:
     Documents/shelf-sync/up/outbox-<timestamp>-<suffix>.json.enc
     Documents/shelf-sync/up/attachments/<id>.enc
     Documents/shelf-sync/meta/phone-cursor.json.enc

   Tools push extracted signal/action items. They never receive the key.
   The hub never reaches into the phone.
   ============================================================ */
(function () {
  'use strict';

  // Captured at load: ToolAPI.lockParent swaps window.Capacitor for a facade
  // so a same-origin tool cannot reach Plugins (CapacitorHttp, SecureStorage, …).
  const CAP0 = window.Capacitor;
  const capNow = () => CAP0 || window.Capacitor;

  function shelfAudit() {
    return window.__ShelfAudit || null;
  }

  const WIRE_VERSION = 1;
  const DEVICE = 'phone';
  const OUTBOX_NS = '_outbox';
  const KEY_ITEMS = 'items';
  const KEY_FLUSHED = 'flushedIds';
  const KEY_WATERMARKS = 'watermarks';
  const KEY_STAGED_WATERMARKS = 'stagedWatermarks';
  const SECURE_KEY = 'hub-sync';
  const LEGACY_SECURE_KEY = 'outbox-sync';
  const ROOT_PATH = 'shelf-sync';
  const UP_PATH = ROOT_PATH + '/up';
  const ATTACHMENTS_PATH = UP_PATH + '/attachments';
  const META_PATH = ROOT_PATH + '/meta';
  const PHONE_CURSOR_PATH = META_PATH + '/phone-cursor.json.enc';
  const DIRECTORY = 'DOCUMENTS';
  const MAX_ITEMS = 2000;
  const MAX_FLUSHED = 5000;

  // Capture before ToolAPI.lockParent swaps window.Store for the fenced tool copy.
  const shellMakeNs = window.Store && typeof Store.__ns === 'function' ? Store.__ns : null;
  const db = () => (shellMakeNs || window.Store.__ns || window.Store.ns)(OUTBOX_NS);
  const filesystem = () =>
    (capNow() && capNow().Plugins && capNow().Plugins.Filesystem);
  // Capture before ToolAPI hides the global adapter from same-origin tools.
  const vault = window.__ShelfKeyVault || window.Keys;

  function iso(value) {
    if (value == null) return null;
    const d = value instanceof Date ? value : new Date(value);
    if (isNaN(d.getTime())) throw new Error('Invalid date: ' + value);
    return d.toISOString();
  }

  function safeId(value) {
    return String(value || '')
      .replace(/[^a-zA-Z0-9._-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 120) || ('attachment-' + Date.now());
  }

  function b64ToBytes(b64) {
    const clean = String(b64 || '').replace(/\s+/g, '');
    const bin = atob(clean);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function bytesToB64(bytes) {
    let bin = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(bin);
  }

  function utf8(text) {
    if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(String(text));
    const encoded = unescape(encodeURIComponent(String(text)));
    const out = new Uint8Array(encoded.length);
    for (let i = 0; i < encoded.length; i++) out[i] = encoded.charCodeAt(i);
    return out;
  }

  function utf8Text(bytes) {
    if (typeof TextDecoder !== 'undefined') return new TextDecoder().decode(bytes);
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return decodeURIComponent(escape(bin));
  }

  async function getSyncKey() {
    const v = vault;
    if (!v) return null;
    return (
      await v.get('secure:' + SECURE_KEY) ||
      await v.get('secure:' + LEGACY_SECURE_KEY) ||
      await v.get(SECURE_KEY) ||
      await v.get(LEGACY_SECURE_KEY) ||
      null
    );
  }

  /**
   * Accept either a bare base64 32-byte key, or a hub pair QR payload:
   * { "type": "shelf-sync-key", "key": "<base64>", "fingerprint": "…" }
   */
  function normalizeSyncKeyInput(value) {
    const raw = String(value || '').trim();
    if (!raw) throw new Error('Hub sync key is empty.');
    if (raw.charAt(0) !== '{') return raw;
    let obj;
    try { obj = JSON.parse(raw); } catch (_) {
      throw new Error('Hub QR is not valid JSON.');
    }
    if (!obj || typeof obj !== 'object') {
      throw new Error('Hub QR must be a shelf-sync-key object.');
    }
    if (obj.type && obj.type !== 'shelf-sync-key') {
      throw new Error('That QR is not a Shelf hub sync key.');
    }
    const key = obj.key != null ? String(obj.key).trim() : '';
    if (!key) throw new Error('Hub QR is missing the key field.');
    return key;
  }

  async function setSyncKey(value) {
    const v = vault;
    if (!v) throw new Error('Secure storage is unavailable.');
    const raw = normalizeSyncKeyInput(value);
    let bytes;
    try { bytes = b64ToBytes(raw); } catch (_) {
      throw new Error('Hub sync key must be base64.');
    }
    if (bytes.length !== 32) {
      throw new Error('Hub sync key must decode to exactly 32 bytes.');
    }
    await v.set('secure:' + SECURE_KEY, raw);
    return true;
  }

  async function ensureSyncKey() {
    const existing = await getSyncKey();
    if (existing) return existing;
    if (!window.crypto || !crypto.getRandomValues) {
      throw new Error('No hub sync key. Set one under Shelf setup on the phone.');
    }
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    const generated = bytesToB64(bytes);
    await setSyncKey(generated);
    return generated;
  }

  async function generateKey({ replace = false } = {}) {
    const existing = await getSyncKey();
    if (existing && !replace) return existing;
    if (!window.crypto || !crypto.getRandomValues) {
      throw new Error('Secure random key generation is unavailable.');
    }
    const generated = bytesToB64(crypto.getRandomValues(new Uint8Array(32)));
    await setSyncKey(generated);
    return generated;
  }

  async function cryptoKey(keyB64, usages) {
    if (!window.crypto || !crypto.subtle) {
      throw new Error('AES-GCM is unavailable. Run sync in the installed Shelf app.');
    }
    const raw = b64ToBytes(keyB64);
    if (raw.length !== 32) throw new Error('Hub sync key is not 32 bytes.');
    return crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, usages);
  }

  /**
   * Encrypted file container (UTF-8 JSON):
   * { "v":1, "alg":"A256GCM", "nonce":"base64", "ciphertext":"base64" }
   * The plaintext envelope is entirely inside ciphertext.
   */
  async function sealBytes(bytes, keyB64) {
    const key = await cryptoKey(keyB64, ['encrypt']);
    const nonce = crypto.getRandomValues(new Uint8Array(12));
    const ciphertext = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: nonce },
      key,
      bytes
    );
    return {
      v: WIRE_VERSION,
      alg: 'A256GCM',
      nonce: bytesToB64(nonce),
      ciphertext: bytesToB64(new Uint8Array(ciphertext)),
    };
  }

  async function sealJson(value, keyB64) {
    return sealBytes(utf8(JSON.stringify(value)), keyB64);
  }

  async function openContainer(container, keyB64) {
    if (!container || typeof container !== 'object') {
      throw new Error('Encrypted sync file is not a JSON container.');
    }
    if (Number(container.v) > WIRE_VERSION) {
      throw new Error(
        'Sync file version ' + container.v + ' is newer than Shelf supports (' +
        WIRE_VERSION + '). Update Shelf.'
      );
    }
    if (Number(container.v) < WIRE_VERSION) {
      throw new Error('Sync file version ' + container.v + ' is no longer supported.');
    }
    if (container.alg !== 'A256GCM') {
      throw new Error('Unsupported sync encryption: ' + container.alg);
    }
    const key = await cryptoKey(keyB64, ['decrypt']);
    let plain;
    try {
      plain = await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: b64ToBytes(container.nonce) },
        key,
        b64ToBytes(container.ciphertext)
      );
    } catch (_) {
      throw new Error('Could not decrypt sync file. Check the shared hub key.');
    }
    return new Uint8Array(plain);
  }

  async function openJson(container, keyB64) {
    const bytes = await openContainer(container, keyB64);
    try { return JSON.parse(utf8Text(bytes)); }
    catch (_) { throw new Error('Decrypted sync file is not valid JSON.'); }
  }

  async function readEncryptedJson(path) {
    const F = filesystem();
    if (!F) throw new Error('Sync files are available only in the installed app.');
    const key = await getSyncKey();
    if (!key) throw new Error('No hub sync key. Configure Shelf sync first.');
    let result;
    try {
      result = await F.readFile({ path, directory: DIRECTORY, encoding: 'utf8' });
    } catch (_) {
      return null;
    }
    const raw = result && result.data;
    if (!raw) return null;
    let container;
    try { container = JSON.parse(String(raw)); }
    catch (_) { throw new Error('Encrypted sync file is malformed: ' + path); }
    return openJson(container, key);
  }

  async function writeContainer(path, container) {
    const F = filesystem();
    const body = JSON.stringify(container);
    if (!F) {
      await db().set('lastFlushBlob', body);
      return { path: null, uri: null, bytes: body.length };
    }
    await F.writeFile({
      path,
      data: body,
      directory: DIRECTORY,
      encoding: 'utf8',
      recursive: true,
    });
    let uri = null;
    try {
      const result = await F.getUri({ path, directory: DIRECTORY });
      uri = result && result.uri;
    } catch (_) {}
    return { path, uri, bytes: body.length };
  }

  async function loadItems() {
    return (await db().get(KEY_ITEMS, [])) || [];
  }

  async function saveItems(items) {
    const trimmed = items.length > MAX_ITEMS ? items.slice(items.length - MAX_ITEMS) : items;
    await db().set(KEY_ITEMS, trimmed);
    return trimmed;
  }

  async function loadFlushed() {
    return (await db().get(KEY_FLUSHED, [])) || [];
  }

  async function saveFlushed(ids) {
    const unique = Array.from(new Set(ids.map(String)));
    const trimmed = unique.length > MAX_FLUSHED
      ? unique.slice(unique.length - MAX_FLUSHED)
      : unique;
    await db().set(KEY_FLUSHED, trimmed);
    return trimmed;
  }

  async function maps() {
    return {
      committed: (await db().get(KEY_WATERMARKS, {})) || {},
      staged: (await db().get(KEY_STAGED_WATERMARKS, {})) || {},
    };
  }

  /**
   * Read or stage a per-source watermark. Staged values become committed only
   * after flush successfully writes an encrypted /up batch.
   */
  async function watermark(source, value) {
    const name = String(source || '').trim();
    if (!name) throw new Error('Outbox.watermark needs a source.');
    const state = await maps();
    if (arguments.length === 1) {
      return state.staged[name] != null
        ? state.staged[name]
        : (state.committed[name] != null ? state.committed[name] : null);
    }
    state.staged[name] = value;
    await db().set(KEY_STAGED_WATERMARKS, state.staged);
    return value;
  }

  function normalizeItem(raw) {
    if (!raw || raw.id == null) throw new Error('Every outbox item needs a stable id.');
    if (!raw.type || !/^(signal|action)\.[a-zA-Z0-9._-]+$/.test(String(raw.type))) {
      throw new Error('Outbox type must start with signal. or action.');
    }
    if (!raw.source) throw new Error('Every outbox item needs a source.');
    const item = {
      ...raw,
      id: String(raw.id),
      type: String(raw.type),
      source: String(raw.source),
      collectedAt: iso(raw.collectedAt || Date.now()),
    };
    if (raw.at != null) item.at = iso(raw.at);
    if (!item.data || typeof item.data !== 'object' || Array.isArray(item.data)) {
      item.data = {};
    }
    return item;
  }

  /**
   * Append extracted signal/action items and optionally stage source watermarks:
   * Outbox.push(items, { watermarks: { sms: "12345" } })
   */
  async function push(items, { watermarks } = {}) {
    const list = Array.isArray(items) ? items : (items ? [items] : []);
    const pending = await loadItems();
    const flushed = new Set(await loadFlushed());
    const seen = new Set(pending.map(i => i && i.id).filter(Boolean).map(String));
    let added = 0;
    for (const raw of list) {
      const item = normalizeItem(raw);
      if (seen.has(item.id) || flushed.has(item.id)) continue;
      pending.push(item);
      seen.add(item.id);
      added++;
    }
    if (watermarks && typeof watermarks === 'object') {
      for (const [source, value] of Object.entries(watermarks)) {
        await watermark(source, value);
      }
    }
    await saveItems(pending);
    if (window.Audit) {
      shelfAudit().write({
        kind: 'phone', action: 'outbox-push', target: 'outbox', dir: 'local',
        note: added + ' added',
      });
    }
    return { added, pending: pending.length };
  }

  async function inputBytes(input) {
    if (input instanceof Uint8Array) return input;
    if (input instanceof ArrayBuffer) return new Uint8Array(input);
    if (input && typeof input === 'object' && input.data != null) {
      return inputBytes(input.data);
    }
    const value = String(input || '');
    const dataUrl = value.match(/^data:([^;,]+)?(?:;base64)?,(.*)$/s);
    if (dataUrl) {
      return value.includes(';base64,')
        ? b64ToBytes(dataUrl[2])
        : utf8(decodeURIComponent(dataUrl[2]));
    }
    const F = filesystem();
    if (F && /^(file|content):\/\//i.test(value)) {
      const result = await F.readFile({ path: value });
      return b64ToBytes(result.data);
    }
    return utf8(value);
  }

  /**
   * Encrypt an attachment and return the relative imageRef to put in item.data.
   * input may be a data URL, Uint8Array, ArrayBuffer, text, or file/content URI.
   */
  async function attach(id, input, { mime = 'application/octet-stream' } = {}) {
    const key = await ensureSyncKey();
    const bytes = await inputBytes(input);
    const name = safeId(id) + '.enc';
    const path = ATTACHMENTS_PATH + '/' + name;
    const attachment = {
      v: WIRE_VERSION,
      device: DEVICE,
      generatedAt: iso(Date.now()),
      id: String(id),
      mime: String(mime),
      data: bytesToB64(bytes),
    };
    const file = await writeContainer(path, await sealJson(attachment, key));
    if (window.Audit) {
      shelfAudit().write({
        kind: 'phone', action: 'outbox-attachment', target: name, dir: 'out',
        out: file.bytes,
      });
    }
    return {
      imageRef: 'attachments/' + name,
      path: file.path,
      bytes: bytes.length,
      mime: String(mime),
    };
  }

  function batchName() {
    const stamp = new Date().toISOString().replace(/[-:.TZ]/g, '');
    const suffix = Math.random().toString(36).slice(2, 8);
    return 'outbox-' + stamp + '-' + suffix + '.json.enc';
  }

  async function writeCursor(watermarks, key) {
    const cursor = {
      v: WIRE_VERSION,
      device: DEVICE,
      generatedAt: iso(Date.now()),
      watermarks,
    };
    return writeContainer(PHONE_CURSOR_PATH, await sealJson(cursor, key));
  }

  /**
   * Create a unique append-only /up batch. Pending items and staged
   * watermarks clear only after the encrypted batch is durably written.
   */
  async function flush({ reason, lan } = {}) {
    const pending = await loadItems();
    const state = await maps();
    const hasStaged = Object.keys(state.staged).length > 0;
    if (!pending.length && !hasStaged) {
      return { ok: true, count: 0, reason: reason || 'empty' };
    }

    const key = await ensureSyncKey();
    const mergedWatermarks = { ...state.committed, ...state.staged };
    const envelope = {
      v: WIRE_VERSION,
      device: DEVICE,
      generatedAt: iso(Date.now()),
      watermarks: mergedWatermarks,
      items: pending,
    };
    const encrypted = await sealJson(envelope, key);
    const path = UP_PATH + '/' + batchName();
    const file = await writeContainer(path, encrypted);

    let lanOk = null;
    if (lan !== false && window.Net && window.SERVICES && SERVICES.outbox_lan) {
      try {
        await Net.call('outbox_lan', '/', { method: 'POST', body: encrypted });
        lanOk = true;
      } catch (err) {
        lanOk = false;
        if (window.Audit) {
          shelfAudit().write({
            kind: 'phone', action: 'outbox-lan', target: 'outbox_lan', dir: 'out',
            ok: false, note: (err && err.message) || 'failed',
          });
        }
      }
    }

    const flushed = await loadFlushed();
    for (const item of pending) flushed.push(item.id);
    await saveFlushed(flushed);
    await db().set(KEY_WATERMARKS, mergedWatermarks);
    await db().set(KEY_STAGED_WATERMARKS, {});
    await saveItems([]);
    await writeCursor(mergedWatermarks, key);

    if (window.Audit) {
      shelfAudit().write({
        kind: 'phone', action: 'outbox-flush', target: path, dir: 'out',
        out: file.bytes, note: pending.length + ' items · ' + (reason || 'flush'),
      });
    }
    return {
      ok: true,
      v: WIRE_VERSION,
      count: pending.length,
      path: file.path,
      uri: file.uri,
      watermarks: mergedWatermarks,
      lan: lanOk,
      reason: reason || 'flush',
    };
  }

  async function flushOnSms() {
    const items = await loadItems();
    const state = await maps();
    if (!items.length && !Object.keys(state.staged).length) {
      return { ok: true, count: 0 };
    }
    return flush({ reason: 'sms' });
  }

  async function pending() {
    return loadItems();
  }

  async function status() {
    const items = await loadItems();
    const state = await maps();
    return {
      v: WIRE_VERSION,
      pending: items.length,
      hasKey: !!(await getSyncKey()),
      root: ROOT_PATH,
      up: UP_PATH,
      stagedWatermarks: state.staged,
      watermarks: state.committed,
    };
  }

  window.Outbox = {
    push,
    attach,
    flush,
    flushOnSms,
    pending,
    status,
    watermark,
    hasKey: async () => !!(await getSyncKey()),
    // Shell setup only. ToolAPI deliberately omits this method.
    setKey: setSyncKey,
    generateKey,
    SECURE_KEY,
    ROOT_PATH,
    WIRE_VERSION,
    __readEncryptedJson: readEncryptedJson,
    __openJson: openJson,
  };
})();
