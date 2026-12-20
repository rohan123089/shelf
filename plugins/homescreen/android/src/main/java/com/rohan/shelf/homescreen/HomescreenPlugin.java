package com.rohan.shelf.homescreen;

import android.app.Activity;
import android.appwidget.AppWidgetManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.content.pm.ShortcutInfo;
import android.content.pm.ShortcutManager;
import android.graphics.drawable.Icon;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONException;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.List;

/**
 * Asks Android to pin a launcher shortcut that re-opens Shelf at a given path
 * (e.g. apps/run.html?id=…). The system shows its own confirm dialog.
 */
@CapacitorPlugin(name = "Homescreen")
public class HomescreenPlugin extends Plugin {

    private static final String EXTRA_PATH = "shelf_home_path";
    private static final String EXTRA_ID = "shelf_home_id";
    private static final String DRAWER_PATH = "apps/drawer.html";

    private String pendingPath = null;
    private String pendingId = null;

    @Override
    public void load() {
        Activity a = getActivity();
        if (a != null) {
            stashFromIntent(a.getIntent());
        }
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        if (intent == null) return;
        getActivity().setIntent(intent);
        if (intent.hasCategory(Intent.CATEGORY_HOME)) {
            JSObject home = new JSObject();
            home.put("path", DRAWER_PATH);
            notifyListeners("open", home);
            return;
        }
        String path = intent.getStringExtra(EXTRA_PATH);
        if (path == null || path.isEmpty()) return;
        String id = intent.getStringExtra(EXTRA_ID);
        clearExtras(intent);
        JSObject ev = new JSObject();
        ev.put("path", path);
        if (id != null) ev.put("id", id);
        notifyListeners("open", ev);
    }

    @PluginMethod
    public void isSupported(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("supported", pinSupported());
        call.resolve(ret);
    }

    /**
     * Options: id (string), label (string), path (string, www-relative, no leading /).
     * Android shows a system prompt; the user must confirm.
     */
    @PluginMethod
    public void pin(PluginCall call) {
        String id = call.getString("id");
        String label = call.getString("label");
        String path = call.getString("path");
        if (id == null || id.isEmpty() || label == null || label.isEmpty()) {
            call.reject("id and label are required");
            return;
        }
        if (path == null || path.isEmpty()) {
            call.reject("path is required");
            return;
        }
        if (path.startsWith("/")) {
            call.reject("path must be relative (no leading /)");
            return;
        }
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            call.reject("Pinned shortcuts need Android 8 or newer.");
            return;
        }
        ShortcutManager sm = getContext().getSystemService(ShortcutManager.class);
        if (sm == null || !sm.isRequestPinShortcutSupported()) {
            call.reject("This launcher does not support pinning shortcuts.");
            return;
        }

        Activity activity = getActivity();
        if (activity == null) {
            call.reject("No activity — try again from the app.");
            return;
        }

        Intent intent = new Intent(getContext(), activity.getClass());
        intent.setAction(Intent.ACTION_VIEW);
        intent.putExtra(EXTRA_PATH, path);
        intent.putExtra(EXTRA_ID, id);
        intent.addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_NEW_TASK);

        int iconRes = getContext().getApplicationInfo().icon;
        Icon icon = Icon.createWithResource(getContext(), iconRes > 0 ? iconRes : android.R.drawable.sym_def_app_icon);

        String shortLabel = label.length() > 25 ? label.substring(0, 25) : label;

        ShortcutInfo shortcut = new ShortcutInfo.Builder(getContext(), id)
            .setShortLabel(shortLabel)
            .setLongLabel(label.length() > 50 ? label.substring(0, 50) : label)
            .setIcon(icon)
            .setIntent(intent)
            .build();

        boolean asked = sm.requestPinShortcut(shortcut, null);
        JSObject ret = new JSObject();
        ret.put("ok", asked);
        call.resolve(ret);
    }

    /** Opens Android's App info → Permissions for this package. */
    @PluginMethod
    public void openAppSettings(PluginCall call) {
        try {
            Intent intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
            intent.setData(Uri.parse("package:" + getContext().getPackageName()));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            JSObject ret = new JSObject();
            ret.put("ok", true);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Could not open app settings: " + e.getMessage(), e);
        }
    }

    /**
     * If Shelf was opened from a home-screen shortcut (cold start), return that
     * path once and clear it. Warm starts use the "open" listener instead.
     */
    @PluginMethod
    public void consume(PluginCall call) {
        JSObject ret = new JSObject();
        if (pendingPath != null && !pendingPath.isEmpty()) {
            ret.put("path", pendingPath);
            if (pendingId != null) ret.put("id", pendingId);
            pendingPath = null;
            pendingId = null;
        }
        call.resolve(ret);
    }

    /* ---------------- app drawer (optional home) ---------------- */

    /** Launchable apps, A to Z: { apps: [{ package, label }] }. No icons. */
    @PluginMethod
    public void listApps(PluginCall call) {
        try {
            PackageManager pm = getContext().getPackageManager();
            Intent q = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER);
            List<ResolveInfo> list = pm.queryIntentActivities(q, 0);
            final java.util.Map<String, String> labels = new java.util.HashMap<>();
            List<String> pkgs = new ArrayList<>();
            for (ResolveInfo ri : list) {
                String pkg = ri.activityInfo.packageName;
                if (labels.containsKey(pkg)) continue;
                labels.put(pkg, String.valueOf(ri.loadLabel(pm)));
                pkgs.add(pkg);
            }
            Collections.sort(pkgs, new Comparator<String>() {
                @Override public int compare(String a, String b) {
                    return labels.get(a).compareToIgnoreCase(labels.get(b));
                }
            });
            JSArray arr = new JSArray();
            for (String pkg : pkgs) {
                JSObject o = new JSObject();
                o.put("package", pkg);
                o.put("label", labels.get(pkg));
                arr.put(o);
            }
            JSObject ret = new JSObject();
            ret.put("apps", arr);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Could not list apps: " + e.getMessage(), e);
        }
    }

    @PluginMethod
    public void launchApp(PluginCall call) {
        String pkg = call.getString("package", "");
        if (pkg == null || !pkg.matches("[A-Za-z][A-Za-z0-9_]*(\\.[A-Za-z0-9_]+)+")) {
            call.reject("Bad package name.");
            return;
        }
        try {
            Intent i = getContext().getPackageManager().getLaunchIntentForPackage(pkg);
            if (i == null) { call.reject("That app is not installed or has no launcher."); return; }
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i);
            call.resolve();
        } catch (Exception e) {
            call.reject("Could not open that app: " + e.getMessage(), e);
        }
    }

    /**
     * Opens Google's own search, the same screen the Pixel search bar opens.
     * With a query it searches for it; without one it opens the empty search.
     * Falls back to a web search in whatever handles it.
     */
    @PluginMethod
    public void googleSearch(PluginCall call) {
        String q = call.getString("query", "");
        q = q == null ? "" : q.trim();
        if (q.length() > 300) q = q.substring(0, 300);
        Context ctx = getContext();
        try {
            Intent i;
            if (q.isEmpty()) {
                i = new Intent("android.search.action.GLOBAL_SEARCH")
                    .setPackage("com.google.android.googlequicksearchbox");
            } else {
                i = new Intent(Intent.ACTION_WEB_SEARCH).putExtra(android.app.SearchManager.QUERY, q);
            }
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            try {
                ctx.startActivity(i);
            } catch (android.content.ActivityNotFoundException e) {
                Intent web = new Intent(Intent.ACTION_VIEW,
                    Uri.parse("https://www.google.com/search?q=" + Uri.encode(q)));
                web.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(web);
            }
            call.resolve();
        } catch (Exception e) {
            call.reject("Could not open search: " + e.getMessage(), e);
        }
    }

    private ComponentName homeAlias() {
        return new ComponentName(getContext(), "com.rohan.shelf.homescreen.HomeAlias");
    }

    /** { enabled, isDefault }: is Shelf offered as a home app, and is it the chosen one. */
    @PluginMethod
    public void homeStatus(PluginCall call) {
        PackageManager pm = getContext().getPackageManager();
        boolean enabled = pm.getComponentEnabledSetting(homeAlias())
            == PackageManager.COMPONENT_ENABLED_STATE_ENABLED;
        boolean isDefault = false;
        Intent h = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME);
        ResolveInfo ri = pm.resolveActivity(h, PackageManager.MATCH_DEFAULT_ONLY);
        if (ri != null && ri.activityInfo != null) {
            isDefault = getContext().getPackageName().equals(ri.activityInfo.packageName);
        }
        JSObject ret = new JSObject();
        ret.put("enabled", enabled);
        ret.put("isDefault", isDefault);
        call.resolve(ret);
    }

    /** on:true offers Shelf as a home app; on:false takes it back out. */
    @PluginMethod
    public void homeEnable(PluginCall call) {
        boolean on = Boolean.TRUE.equals(call.getBoolean("on", false));
        try {
            getContext().getPackageManager().setComponentEnabledSetting(
                homeAlias(),
                on ? PackageManager.COMPONENT_ENABLED_STATE_ENABLED
                   : PackageManager.COMPONENT_ENABLED_STATE_DISABLED,
                PackageManager.DONT_KILL_APP);
            call.resolve();
        } catch (Exception e) {
            call.reject("Could not change the home setting: " + e.getMessage(), e);
        }
    }

    /** Opens Android's "Default home app" screen so the person picks Shelf (or the old one). */
    @PluginMethod
    public void homeChoose(PluginCall call) {
        try {
            Intent i = new Intent(Settings.ACTION_HOME_SETTINGS);
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i);
            call.resolve();
        } catch (Exception e) {
            call.reject("Could not open the home app setting: " + e.getMessage(), e);
        }
    }

    /* ---------------- home-screen widget ---------------- */

    /**
     * Replace the list of tools that declared a widget.
     * tools: [{ tool, label, path, id, ns }]  (tool = My files name)
     */
    @PluginMethod
    public void widgetSync(PluginCall call) {
        JSArray list = call.getArray("tools");
        JSONObject reg = new JSONObject();
        try {
            if (list != null) {
                for (int i = 0; i < list.length(); i++) {
                    JSONObject t = list.getJSONObject(i);
                    String tool = t.optString("tool", "");
                    String path = t.optString("path", "");
                    if (tool.isEmpty() || path.isEmpty() || path.startsWith("/")) continue;
                    JSONObject e = new JSONObject();
                    e.put("label", t.optString("label", tool));
                    e.put("path", path);
                    e.put("id", t.optString("id", ""));
                    String ns = t.optString("ns", "");
                    if (!ns.isEmpty()) e.put("ns", ns);
                    reg.put(tool, e);
                }
            }
        } catch (JSONException e) {
            call.reject("tools must be a list of objects");
            return;
        }
        WidgetStore.setRegistry(getContext(), reg);
        ShelfWidgetProvider.refreshAll(getContext());
        JSObject ret = new JSObject();
        ret.put("registered", reg.length());
        ret.put("placed", ShelfWidgetProvider.placedCount(getContext()));
        call.resolve(ret);
    }

    /** One tool's widget content: value, label, hint (all short strings). */
    @PluginMethod
    public void widgetSet(PluginCall call) {
        String tool = call.getString("tool");
        if (tool == null || tool.isEmpty()) {
            call.reject("tool is required");
            return;
        }
        if (WidgetStore.entry(getContext(), tool) == null) {
            call.reject("This tool has no widget. Add application/shelf-widget to it under My files.");
            return;
        }
        storeContent(tool, call.getString("value"), call.getString("label"), call.getString("hint"));
        JSObject ret = new JSObject();
        ret.put("ok", true);
        ret.put("placed", ShelfWidgetProvider.refresh(getContext(), tool));
        call.resolve(ret);
    }

    /**
     * db.report() mirror: every registered tool whose widget declared this
     * Store namespace gets the summary. Quietly matches nothing for other tools.
     */
    @PluginMethod
    public void widgetReport(PluginCall call) {
        String ns = call.getString("ns");
        int matched = 0;
        if (ns != null && !ns.isEmpty()) {
            JSONObject reg = WidgetStore.registry(getContext());
            java.util.Iterator<String> keys = reg.keys();
            while (keys.hasNext()) {
                String tool = keys.next();
                JSONObject e = reg.optJSONObject(tool);
                if (e == null || !ns.equals(e.optString("ns", ""))) continue;
                storeContent(tool, call.getString("value"), call.getString("label"), call.getString("hint"));
                ShelfWidgetProvider.refresh(getContext(), tool);
                matched++;
            }
        }
        JSObject ret = new JSObject();
        ret.put("matched", matched);
        call.resolve(ret);
    }

    /**
     * Ask the launcher to place this tool's widget. Android shows its own
     * confirm prompt. Launchers that cannot pin widgets: long-press home → Widgets → Shelf.
     */
    @PluginMethod
    public void widgetPin(PluginCall call) {
        String tool = call.getString("tool");
        if (tool == null || WidgetStore.entry(getContext(), tool) == null) {
            call.reject("This tool has no widget. Add application/shelf-widget to it under My files.");
            return;
        }
        AppWidgetManager mgr = AppWidgetManager.getInstance(getContext());
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O || !mgr.isRequestPinAppWidgetSupported()) {
            JSObject ret = new JSObject();
            ret.put("ok", false);
            ret.put("supported", false);
            call.resolve(ret);
            return;
        }
        WidgetStore.setPending(getContext(), tool);
        boolean asked = mgr.requestPinAppWidget(
            new ComponentName(getContext(), ShelfWidgetProvider.class), null, null
        );
        JSObject ret = new JSObject();
        ret.put("ok", asked);
        ret.put("supported", true);
        call.resolve(ret);
    }

    private void storeContent(String tool, String value, String label, String hint) {
        try {
            JSONObject c = new JSONObject();
            c.put("value", value == null ? "" : value);
            c.put("label", label == null ? "" : label);
            c.put("hint", hint == null ? "" : hint);
            c.put("at", System.currentTimeMillis());
            WidgetStore.setContent(getContext(), tool, c);
        } catch (JSONException ignored) {}
    }

    /* ---------------- launcher search ---------------- */

    /**
     * Publish tools as dynamic shortcuts so the launcher's search can find them
     * by name. tools: [{ id, label, path }], best first; only as many as Android allows.
     */
    @PluginMethod
    public void searchSync(PluginCall call) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.N_MR1) {
            call.reject("Launcher search needs Android 7.1 or newer.");
            return;
        }
        ShortcutManager sm = getContext().getSystemService(ShortcutManager.class);
        if (sm == null) {
            call.reject("This phone has no shortcut manager.");
            return;
        }
        JSArray list = call.getArray("tools");
        int total = list == null ? 0 : list.length();
        int max = sm.getMaxShortcutCountPerActivity();
        int iconRes = getContext().getApplicationInfo().icon;
        Icon icon = Icon.createWithResource(
            getContext(),
            iconRes > 0 ? iconRes : android.R.drawable.sym_def_app_icon
        );

        List<ShortcutInfo> out = new ArrayList<>();
        try {
            for (int i = 0; i < total && out.size() < max; i++) {
                JSONObject t = list.getJSONObject(i);
                String id = t.optString("id", "");
                String label = t.optString("label", "");
                String path = t.optString("path", "");
                if (id.isEmpty() || label.isEmpty() || path.isEmpty() || path.startsWith("/")) continue;
                String shortLabel = label.length() > 25 ? label.substring(0, 25) : label;
                String longLabel = label + " \u00b7 Shelf";
                ShortcutInfo.Builder b = new ShortcutInfo.Builder(getContext(), "tool-" + id)
                    .setShortLabel(shortLabel)
                    .setLongLabel(longLabel.length() > 50 ? longLabel.substring(0, 50) : longLabel)
                    .setIcon(icon)
                    .setRank(out.size())
                    .setIntent(WidgetStore.openIntent(getContext(), path, "tool-" + id));
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) b.setLongLived(true);
                out.add(b.build());
            }
        } catch (JSONException e) {
            call.reject("tools must be a list of objects");
            return;
        }

        boolean ok;
        try {
            ok = sm.setDynamicShortcuts(out);
        } catch (Exception e) {
            call.reject("Could not publish for search: " + e.getMessage(), e);
            return;
        }
        JSObject ret = new JSObject();
        ret.put("ok", ok);
        ret.put("published", ok ? out.size() : 0);
        ret.put("total", total);
        ret.put("max", max);
        call.resolve(ret);
    }

    @PluginMethod
    public void searchClear(PluginCall call) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N_MR1) {
            ShortcutManager sm = getContext().getSystemService(ShortcutManager.class);
            if (sm != null) {
                try { sm.removeAllDynamicShortcuts(); } catch (Exception ignored) {}
            }
        }
        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    private boolean pinSupported() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return false;
        ShortcutManager sm = getContext().getSystemService(ShortcutManager.class);
        return sm != null && sm.isRequestPinShortcutSupported();
    }

    private void stashFromIntent(Intent intent) {
        if (intent == null) return;
        if (intent.hasCategory(Intent.CATEGORY_HOME)) {
            pendingPath = DRAWER_PATH;
            pendingId = null;
            return;
        }
        String path = intent.getStringExtra(EXTRA_PATH);
        if (path == null || path.isEmpty()) return;
        pendingPath = path;
        pendingId = intent.getStringExtra(EXTRA_ID);
        clearExtras(intent);
    }

    private void clearExtras(Intent intent) {
        intent.removeExtra(EXTRA_PATH);
        intent.removeExtra(EXTRA_ID);
    }
}
