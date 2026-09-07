package com.rohan.shelf.notifypolicy;

import android.service.notification.NotificationListenerService;
import android.service.notification.StatusBarNotification;

/**
 * Cancels posted notifications while mute is armed.
 * Never reads or stores notification title/text — only packageName for the filter.
 */
public class ShelfNotificationListener extends NotificationListenerService {

    @Override
    public void onNotificationPosted(StatusBarNotification sbn) {
        if (sbn == null) return;
        String pkg = sbn.getPackageName();
        if (!NotifyPolicyState.get().shouldCancel(pkg, getPackageName())) return;
        try {
            cancelNotification(sbn.getKey());
            NotifyPolicyState.get().noteCancelled();
        } catch (Exception ignored) {
            // Best-effort — OEM quirks / already dismissed.
        }
    }
}
