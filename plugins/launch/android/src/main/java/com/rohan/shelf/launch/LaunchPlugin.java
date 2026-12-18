package com.rohan.shelf.launch;

import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.provider.Settings;
import android.text.TextUtils;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.HashSet;
import java.util.List;
import java.util.Set;

/**
 * Launch-intercept door. User enables Shelf under Settings → Accessibility.
 * Tools arm a package list; the service sends Home when a listed app opens.
 * Activity logs package counts only — never the package name strings.
 */
@CapacitorPlugin(name = "Launch")
public class LaunchPlugin extends Plugin {

    private boolean hasAccessibilityAccess() {
        Context ctx = getContext();
        if (ctx == null) return false;
        String flat = Settings.Secure.getString(
            ctx.getContentResolver(),
            Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES
        );
        if (TextUtils.isEmpty(flat)) return false;
        ComponentName expected = new ComponentName(ctx, ShelfLaunchService.class);
        String want = expected.flattenToString();
        String wantAlt = expected.getPackageName() + "/" + expected.getClassName();
        for (String part : flat.split(":")) {
            if (part == null || part.isEmpty()) continue;
            ComponentName cn = ComponentName.unflattenFromString(part);
            if (cn != null && cn.equals(expected)) return true;
            if (want.equals(part) || wantAlt.equals(part)) return true;
        }
        return false;
    }

    private JSObject permResult() {
        JSObject ret = new JSObject();
        ret.put("launch", hasAccessibilityAccess() ? "granted" : "prompt");
        return ret;
    }

    private JSObject statusObject() {
        Context ctx = getContext();
        JSObject ret = permResult();
        ret.put("serviceEnabled", hasAccessibilityAccess());
        ret.put("armed", LaunchState.isArmed(ctx));
        ret.put("packageCount", LaunchState.packageCount(ctx));
        ret.put("action", LaunchState.action(ctx));
        ret.put("ruleCount", LaunchState.ruleCount(ctx));
        ret.put("locked", LaunchState.isLocked(ctx));
        ret.put("lockedUntil", LaunchState.isLocked(ctx) ? LaunchState.lockUntil(ctx) : 0);
        return ret;
    }

    @PluginMethod
    public void checkPermissions(PluginCall call) {
        call.resolve(permResult());
    }

    /** Opens Settings → Accessibility so the user can enable Shelf. */
    @PluginMethod
    public void requestPermissions(PluginCall call) {
        if (hasAccessibilityAccess()) {
            call.resolve(permResult());
            return;
        }
        try {
            Intent intent = new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            JSObject ret = permResult();
            ret.put("openedSettings", true);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Could not open Accessibility settings: " + e.getMessage(), e);
        }
    }

    @PluginMethod
    public void openAccessibilitySettings(PluginCall call) {
        try {
            Intent intent = new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            JSObject ret = new JSObject();
            ret.put("ok", true);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Could not open Accessibility settings: " + e.getMessage(), e);
        }
    }

    /**
     * Arm intercept. Options: packages (string[]), action ("home").
     * Empty packages + armed still means "armed with no targets" — prefer disarm.
     */
    @PluginMethod
    public void arm(PluginCall call) {
        if (rejectIfLocked(call)) return;
        if (!hasAccessibilityAccess()) {
            call.reject(
                "Accessibility is off. Tap Set up, or call Phone.allow('launch') and enable Shelf launch intercept."
            );
            return;
        }
        Set<String> packages = new HashSet<>();
        JSArray arr = call.getArray("packages");
        if (arr != null) {
            try {
                for (int i = 0; i < arr.length(); i++) {
                    String p = arr.getString(i);
                    if (p != null && !p.isEmpty()) packages.add(p);
                }
            } catch (Exception e) {
                call.reject("Invalid packages list.", e);
                return;
            }
        }
        String action = call.getString("action", "home");
        if (action == null || action.isEmpty()) action = "home";
        if (!"home".equals(action)) {
            call.reject("Only action \"home\" is supported right now.");
            return;
        }
        if (packages.isEmpty()) {
            call.reject("launchArm needs at least one package name.");
            return;
        }
        LaunchState.arm(getContext(), packages, action);
        JSObject ret = statusObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void disarm(PluginCall call) {
        if (rejectIfLocked(call)) return;
        LaunchState.disarm(getContext());
        JSObject ret = statusObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    private boolean rejectIfLocked(PluginCall call) {
        if (!LaunchState.isLocked(getContext())) return false;
        call.reject("Launch policy is locked until " + LaunchState.lockUntil(getContext()) + " (epoch ms).");
        return true;
    }

    /**
     * Replace every rule. Each rule: { id, packages[], days[0-6], from, to (minutes),
     * until (epoch ms), action: "home"|"open", openPackage | openPath [, openId] }.
     * The tool decides all of it; this only stores and enforces.
     */
    @PluginMethod
    public void setRules(PluginCall call) {
        if (rejectIfLocked(call)) return;
        if (!hasAccessibilityAccess()) {
            call.reject("Accessibility is off. Tap Set up, or call Phone.allow('launch') and enable Shelf launch intercept.");
            return;
        }
        JSArray arr = call.getArray("rules");
        JSONArray out = arr == null ? new JSONArray() : arr;
        LaunchState.setRules(getContext(), out);
        JSObject ret = statusObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void clearRules(PluginCall call) {
        if (rejectIfLocked(call)) return;
        LaunchState.setRules(getContext(), new JSONArray());
        JSObject ret = statusObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    /**
     * Let a rule stand down until `until` (epoch ms). Only rules the tool marked
     * allowGrants can be granted; works while locked, since the tool opted in.
     */
    @PluginMethod
    public void grant(PluginCall call) {
        String id = call.getString("id");
        Long until = call.getLong("until");
        if (id == null || id.isEmpty()) {
            call.reject("grant needs a rule `id`.");
            return;
        }
        if (until == null || until <= System.currentTimeMillis()) {
            call.reject("grant needs an `until` time in the future (epoch ms).");
            return;
        }
        boolean ok = false;
        for (LaunchRules.Rule r : LaunchState.rules(getContext())) {
            if (id.equals(r.id) && r.allowGrants) { ok = true; break; }
        }
        if (!ok) {
            call.reject("No rule \"" + id + "\" with allowGrants. The tool must opt in when it sets the rule.");
            return;
        }
        LaunchState.grant(getContext(), id, until);
        JSObject ret = statusObject();
        ret.put("ok", true);
        ret.put("grantedUntil", until);
        call.resolve(ret);
    }

    /** Freeze policy until a time. Can be extended, never shortened. */
    @PluginMethod
    public void lock(PluginCall call) {
        Long until = call.getLong("until");
        if (until == null || until <= System.currentTimeMillis()) {
            call.reject("lock needs an `until` time in the future (epoch ms).");
            return;
        }
        long existing = LaunchState.isLocked(getContext()) ? LaunchState.lockUntil(getContext()) : 0;
        if (until < existing) {
            call.reject("Lock can be extended, not shortened.");
            return;
        }
        boolean blockSettings = Boolean.TRUE.equals(call.getBoolean("blockSettings", false));
        if (LaunchState.isLocked(getContext()) && !blockSettings && LaunchState.lockBlocksSettings(getContext())) {
            blockSettings = true; // cannot loosen while locked
        }
        LaunchState.lock(getContext(), until, blockSettings);
        JSObject ret = statusObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    /** Launchable apps, so a tool can offer a picker. Labels + package names. */
    @PluginMethod
    public void apps(PluginCall call) {
        PackageManager pm = getContext().getPackageManager();
        Intent main = new Intent(Intent.ACTION_MAIN);
        main.addCategory(Intent.CATEGORY_LAUNCHER);
        List<ResolveInfo> list = pm.queryIntentActivities(main, 0);
        JSArray out = new JSArray();
        Set<String> seen = new HashSet<>();
        for (ResolveInfo ri : list) {
            String pkg = ri.activityInfo.packageName;
            if (!seen.add(pkg)) continue;
            JSObject o = new JSObject();
            o.put("packageName", pkg);
            o.put("label", String.valueOf(ri.loadLabel(pm)));
            out.put(o);
        }
        JSObject ret = new JSObject();
        ret.put("apps", out);
        call.resolve(ret);
    }

    @PluginMethod
    public void status(PluginCall call) {
        call.resolve(statusObject());
    }
}
