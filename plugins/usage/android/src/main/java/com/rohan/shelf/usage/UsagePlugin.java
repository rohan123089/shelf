package com.rohan.shelf.usage;

import android.app.AppOpsManager;
import android.app.usage.UsageEvents;
import android.app.usage.UsageStats;
import android.app.usage.UsageStatsManager;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Process;
import android.provider.Settings;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * PACKAGE_USAGE_STATS door. Android does not show a normal runtime dialog —
 * requestPermissions opens Settings → Usage access. Tools get foreground time
 * aggregates and the current foreground package; Audit logs counts only.
 */
@CapacitorPlugin(name = "Usage")
public class UsagePlugin extends Plugin {

    private boolean hasUsageAccess() {
        Context ctx = getContext();
        if (ctx == null) return false;
        AppOpsManager appOps = (AppOpsManager) ctx.getSystemService(Context.APP_OPS_SERVICE);
        if (appOps == null) return false;
        int mode;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            mode = appOps.unsafeCheckOpNoThrow(
                AppOpsManager.OPSTR_GET_USAGE_STATS,
                Process.myUid(),
                ctx.getPackageName()
            );
        } else {
            mode = appOps.checkOpNoThrow(
                AppOpsManager.OPSTR_GET_USAGE_STATS,
                Process.myUid(),
                ctx.getPackageName()
            );
        }
        return mode == AppOpsManager.MODE_ALLOWED;
    }

    private JSObject permResult() {
        JSObject ret = new JSObject();
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.LOLLIPOP) {
            ret.put("usage", "unavailable");
            return ret;
        }
        ret.put("usage", hasUsageAccess() ? "granted" : "prompt");
        return ret;
    }

    @PluginMethod
    public void checkPermissions(PluginCall call) {
        call.resolve(permResult());
    }

    /**
     * Opens system Usage access settings. User must toggle Shelf on, then return.
     * Re-check with checkPermissions after they come back.
     */
    @PluginMethod
    public void requestPermissions(PluginCall call) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.LOLLIPOP) {
            call.resolve(permResult());
            return;
        }
        if (hasUsageAccess()) {
            call.resolve(permResult());
            return;
        }
        try {
            Intent intent = new Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            JSObject ret = permResult();
            ret.put("openedSettings", true);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Could not open Usage access settings: " + e.getMessage(), e);
        }
    }

    /** Opens Usage access settings even when already granted (for Fix in settings). */
    @PluginMethod
    public void openUsageSettings(PluginCall call) {
        try {
            Intent intent = new Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            JSObject ret = new JSObject();
            ret.put("ok", true);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Could not open Usage access settings: " + e.getMessage(), e);
        }
    }

    /**
     * Options: since (ms), until (ms), limit (int, default 40).
     * Returns { apps: [{ packageName, label, totalTimeForegroundMs, lastTimeUsed }] }
     * sorted by totalTimeForegroundMs desc. Labels best-effort.
     */
    @PluginMethod
    public void query(PluginCall call) {
        if (!hasUsageAccess()) {
            call.reject("Usage access is off. Tap Set up, or call Phone.allow('usage') and enable Shelf.");
            return;
        }

        Context ctx = getContext();
        UsageStatsManager usm = (UsageStatsManager) ctx.getSystemService(Context.USAGE_STATS_SERVICE);
        if (usm == null) {
            call.reject("UsageStatsManager is unavailable on this device.");
            return;
        }

        long until = call.getLong("until", System.currentTimeMillis());
        long since = call.getLong("since", until - 24L * 60L * 60L * 1000L);
        if (since < 0) since = 0;
        if (until < since) {
            call.reject("until must be >= since");
            return;
        }

        int limit = call.getInt("limit", 40);
        if (limit < 1) limit = 1;
        if (limit > 200) limit = 200;

        List<UsageStats> stats = usm.queryUsageStats(
            UsageStatsManager.INTERVAL_BEST, since, until
        );
        Map<String, Agg> byPkg = new HashMap<>();
        if (stats != null) {
            for (UsageStats s : stats) {
                if (s == null) continue;
                String pkg = s.getPackageName();
                if (pkg == null || pkg.isEmpty()) continue;
                long fg = s.getTotalTimeInForeground();
                long last = s.getLastTimeUsed();
                Agg a = byPkg.get(pkg);
                if (a == null) {
                    a = new Agg(pkg);
                    byPkg.put(pkg, a);
                }
                a.totalMs += fg;
                if (last > a.lastUsed) a.lastUsed = last;
            }
        }

        List<Agg> list = new ArrayList<>(byPkg.values());
        Collections.sort(list, new Comparator<Agg>() {
            @Override
            public int compare(Agg a, Agg b) {
                return Long.compare(b.totalMs, a.totalMs);
            }
        });

        PackageManager pm = ctx.getPackageManager();
        JSArray apps = new JSArray();
        int n = Math.min(limit, list.size());
        for (int i = 0; i < n; i++) {
            Agg a = list.get(i);
            if (a.totalMs <= 0 && a.lastUsed <= 0) continue;
            JSObject row = new JSObject();
            row.put("packageName", a.pkg);
            row.put("label", labelFor(pm, a.pkg));
            row.put("totalTimeForegroundMs", a.totalMs);
            row.put("lastTimeUsed", a.lastUsed);
            apps.put(row);
        }

        JSObject ret = new JSObject();
        ret.put("apps", apps);
        ret.put("since", since);
        ret.put("until", until);
        call.resolve(ret);
    }

    /**
     * Best-effort current foreground package from recent usage events.
     * Returns { packageName, label } or empty object when unknown.
     */
    @PluginMethod
    public void foreground(PluginCall call) {
        if (!hasUsageAccess()) {
            call.reject("Usage access is off. Tap Set up, or call Phone.allow('usage') and enable Shelf.");
            return;
        }

        Context ctx = getContext();
        UsageStatsManager usm = (UsageStatsManager) ctx.getSystemService(Context.USAGE_STATS_SERVICE);
        if (usm == null) {
            call.reject("UsageStatsManager is unavailable on this device.");
            return;
        }

        long until = System.currentTimeMillis();
        long since = until - 60L * 60L * 1000L; // look back up to 1h for last MOVE_TO_FOREGROUND
        UsageEvents events = usm.queryEvents(since, until);
        String lastFg = null;
        if (events != null) {
            UsageEvents.Event ev = new UsageEvents.Event();
            while (events.hasNextEvent()) {
                events.getNextEvent(ev);
                if (ev.getEventType() == UsageEvents.Event.MOVE_TO_FOREGROUND
                    || ev.getEventType() == UsageEvents.Event.ACTIVITY_RESUMED) {
                    String pkg = ev.getPackageName();
                    if (pkg != null && !pkg.isEmpty()) lastFg = pkg;
                }
            }
        }

        JSObject ret = new JSObject();
        if (lastFg != null) {
            ret.put("packageName", lastFg);
            ret.put("label", labelFor(ctx.getPackageManager(), lastFg));
        }
        call.resolve(ret);
    }

    private static String labelFor(PackageManager pm, String pkg) {
        try {
            ApplicationInfo ai = pm.getApplicationInfo(pkg, 0);
            CharSequence label = pm.getApplicationLabel(ai);
            return label != null ? label.toString() : pkg;
        } catch (Exception e) {
            return pkg;
        }
    }

    private static class Agg {
        final String pkg;
        long totalMs;
        long lastUsed;

        Agg(String pkg) {
            this.pkg = pkg;
        }
    }
}
