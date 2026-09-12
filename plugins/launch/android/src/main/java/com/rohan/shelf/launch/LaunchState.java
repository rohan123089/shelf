package com.rohan.shelf.launch;

import android.content.Context;
import android.content.SharedPreferences;

import org.json.JSONArray;
import org.json.JSONException;

import java.util.Collections;
import java.util.HashSet;
import java.util.Set;

/**
 * Persisted launch-intercept policy. Survives WebView death (SharedPreferences,
 * same idea as notify-policy mute). Never stores UI text; package names only.
 */
public final class LaunchState {
    private static final String PREFS = "shelf_launch";
    private static final String KEY_ARMED = "armed";
    private static final String KEY_PACKAGES = "packages";
    private static final String KEY_ACTION = "action";

    private LaunchState() {}

    private static SharedPreferences prefs(Context ctx) {
        return ctx.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    public static boolean isArmed(Context ctx) {
        return prefs(ctx).getBoolean(KEY_ARMED, false);
    }

    public static String action(Context ctx) {
        String a = prefs(ctx).getString(KEY_ACTION, "home");
        return a == null || a.isEmpty() ? "home" : a;
    }

    public static Set<String> packages(Context ctx) {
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

    public static void arm(Context ctx, Set<String> packages, String action) {
        JSONArray arr = new JSONArray();
        if (packages != null) {
            for (String p : packages) {
                if (p != null && !p.isEmpty()) arr.put(p);
            }
        }
        String act = "home";
        if (action != null && !action.isEmpty()) act = action;
        prefs(ctx).edit()
            .putBoolean(KEY_ARMED, true)
            .putString(KEY_PACKAGES, arr.toString())
            .putString(KEY_ACTION, act)
            .apply();
    }

    public static void disarm(Context ctx) {
        prefs(ctx).edit()
            .putBoolean(KEY_ARMED, false)
            .putString(KEY_PACKAGES, "[]")
            .apply();
    }

    public static int packageCount(Context ctx) {
        return packages(ctx).size();
    }

    public static Set<String> empty() {
        return Collections.emptySet();
    }
}
