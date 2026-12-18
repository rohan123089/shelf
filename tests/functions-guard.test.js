'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

const { assertKey, safeEqual } = require('../functions/lib/auth');
const g = require('../functions/lib/guard');

function req(headers, ip) {
  const h = {};
  for (const [k, v] of Object.entries(headers || {})) h[k.toLowerCase()] = v;
  return { get: (k) => h[String(k).toLowerCase()] || '', ip: ip || '1.2.3.4' };
}
function res() {
  return { code: 0, body: null, headers: {}, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; }, set(k, v) { this.headers[k] = v; } };
}

test('safeEqual compares without leaking length or content', () => {
  assert.equal(safeEqual('abc', 'abc'), true);
  assert.equal(safeEqual('abc', 'abd'), false);
  assert.equal(safeEqual('abc', 'abcd'), false);
  assert.equal(safeEqual('', ''), false); // an empty key never matches
  assert.equal(safeEqual(null, 'x'), false);
});

test('safeEqual uses crypto.timingSafeEqual', () => {
  const orig = crypto.timingSafeEqual;
  let called = 0;
  crypto.timingSafeEqual = function () { called++; return orig.apply(this, arguments); };
  try { safeEqual('a', 'b'); } finally { crypto.timingSafeEqual = orig; }
  assert.ok(called >= 1);
});

test('assertKey accepts the right key and rejects others', () => {
  process.env.SHELF_FN_KEY = 'secret-key';
  const r1 = res();
  assert.equal(assertKey(req({ 'X-Shelf-Fn-Key': 'secret-key' }), r1), true);
  const r2 = res();
  assert.equal(assertKey(req({ 'X-Shelf-Fn-Key': 'nope' }), r2), false);
  assert.equal(r2.code, 401);
  const r3 = res();
  assert.equal(assertKey(req({ Authorization: 'Bearer secret-key' }), r3), true);
  delete process.env.SHELF_FN_KEY;
  const r4 = res();
  assert.equal(assertKey(req({ 'X-Shelf-Fn-Key': 'x' }), r4), false);
  assert.equal(r4.code, 503);
});

test('validChannel', () => {
  for (const ok of ['pi', 'my-chan_1', 'abc', 'A'.repeat(64)]) assert.equal(g.validChannel(ok), true);
  for (const bad of ['', 'a', 'has space', 'a/b', '../x', 'A'.repeat(65), 5, null, 'ü'.repeat(4)]) assert.equal(g.validChannel(bad), false, String(bad));
});

test('validToken bounds the length and charset', () => {
  assert.equal(g.validToken('abc:DEF_ghi-123'.repeat(5)), true);
  assert.equal(g.validToken(''), false);
  assert.equal(g.validToken('x'.repeat(5000)), false);
  assert.equal(g.validToken('has space'), false);
  assert.equal(g.validToken(42), false);
});

test('cleanEnvelope caps field lengths and coerces to strings', () => {
  const e = g.cleanEnvelope({ kind: 'k'.repeat(500), title: 't'.repeat(500), body: 'b'.repeat(5000), app: { x: 1 } }, {});
  assert.ok(e.kind.length <= 32);
  assert.ok(e.title.length <= 100);
  assert.ok(e.body.length <= 500);
  assert.equal(typeof e.app, 'string');
  assert.ok(e.app.length <= 64);
});

test('corsHeaders: default allows no origin; listed origins are echoed', () => {
  delete process.env.ALLOWED_ORIGINS;
  assert.equal(g.corsHeaders(req({ Origin: 'https://evil.example' }))['Access-Control-Allow-Origin'], undefined);
  process.env.ALLOWED_ORIGINS = 'https://a.example, https://b.example';
  assert.equal(g.corsHeaders(req({ Origin: 'https://b.example' }))['Access-Control-Allow-Origin'], 'https://b.example');
  assert.equal(g.corsHeaders(req({ Origin: 'https://evil.example' }))['Access-Control-Allow-Origin'], undefined);
  process.env.ALLOWED_ORIGINS = '*';
  assert.equal(g.corsHeaders(req({ Origin: 'https://x.example' }))['Access-Control-Allow-Origin'], '*');
  delete process.env.ALLOWED_ORIGINS;
});

test('rateLimit blocks after the limit within the window and recovers', () => {
  const rl = g.makeRateLimiter({ limit: 3, windowMs: 1000 });
  const t = 1000;
  assert.equal(rl.hit('ip', t), true);
  assert.equal(rl.hit('ip', t), true);
  assert.equal(rl.hit('ip', t), true);
  assert.equal(rl.hit('ip', t), false);
  assert.equal(rl.hit('other', t), true);
  assert.equal(rl.hit('ip', t + 1001), true);
});

test('failed key attempts are rate limited per client', () => {
  process.env.SHELF_FN_KEY = 'secret-key';
  g.resetLimiters();
  let last;
  for (let i = 0; i < 40; i++) { last = res(); assertKey(req({ 'X-Shelf-Fn-Key': 'bad' }, '9.9.9.9'), last); }
  assert.equal(last.code, 429);
  const other = res();
  assert.equal(assertKey(req({ 'X-Shelf-Fn-Key': 'secret-key' }, '8.8.8.8'), other), true);
  delete process.env.SHELF_FN_KEY;
});
