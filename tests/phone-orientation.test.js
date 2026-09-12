'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { baseWindow, loadLibs } = require('./helpers/load');

describe('Phone.watchOrientation', () => {
  it('exposes watchOrientation and watchHeading', () => {
    const win = baseWindow();
    win.__ShelfAudit = win.Audit;
    win.Capacitor = { isNativePlatform: () => true, Plugins: {} };
    loadLibs(win, ['www/lib/phone.js']);
    assert.equal(typeof win.Phone.watchOrientation, 'function');
    assert.equal(typeof win.Phone.watchHeading, 'function');
  });

  it('delivers heading + tilt from deviceorientationabsolute', async () => {
    const win = baseWindow();
    win.__ShelfAudit = win.Audit;
    win.Capacitor = { isNativePlatform: () => true, Plugins: {} };

    const listeners = new Map();
    win.addEventListener = (type, fn) => {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    };
    win.removeEventListener = (type, fn) => {
      const set = listeners.get(type);
      if (set) set.delete(fn);
    };
    // So watchOrientation prefers the absolute event.
    win.ondeviceorientationabsolute = null;

    loadLibs(win, ['www/lib/phone.js']);

    const got = [];
    const stop = win.Phone.watchOrientation(o => got.push(o));
    await new Promise(r => setTimeout(r, 20));

    const abs = listeners.get('deviceorientationabsolute');
    const rel = listeners.get('deviceorientation');
    assert.ok((abs && abs.size) || (rel && rel.size), 'expected orientation listener');

    const handler = abs && abs.size ? [...abs][0] : [...rel][0];
    handler({
      type: 'deviceorientationabsolute',
      alpha: 90,
      beta: 2,
      gamma: -1,
      absolute: true,
    });
    stop();

    assert.equal(got.length, 1);
    assert.ok(Math.abs(got[0].heading - 270) < 0.01); // (360 - 90) % 360
    assert.equal(got[0].beta, 2);
    assert.equal(got[0].gamma, -1);
    assert.equal(got[0].absolute, true);
  });
});
