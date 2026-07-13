package com.rohan.shelf.messages;

import android.Manifest;
import android.content.ContentResolver;
import android.database.Cursor;
import android.net.Uri;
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
 * Reads SMS from the phone's inbox. Permission is Android READ_SMS —
 * no Google login. Bodies are returned to the tool; Audit only logs counts.
 */
@CapacitorPlugin(
    name = "Messages",
    permissions = {
        @Permission(
            alias = "sms",
            strings = { Manifest.permission.READ_SMS }
        )
    }
)
public class MessagesPlugin extends Plugin {

    @PluginMethod
    public void checkPermissions(PluginCall call) {
        call.resolve(permResult());
    }

    @PluginMethod
    public void requestPermissions(PluginCall call) {
        if (getPermissionState("sms") == PermissionState.GRANTED) {
            call.resolve(permResult());
            return;
        }
        requestPermissionForAlias("sms", call, "smsPermCallback");
    }

    @PermissionCallback
    private void smsPermCallback(PluginCall call) {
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
     * Options: limit (int, default 50). Newest first.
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

        ContentResolver cr = getContext().getContentResolver();
        Uri uri = Telephony.Sms.CONTENT_URI;
        String[] projection = new String[] {
            Telephony.Sms._ID,
            Telephony.Sms.ADDRESS,
            Telephony.Sms.BODY,
            Telephony.Sms.DATE,
            Telephony.Sms.TYPE
        };

        JSArray messages = new JSArray();
        Cursor cursor = null;
        try {
            cursor = cr.query(uri, projection, null, null, Telephony.Sms.DEFAULT_SORT_ORDER);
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
}
