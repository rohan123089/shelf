package com.rohan.shelf.notifypolicy;

import android.content.Context;
import android.content.SharedPreferences;

import org.json.JSONArray;
import org.json.JSONException;

import java.util.Collections;
import java.util.HashSet;
import java.util.Set;

/**
 * Persisted mute policy for the notification listener. Survives process death
 * and is visible to ShelfNotificationListener (same prefs file). Package lists
 * only — never notification title/text.
 */
final class NotifyPolicyState {
    private static final String PREFS = "shelf_notify_policy";
    private static final String KEY_MUTE = "mute";
    private static final String KEY_PACKAGES = "packages";
    private static final String KEY_CANCELLED = "cancelled";

    private NotifyPolicyState() {}

    private static SharedPreferences prefs(Context ctx) {
        return ctx.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    static void setMute(Context ctx, boolean enabled, Set<String> pkgs) {
        JSONArray arr = new JSONArray();
        if (enabled && pkgs != null) {
            for (String p : pkgs) {
                if (p != null && !p.isEmpty()) arr.put(p);
            }
        }
        SharedPreferences.Editor ed = prefs(ctx).edit()
            .putBoolean(KEY_MUTE, enabled)
            .putString(KEY_PACKAGES, arr.toString());
        if (!enabled) ed.putInt(KEY_CANCELLED, 0);
        ed.apply();
    }

    static boolean isMuteEnabled(Context ctx) {
        return prefs(ctx).getBoolean(KEY_MUTE, false);
    }

    /** Snapshot of package filter size (0 = all-other-apps mode). */
    static int packageCount(Context ctx) {
        return packages(ctx).size();
    }

    static Set<String> packages(Context ctx) {
        String raw = prefs(ctx).getString(KEY_PACKAGES, "[]");
        Set<String> out = new HashSet<>();
        try {
            JSONArray arr = new JSONArray(raw == null ? "[]" : raw);
            for (int i = 0; i < arr.length(); i++) {
                String p = arr.optString(i, "");
                if (p != null && !p.isEmpty()) out.add(p);
            }
        } catch (JSONException ignored) {
        }
        return out;
    }

    static boolean shouldCancel(Context ctx, String packageName, String selfPackage) {
        if (!isMuteEnabled(ctx)) return false;
        if (packageName == null || packageName.isEmpty()) return false;
        if (selfPackage != null && packageName.equals(selfPackage)) return false;
        Set<String> pkgs = packages(ctx);
        if (pkgs.isEmpty()) return true;
        return pkgs.contains(packageName);
    }

    static void noteCancelled(Context ctx) {
        SharedPreferences p = prefs(ctx);
        p.edit().putInt(KEY_CANCELLED, p.getInt(KEY_CANCELLED, 0) + 1).apply();
    }

    static int getCancelledCount(Context ctx) {
        return prefs(ctx).getInt(KEY_CANCELLED, 0);
    }

    static Set<String> empty() {
        return Collections.emptySet();
    }
}
