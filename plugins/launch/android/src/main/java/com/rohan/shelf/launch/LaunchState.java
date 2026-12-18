package com.rohan.shelf.launch;

import android.content.Context;
import android.content.SharedPreferences;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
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
    private static final String KEY_RULES = "rules";
    private static final String KEY_LOCK_UNTIL = "lockUntil";
    private static final String KEY_LOCK_SETTINGS = "lockSettings";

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

    /* ---------- rules (tool-supplied policy) ---------- */

    public static List<LaunchRules.Rule> rules(Context ctx) {
        List<LaunchRules.Rule> out = new ArrayList<>();
        try {
            JSONArray arr = new JSONArray(prefs(ctx).getString(KEY_RULES, "[]"));
            for (int i = 0; i < arr.length(); i++) {
                JSONObject o = arr.optJSONObject(i);
                if (o == null) continue;
                LaunchRules.Rule r = new LaunchRules.Rule();
                r.id = o.optString("id", "");
                JSONArray pk = o.optJSONArray("packages");
                if (pk != null) for (int j = 0; j < pk.length(); j++) {
                    String p = pk.optString(j, "");
                    if (!p.isEmpty()) r.packages.add(p);
                }
                JSONArray dy = o.optJSONArray("days");
                if (dy != null) for (int j = 0; j < dy.length(); j++) r.days.add(dy.optInt(j, 0));
                r.from = o.optInt("from", -1);
                r.to = o.optInt("to", -1);
                r.until = o.optLong("until", 0);
                r.action = o.optString("action", "home");
                r.openPackage = o.optString("openPackage", "");
                r.openPath = o.optString("openPath", "");
                r.openId = o.optString("openId", "");
                out.add(r);
            }
        } catch (JSONException ignored) {
        }
        return out;
    }

    public static void setRules(Context ctx, JSONArray rules) {
        prefs(ctx).edit().putString(KEY_RULES, rules == null ? "[]" : rules.toString()).apply();
    }

    public static int ruleCount(Context ctx) {
        return rules(ctx).size();
    }

    /* ---------- lock (tool asks policy not to be loosened until a time) ---------- */

    public static long lockUntil(Context ctx) {
        return prefs(ctx).getLong(KEY_LOCK_UNTIL, 0);
    }

    public static boolean isLocked(Context ctx) {
        return lockUntil(ctx) > System.currentTimeMillis();
    }

    public static boolean lockBlocksSettings(Context ctx) {
        return isLocked(ctx) && prefs(ctx).getBoolean(KEY_LOCK_SETTINGS, false);
    }

    public static void lock(Context ctx, long until, boolean blockSettings) {
        prefs(ctx).edit()
            .putLong(KEY_LOCK_UNTIL, until)
            .putBoolean(KEY_LOCK_SETTINGS, blockSettings)
            .apply();
    }

    public static int packageCount(Context ctx) {
        return packages(ctx).size();
    }

    public static Set<String> empty() {
        return Collections.emptySet();
    }
}
