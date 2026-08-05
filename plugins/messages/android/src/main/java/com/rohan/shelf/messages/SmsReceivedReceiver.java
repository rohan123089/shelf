package com.rohan.shelf.messages;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;

/**
 * Sideload wake on SMS. Marks a dirty flag; the Messages plugin and JS
 * Jobs catch-up drain it. Does not read message bodies here.
 */
public class SmsReceivedReceiver extends BroadcastReceiver {

    static final String PREFS = "shelf_messages";
    static final String KEY_DIRTY = "sms_dirty";
    static final String KEY_DIRTY_AT = "sms_dirty_at";

    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null) return;
        SharedPreferences prefs = context.getApplicationContext()
            .getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        prefs.edit()
            .putBoolean(KEY_DIRTY, true)
            .putLong(KEY_DIRTY_AT, System.currentTimeMillis())
            .apply();
        MessagesPlugin.onSmsBroadcast(context.getApplicationContext());
    }
}
