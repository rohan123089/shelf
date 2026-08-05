package com.rohan.shelf.calendar;

import android.Manifest;
import android.content.ContentResolver;
import android.content.ContentUris;
import android.database.Cursor;
import android.net.Uri;
import android.provider.CalendarContract;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;

/**
 * Reads calendar occurrences from CalendarContract.Instances.
 *
 * The Events table stores a repeating event once, with an RRULE, no DTEND, and
 * the DTSTART of the first occurrence — so a "what is on today" query against
 * Events silently misses every birthday and weekly class. Instances is the
 * expanded view, so one row comes back per occurrence in the window.
 *
 * Fields are named to match what Shelf's Phone.listEvents already returned.
 */
@CapacitorPlugin(
    name = "ShelfCalendar",
    permissions = {
        @Permission(
            alias = "readCalendar",
            strings = { Manifest.permission.READ_CALENDAR }
        )
    }
)
public class CalendarPlugin extends Plugin {

    private static final String[] PROJECTION = {
        CalendarContract.Instances.EVENT_ID,
        CalendarContract.Instances.TITLE,
        CalendarContract.Instances.BEGIN,
        CalendarContract.Instances.END,
        CalendarContract.Instances.ALL_DAY,
        CalendarContract.Instances.EVENT_LOCATION,
        CalendarContract.Instances.DESCRIPTION,
        CalendarContract.Instances.CALENDAR_ID,
        CalendarContract.Instances.CALENDAR_DISPLAY_NAME,
        CalendarContract.Instances.ORGANIZER,
        CalendarContract.Instances.EVENT_TIMEZONE,
        CalendarContract.Instances.RRULE,
        CalendarContract.Instances.VISIBLE
    };

    @PluginMethod
    public void listEvents(PluginCall call) {
        Long from = call.getLong("from");
        Long to = call.getLong("to");
        if (from == null || to == null) {
            call.reject("listEvents needs from and to in epoch milliseconds.");
            return;
        }
        if (to < from) {
            call.reject("listEvents needs to to be at or after from.");
            return;
        }
        if (getPermissionState("readCalendar") != com.getcapacitor.PermissionState.GRANTED) {
            call.reject("Calendar permission has not been granted.");
            return;
        }

        boolean includeHidden = Boolean.TRUE.equals(call.getBoolean("includeHidden", false));
        int limit = call.getInt("limit", 500);
        if (limit <= 0) limit = 500;

        Uri.Builder builder = CalendarContract.Instances.CONTENT_URI.buildUpon();
        ContentUris.appendId(builder, from);
        ContentUris.appendId(builder, to);

        JSArray events = new JSArray();
        int hidden = 0;

        ContentResolver cr = getContext().getContentResolver();
        try (
            Cursor cursor = cr.query(
                builder.build(),
                PROJECTION,
                null,
                null,
                CalendarContract.Instances.BEGIN + " ASC"
            )
        ) {
            if (cursor == null) {
                call.reject("Calendar provider returned nothing. Is a calendar account set up?");
                return;
            }
            while (cursor.moveToNext() && events.length() < limit) {
                boolean visible = getInt(cursor, CalendarContract.Instances.VISIBLE, 1) == 1;
                if (!visible && !includeHidden) {
                    hidden++;
                    continue;
                }

                String rrule = getString(cursor, CalendarContract.Instances.RRULE);

                JSObject event = new JSObject();
                event.put("id", getLong(cursor, CalendarContract.Instances.EVENT_ID, 0));
                event.put("title", orEmpty(getString(cursor, CalendarContract.Instances.TITLE)));
                event.put("startDate", getLong(cursor, CalendarContract.Instances.BEGIN, 0));
                event.put("endDate", getLong(cursor, CalendarContract.Instances.END, 0));
                event.put("isAllDay", getInt(cursor, CalendarContract.Instances.ALL_DAY, 0) == 1);
                event.put("location", getString(cursor, CalendarContract.Instances.EVENT_LOCATION));
                event.put("description", getString(cursor, CalendarContract.Instances.DESCRIPTION));
                event.put("calendarId", getLong(cursor, CalendarContract.Instances.CALENDAR_ID, 0));
                event.put("calendarName", getString(cursor, CalendarContract.Instances.CALENDAR_DISPLAY_NAME));
                event.put("organizer", getString(cursor, CalendarContract.Instances.ORGANIZER));
                event.put("timezone", getString(cursor, CalendarContract.Instances.EVENT_TIMEZONE));
                event.put("isRecurring", rrule != null && !rrule.isEmpty());
                event.put("visible", visible);
                events.put(event);
            }
        } catch (Exception err) {
            call.reject(err.getMessage() != null ? err.getMessage() : "Could not read the calendar.");
            return;
        }

        JSObject result = new JSObject();
        result.put("events", events);
        result.put("hidden", hidden);
        call.resolve(result);
    }

    /** Calendars on this phone, so a tool can explain what it is and is not reading. */
    @PluginMethod
    public void listCalendars(PluginCall call) {
        if (getPermissionState("readCalendar") != com.getcapacitor.PermissionState.GRANTED) {
            call.reject("Calendar permission has not been granted.");
            return;
        }

        String[] projection = {
            CalendarContract.Calendars._ID,
            CalendarContract.Calendars.CALENDAR_DISPLAY_NAME,
            CalendarContract.Calendars.ACCOUNT_NAME,
            CalendarContract.Calendars.VISIBLE,
            CalendarContract.Calendars.SYNC_EVENTS
        };

        JSArray calendars = new JSArray();
        ContentResolver cr = getContext().getContentResolver();
        try (
            Cursor cursor = cr.query(CalendarContract.Calendars.CONTENT_URI, projection, null, null, null)
        ) {
            if (cursor == null) {
                call.reject("Calendar provider returned nothing. Is a calendar account set up?");
                return;
            }
            while (cursor.moveToNext()) {
                JSObject cal = new JSObject();
                cal.put("id", getLong(cursor, CalendarContract.Calendars._ID, 0));
                cal.put("name", getString(cursor, CalendarContract.Calendars.CALENDAR_DISPLAY_NAME));
                cal.put("account", getString(cursor, CalendarContract.Calendars.ACCOUNT_NAME));
                cal.put("visible", getInt(cursor, CalendarContract.Calendars.VISIBLE, 1) == 1);
                cal.put("syncing", getInt(cursor, CalendarContract.Calendars.SYNC_EVENTS, 0) == 1);
                calendars.put(cal);
            }
        } catch (Exception err) {
            call.reject(err.getMessage() != null ? err.getMessage() : "Could not read calendars.");
            return;
        }

        JSObject result = new JSObject();
        result.put("calendars", calendars);
        call.resolve(result);
    }

    private static String orEmpty(String value) {
        return value == null ? "" : value;
    }

    private static String getString(Cursor cursor, String column) {
        int i = cursor.getColumnIndex(column);
        if (i == -1 || cursor.isNull(i)) return null;
        return cursor.getString(i);
    }

    private static long getLong(Cursor cursor, String column, long fallback) {
        int i = cursor.getColumnIndex(column);
        if (i == -1 || cursor.isNull(i)) return fallback;
        return cursor.getLong(i);
    }

    private static int getInt(Cursor cursor, String column, int fallback) {
        int i = cursor.getColumnIndex(column);
        if (i == -1 || cursor.isNull(i)) return fallback;
        return cursor.getInt(i);
    }
}
