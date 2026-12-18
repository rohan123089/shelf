'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { baseWindow, loadLibs } = require('./helpers/load');

function loadPhone(plugins) {
  const win = baseWindow();
  const writes = [];
  win.Audit = {
    write(e) { writes.push(e); },
    bytes: (v) => (v == null ? 0 : String(v).length),
    host: () => '',
  };
  win.__ShelfAudit = win.Audit;
  win.Capacitor = {
    isNativePlatform: () => true,
    Plugins: plugins || {},
  };
  loadLibs(win, ['www/lib/phone.js']);
  return { win, writes };
}

const ALL_DOORS = [
  'notifications', 'calendar', 'location', 'camera', 'contacts',
  'messages', 'microphone', 'scan', 'usage', 'notifyPolicy',
  'overlay', 'launch', 'control', 'writeSettings', 'secureSettings',
];

describe('Phone doors — every permission HTML tools can use', () => {
  it('PERM_ORDER lists every door', () => {
    const { win } = loadPhone({});
    assert.equal(win.Phone.PERM_ORDER.join(','), ALL_DOORS.join(','));
  });

  it('allow(notifications) requests LocalNotifications', async () => {
    let asked = false;
    const { win } = loadPhone({
      LocalNotifications: {
        requestPermissions: async () => {
          asked = true;
          return { display: 'granted' };
        },
      },
    });
    assert.equal(await win.Phone.allow('notifications'), 'granted');
    assert.equal(asked, true);
  });

  it('status includes every door key', async () => {
    const { win } = loadPhone({
      LocalNotifications: { checkPermissions: async () => ({ display: 'granted' }) },
      CapacitorCalendar: {
        checkPermission: async () => ({ result: 'granted' }),
      },
      Geolocation: { checkPermissions: async () => ({ location: 'granted' }) },
      Camera: { checkPermissions: async () => ({ camera: 'prompt' }) },
      Contacts: { checkPermissions: async () => ({ contacts: 'denied' }) },
      Messages: { checkPermissions: async () => ({ sms: 'granted' }) },
      SpeechRecognition: { checkPermissions: async () => ({ speechRecognition: 'granted' }) },
      BarcodeScanner: { checkPermissions: async () => ({ camera: 'granted' }) },
      Usage: { checkPermissions: async () => ({ usage: 'prompt' }) },
      NotifyPolicy: { checkPermissions: async () => ({ notifyPolicy: 'granted' }) },
      Overlay: { checkPermissions: async () => ({ overlay: 'granted' }) },
      Launch: { checkPermissions: async () => ({ launch: 'prompt' }) },
      Control: { checkPermissions: async () => ({ control: 'prompt' }) },
      Display: { checkPermissions: async () => ({ secureSettings: 'prompt', writeSettings: 'prompt' }) },
    });
    const st = await win.Phone.status();
    for (const d of ALL_DOORS) {
      assert.ok(d in st, 'missing status key ' + d);
      assert.notEqual(st[d], 'unavailable', d + ' should not be unavailable when plugin present');
    }
    assert.equal(st.notifications, 'granted');
    assert.equal(st.camera, 'prompt');
    assert.equal(st.contacts, 'denied');
    assert.equal(st.secureSettings, 'prompt');
  });

  it('soft APIs fail closed when door denied', async () => {
    const { win } = loadPhone({
      Geolocation: {
        requestPermissions: async () => ({ location: 'denied' }),
        getCurrentPosition: async () => { throw new Error('should not run'); },
      },
      Camera: {
        requestPermissions: async () => ({ camera: 'denied' }),
        getPhoto: async () => { throw new Error('should not run'); },
      },
      Contacts: {
        requestPermissions: async () => ({ contacts: 'denied' }),
        getContacts: async () => { throw new Error('should not run'); },
      },
      Messages: {
        requestPermissions: async () => ({ sms: 'denied' }),
        getMessages: async () => { throw new Error('should not run'); },
      },
      SpeechRecognition: {
        requestPermissions: async () => ({ speechRecognition: 'denied' }),
        start: async () => { throw new Error('should not run'); },
      },
      LocalNotifications: {
        requestPermissions: async () => ({ display: 'denied' }),
        schedule: async () => { throw new Error('should not run'); },
      },
    });
    await assert.rejects(() => win.Phone.where(), /location is still denied/);
    await assert.rejects(() => win.Phone.photo(), /camera is still denied/);
    await assert.rejects(() => win.Phone.contacts(), /contacts is still denied/);
    await assert.rejects(() => win.Phone.messages(), /messages is still denied/);
    await assert.rejects(() => win.Phone.listen(), /mic is still denied/);
    await assert.rejects(() => win.Phone.notify('x', 'y'), /notifications is still denied/);
  });

  it('notifyUnmute requires notifyPolicy door', async () => {
    let muted = null;
    const { win } = loadPhone({
      NotifyPolicy: {
        requestPermissions: async () => ({ notifyPolicy: 'prompt', openedSettings: true }),
        setMute: async (opts) => {
          muted = opts.enabled;
          return { enabled: !!opts.enabled };
        },
      },
    });
    await assert.rejects(() => win.Phone.notifyUnmute(), /notifyPolicy is still prompt/);
    assert.equal(muted, null);
  });

  it('calendar status falls back to ShelfCalendar when CapacitorCalendar missing', async () => {
    const { win } = loadPhone({
      ShelfCalendar: {
        checkPermissions: async () => ({ readCalendar: 'granted' }),
      },
    });
    const st = await win.Phone.status();
    assert.equal(st.calendar, 'granted');
  });

  it('requireDoor hints Phone vs Reach correctly', async () => {
    const { win } = loadPhone({
      Geolocation: { requestPermissions: async () => ({ location: 'denied' }) },
      Overlay: { requestPermissions: async () => ({ overlay: 'prompt' }) },
    });
    await assert.rejects(() => win.Phone.requireDoor('location'), /Connect → Phone/);
    await assert.rejects(() => win.Phone.requireDoor('overlay'), /Connect → Reach/);
  });
});
