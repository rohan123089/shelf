package com.rohan.shelf.homescreen;

import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;

import org.json.JSONException;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/**
 * Everything the home-screen widget needs, in plain SharedPreferences so it
 * renders with no WebView running:
 *   registry  tool name -> { label, path, id, ns }   (from tools that declare a widget)
 *   content:X the last value / label / hint a tool pushed
 *   bind:N    appWidgetId -> tool name
 *   pending   a tool that asked to be pinned (config activity binds it silently)
 */
final class WidgetStore {

    static final String EXTRA_PATH = "shelf_home_path";
    static final String EXTRA_ID = "shelf_home_id";

    private static final String PREFS = "shelf_widgets";
    private static final String KEY_REGISTRY = "registry";
    private static final String KEY_PENDING_TOOL = "pending_tool";
    private static final String KEY_PENDING_AT = "pending_at";
    private static final long PENDING_TTL_MS = 2 * 60 * 1000L;

    private WidgetStore() {}

    private static SharedPreferences prefs(Context ctx) {
        return ctx.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    static JSONObject registry(Context ctx) {
        String raw = prefs(ctx).getString(KEY_REGISTRY, null);
        if (raw == null) return new JSONObject();
        try {
            return new JSONObject(raw);
        } catch (JSONException e) {
            return new JSONObject();
        }
    }

    static void setRegistry(Context ctx, JSONObject registry) {
        prefs(ctx).edit().putString(KEY_REGISTRY, registry.toString()).apply();
    }

    static JSONObject entry(Context ctx, String tool) {
        if (tool == null) return null;
        return registry(ctx).optJSONObject(tool);
    }

    static JSONObject content(Context ctx, String tool) {
        String raw = prefs(ctx).getString("content:" + tool, null);
        if (raw == null) return null;
        try {
            return new JSONObject(raw);
        } catch (JSONException e) {
            return null;
        }
    }

    static void setContent(Context ctx, String tool, JSONObject content) {
        prefs(ctx).edit().putString("content:" + tool, content.toString()).apply();
    }

    static String boundTool(Context ctx, int appWidgetId) {
        return prefs(ctx).getString("bind:" + appWidgetId, null);
    }

    static void bind(Context ctx, int appWidgetId, String tool) {
        prefs(ctx).edit().putString("bind:" + appWidgetId, tool).apply();
    }

    static void unbind(Context ctx, int appWidgetId) {
        prefs(ctx).edit().remove("bind:" + appWidgetId).apply();
    }

    /** Widget ids currently showing this tool. */
    static List<Integer> idsFor(Context ctx, String tool) {
        List<Integer> out = new ArrayList<>();
        for (Map.Entry<String, ?> e : prefs(ctx).getAll().entrySet()) {
            String k = e.getKey();
            if (!k.startsWith("bind:")) continue;
            if (tool.equals(e.getValue())) {
                try {
                    out.add(Integer.parseInt(k.substring(5)));
                } catch (NumberFormatException ignored) {}
            }
        }
        return out;
    }

    static void setPending(Context ctx, String tool) {
        prefs(ctx).edit()
            .putString(KEY_PENDING_TOOL, tool)
            .putLong(KEY_PENDING_AT, System.currentTimeMillis())
            .apply();
    }

    /** The tool that just asked to be pinned, once; null if none or stale. */
    static String takePending(Context ctx) {
        SharedPreferences p = prefs(ctx);
        String tool = p.getString(KEY_PENDING_TOOL, null);
        long at = p.getLong(KEY_PENDING_AT, 0L);
        p.edit().remove(KEY_PENDING_TOOL).remove(KEY_PENDING_AT).apply();
        if (tool == null) return null;
        if (System.currentTimeMillis() - at > PENDING_TTL_MS) return null;
        return tool;
    }

    /**
     * Intent that reopens Shelf at a www-relative path. Same extras the pinned
     * shortcut uses, so HomescreenPlugin's open / consume path handles it.
     */
    static Intent openIntent(Context ctx, String path, String id) {
        Intent launch = ctx.getPackageManager().getLaunchIntentForPackage(ctx.getPackageName());
        Intent intent = new Intent(Intent.ACTION_VIEW);
        if (launch != null && launch.getComponent() != null) {
            intent.setComponent(launch.getComponent());
        } else {
            intent.setPackage(ctx.getPackageName());
        }
        intent.putExtra(EXTRA_PATH, path);
        if (id != null) intent.putExtra(EXTRA_ID, id);
        intent.addFlags(
            Intent.FLAG_ACTIVITY_CLEAR_TOP |
            Intent.FLAG_ACTIVITY_SINGLE_TOP |
            Intent.FLAG_ACTIVITY_NEW_TASK
        );
        return intent;
    }
}
