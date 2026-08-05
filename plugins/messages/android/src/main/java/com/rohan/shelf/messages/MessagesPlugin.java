package com.rohan.shelf.messages;

import android.Manifest;
import android.content.ContentResolver;
import android.content.Context;
import android.content.SharedPreferences;
import android.database.ContentObserver;
import android.database.Cursor;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.provider.Telephony;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

/**
 * Reads SMS via ContentResolver. Supports sinceId deltas, RECEIVE_SMS wake,
 * and a foreground ContentObserver. Bodies go to tools; Audit logs counts only.
 */
@CapacitorPlugin(
    name = "Messages",
    permissions = {
        @Permission(
            alias = "sms",
            strings = {
                Manifest.permission.READ_SMS,
                Manifest.permission.RECEIVE_SMS
            }
        )
    }
)
public class MessagesPlugin extends Plugin {

    private static MessagesPlugin instance;
    private ContentObserver observer;
    private boolean observing = false;

    @Override
    public void load() {
        instance = this;
        startObserving();
    }

    @Override
    protected void handleOnDestroy() {
        stopObserving();
        if (instance == this) instance = null;
        super.handleOnDestroy();
    }

    @Override
    protected void handleOnResume() {
        super.handleOnResume();
        startObserving();
        if (isDirty()) {
            notifyDirty("resume");
        }
    }

    /** Called from SmsReceivedReceiver when a broadcast arrives. */
    static void onSmsBroadcast(Context ctx) {
        MessagesPlugin p = instance;
        if (p != null) {
            p.notifyDirty("broadcast");
        }
    }

    private void notifyDirty(String reason) {
        JSObject ev = new JSObject();
        ev.put("reason", reason);
        ev.put("at", System.currentTimeMillis());
        notifyListeners("smsReceived", ev);
    }

    private SharedPreferences prefs() {
        return getContext().getApplicationContext()
            .getSharedPreferences(SmsReceivedReceiver.PREFS, Context.MODE_PRIVATE);
    }

    private boolean isDirty() {
        return prefs().getBoolean(SmsReceivedReceiver.KEY_DIRTY, false);
    }

    private void startObserving() {
        if (observing) return;
        if (getPermissionState("sms") != PermissionState.GRANTED) return;
        try {
            Handler h = new Handler(Looper.getMainLooper());
            observer = new ContentObserver(h) {
                @Override
                public void onChange(boolean selfChange) {
                    prefs().edit()
                        .putBoolean(SmsReceivedReceiver.KEY_DIRTY, true)
                        .putLong(SmsReceivedReceiver.KEY_DIRTY_AT, System.currentTimeMillis())
                        .apply();
                    notifyDirty("observer");
                }
            };
            getContext().getContentResolver().registerContentObserver(
                Telephony.Sms.CONTENT_URI, true, observer
            );
            observing = true;
        } catch (Exception ignored) {
            observing = false;
        }
    }

    private void stopObserving() {
        if (!observing || observer == null) return;
        try {
            getContext().getContentResolver().unregisterContentObserver(observer);
        } catch (Exception ignored) {}
        observer = null;
        observing = false;
    }

    @PluginMethod
    public void checkPermissions(PluginCall call) {
        call.resolve(permResult());
    }

    @PluginMethod
    public void requestPermissions(PluginCall call) {
        if (getPermissionState("sms") == PermissionState.GRANTED) {
            startObserving();
            call.resolve(permResult());
            return;
        }
        requestPermissionForAlias("sms", call, "smsPermCallback");
    }

    @PermissionCallback
    private void smsPermCallback(PluginCall call) {
        if (getPermissionState("sms") == PermissionState.GRANTED) {
            startObserving();
        }
        call.resolve(permResult());
    }

    private JSObject permResult() {
        JSObject ret = new JSObject();
        PermissionState state = getPermissionState("sms");
        if (state == PermissionState.GRANTED) {
            ret.put("sms", "granted");
        } else if (state == PermissionState.DENIED) {
            ret.put("sms", "denied");
        } else {
            ret.put("sms", "prompt");
        }
        return ret;
    }

    /**
     * Options: limit (int, default 50), sinceId (string, optional).
     * When sinceId is set, returns only messages with _ID greater than it
     * (oldest-first among the delta, capped by limit). Otherwise newest first.
     * Each message: id, address, body, date (ms), type (inbox|sent|other).
     */
    @PluginMethod
    public void getMessages(PluginCall call) {
        if (getPermissionState("sms") != PermissionState.GRANTED) {
            call.reject("SMS permission is denied. Tap Set up, or Fix in settings.");
            return;
        }

        int limit = call.getInt("limit", 50);
        if (limit < 1) limit = 1;
        if (limit > 500) limit = 500;

        String sinceId = call.getString("sinceId", null);
        long since = -1;
        if (sinceId != null && !sinceId.isEmpty()) {
            try {
                since = Long.parseLong(sinceId);
            } catch (NumberFormatException e) {
                call.reject("sinceId must be a numeric SMS id string.");
                return;
            }
        }

        ContentResolver cr = getContext().getContentResolver();
        Uri uri = Telephony.Sms.CONTENT_URI;
        String[] projection = new String[] {
            Telephony.Sms._ID,
            Telephony.Sms.ADDRESS,
            Telephony.Sms.BODY,
            Telephony.Sms.DATE,
            Telephony.Sms.TYPE
        };

        String selection = null;
        String[] selectionArgs = null;
        String order;
        if (since >= 0) {
            selection = Telephony.Sms._ID + " > ?";
            selectionArgs = new String[] { String.valueOf(since) };
            order = Telephony.Sms._ID + " ASC";
        } else {
            order = Telephony.Sms.DEFAULT_SORT_ORDER;
        }

        JSArray messages = new JSArray();
        Cursor cursor = null;
        try {
            cursor = cr.query(uri, projection, selection, selectionArgs, order);
            if (cursor != null) {
                int n = 0;
                while (cursor.moveToNext() && n < limit) {
                    JSObject msg = new JSObject();
                    msg.put("id", cursor.getString(0));
                    msg.put("address", cursor.getString(1) != null ? cursor.getString(1) : "");
                    msg.put("body", cursor.getString(2) != null ? cursor.getString(2) : "");
                    msg.put("date", cursor.getLong(3));
                    int type = cursor.getInt(4);
                    String typeLabel = "other";
                    if (type == Telephony.Sms.MESSAGE_TYPE_INBOX) typeLabel = "inbox";
                    else if (type == Telephony.Sms.MESSAGE_TYPE_SENT) typeLabel = "sent";
                    msg.put("type", typeLabel);
                    messages.put(msg);
                    n++;
                }
            }
        } catch (Exception e) {
            call.reject("Could not read messages: " + e.getMessage(), e);
            return;
        } finally {
            if (cursor != null) cursor.close();
        }

        JSObject ret = new JSObject();
        ret.put("messages", messages);
        call.resolve(ret);
    }

    /** Return and clear the dirty flag set by RECEIVE_SMS / ContentObserver. */
    @PluginMethod
    public void consumeDirty(PluginCall call) {
        SharedPreferences p = prefs();
        boolean dirty = p.getBoolean(SmsReceivedReceiver.KEY_DIRTY, false);
        long at = p.getLong(SmsReceivedReceiver.KEY_DIRTY_AT, 0);
        if (dirty) {
            p.edit()
                .putBoolean(SmsReceivedReceiver.KEY_DIRTY, false)
                .apply();
        }
        JSObject ret = new JSObject();
        ret.put("dirty", dirty);
        ret.put("at", at);
        call.resolve(ret);
    }

    @PluginMethod
    public void checkDirty(PluginCall call) {
        SharedPreferences p = prefs();
        JSObject ret = new JSObject();
        ret.put("dirty", p.getBoolean(SmsReceivedReceiver.KEY_DIRTY, false));
        ret.put("at", p.getLong(SmsReceivedReceiver.KEY_DIRTY_AT, 0));
        call.resolve(ret);
    }
}
