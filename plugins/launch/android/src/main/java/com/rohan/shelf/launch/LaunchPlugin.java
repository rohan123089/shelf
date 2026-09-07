package com.rohan.shelf.launch;

import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.provider.Settings;
import android.text.TextUtils;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.util.HashSet;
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
        LaunchState.disarm(getContext());
        JSObject ret = statusObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void status(PluginCall call) {
        call.resolve(statusObject());
    }
}
