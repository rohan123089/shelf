'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { baseWindow, loadLibs } = require('./helpers/load');

function loadPhone(plugins) {
  const win = baseWindow();
  win.Capacitor = {
    isNativePlatform: () => true,
    Plugins: plugins || {},
  };
  loadLibs(win, ['www/lib/phone.js']);
  return win;
}

describe('Phone calendar permissions', () => {
  it('status uses checkPermission read+write scopes (not checkFullCalendarAccess)', async () => {
    const scopes = [];
    const win = loadPhone({
      CapacitorCalendar: {
        checkPermission: async ({ scope }) => {
          scopes.push(scope);
          return { result: 'granted' };
        },
        requestFullCalendarAccess: async () => ({ result: 'granted' }),
      },
    });

    const st = await win.Phone.status();
    assert.equal(st.calendar, 'granted');
    assert.deepEqual(scopes, ['readCalendar', 'writeCalendar']);
  });

  it('status reports denied when either calendar scope is denied', async () => {
    const win = loadPhone({
      CapacitorCalendar: {
        checkPermission: async ({ scope }) => ({
          result: scope === 'writeCalendar' ? 'denied' : 'granted',
        }),
      },
    });
    const st = await win.Phone.status();
    assert.equal(st.calendar, 'denied');
  });

  it('ask does not await PushNotifications.register before calendar', async () => {
    let calendarAsked = false;
    let registerStarted = false;
    let resolveRegister;
    const registerGate = new Promise((r) => { resolveRegister = r; });

    const win = loadPhone({
      LocalNotifications: {
        requestPermissions: async () => ({ display: 'granted' }),
      },
      PushNotifications: {
        requestPermissions: async () => ({ receive: 'granted' }),
        register: async () => {
          registerStarted = true;
          await registerGate;
        },
      },
      CapacitorCalendar: {
        requestFullCalendarAccess: async () => {
          calendarAsked = true;
          return { result: 'granted' };
        },
      },
      Geolocation: { requestPermissions: async () => ({ location: 'granted' }) },
      Camera: { requestPermissions: async () => ({ camera: 'granted' }) },
      Contacts: { requestPermissions: async () => ({ contacts: 'granted' }) },
      Messages: { requestPermissions: async () => ({ sms: 'granted' }) },
      SpeechRecognition: { requestPermissions: async () => ({ speechRecognition: 'granted' }) },
      BarcodeScanner: { requestPermissions: async () => ({ camera: 'granted' }) },
    });

    const askPromise = win.Phone.ask();
    // Give the microtask queue a turn — ask must reach calendar without waiting on register.
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(calendarAsked, true, 'calendar should be asked even if FCM register hangs');
    assert.equal(registerStarted, false, 'Phone.ask should not call PushNotifications.register');
    resolveRegister();
    const results = await askPromise;
    assert.equal(results.calendar, 'granted');
  });

  it('listEvents reads expanded instances so repeating events show up', async () => {
    let asked = null;
    const win = loadPhone({
      CapacitorCalendar: {
        requestFullCalendarAccess: async () => ({ result: 'granted' }),
        listEventsInRange: async () => { throw new Error('must not use the Events table'); },
      },
      ShelfCalendar: {
        listEvents: async (o) => {
          asked = o;
          return {
            events: [
              { id: 7, title: "Vishnu's birthday", startDate: 1786924800000, isAllDay: true, isRecurring: true },
            ],
            hidden: 3,
          };
        },
      },
    });

    const events = await win.Phone.listEvents(new Date(1785992400000), new Date(1786078799999));

    assert.equal(asked.from, 1785992400000);
    assert.equal(asked.to, 1786078799999);
    assert.equal(asked.includeHidden, false);
    assert.equal(events.length, 1);
    assert.equal(events[0].isRecurring, true);
  });

  it('listEvents passes includeHidden through', async () => {
    let asked = null;
    const win = loadPhone({
      CapacitorCalendar: { requestFullCalendarAccess: async () => ({ result: 'granted' }) },
      ShelfCalendar: { listEvents: async (o) => { asked = o; return { events: [] }; } },
    });

    await win.Phone.listEvents(new Date(1785992400000), new Date(1786078799999), { includeHidden: true });
    assert.equal(asked.includeHidden, true);
  });

  it('listEvents refuses a backwards range', async () => {
    const win = loadPhone({
      CapacitorCalendar: { requestFullCalendarAccess: async () => ({ result: 'granted' }) },
      ShelfCalendar: { listEvents: async () => ({ events: [] }) },
    });

    await assert.rejects(
      () => win.Phone.listEvents(new Date(1786078799999), new Date(1785992400000)),
      /end of the range is before the start/,
    );
  });

  it('listEvents falls back to the old plugin when @shelf/calendar is missing', async () => {
    let used = false;
    const win = loadPhone({
      CapacitorCalendar: {
        requestFullCalendarAccess: async () => ({ result: 'granted' }),
        listEventsInRange: async () => { used = true; return { result: [{ id: 1, title: 'Dinner' }] }; },
      },
    });

    const events = await win.Phone.listEvents(new Date(1785992400000), new Date(1786078799999));
    assert.equal(used, true);
    assert.equal(events.length, 1);
  });

  it('listCalendars reports the accounts on the phone', async () => {
    const win = loadPhone({
      CapacitorCalendar: { requestFullCalendarAccess: async () => ({ result: 'granted' }) },
      ShelfCalendar: {
        listCalendars: async () => ({
          calendars: [{ id: 11, name: 'OMS1.1', account: 'a@b.com', visible: true, syncing: true }],
        }),
      },
    });

    const cals = await win.Phone.listCalendars();
    assert.equal(cals.length, 1);
    assert.equal(cals[0].name, 'OMS1.1');
  });

  it('addEvent maps notes/alerts to plugin description/alerts fields', async () => {
    let opts = null;
    const win = loadPhone({
      CapacitorCalendar: {
        requestFullCalendarAccess: async () => ({ result: 'granted' }),
        createEvent: async (o) => { opts = o; return { id: '1' }; },
      },
    });

    await win.Phone.addEvent({
      title: 'Clinic',
      start: '2026-07-18T09:00',
      end: '2026-07-18T10:00',
      notes: 'Bring badge',
      alertMinutesBefore: 30,
    });

    assert.equal(opts.description, 'Bring badge');
    assert.ok(Array.isArray(opts.alerts));
    assert.equal(opts.alerts.length, 1);
    assert.equal(opts.alerts[0], -30);
    assert.equal(opts.notes, undefined);
    assert.equal(opts.alertOffsetInMinutes, undefined);
  });
});
