package com.rohan.shelf.notifypolicy;

import android.app.NotificationManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.provider.Settings;
import android.text.TextUtils;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.util.HashSet;
import java.util.List;
import java.util.Set;

/**
 * Notification-access door. User enables Shelf under Settings → Notification
 * access (listener). Tools arm mute/block; the listener cancels matching posts.
 * Activity logs counts only — never notification contents or package names.
 */
@CapacitorPlugin(name = "NotifyPolicy")
public class NotifyPolicyPlugin extends Plugin {

    private boolean hasListenerAccess() {
        Context ctx = getContext();
        if (ctx == null) return false;
        String flat = Settings.Secure.getString(
            ctx.getContentResolver(),
            "enabled_notification_listeners"
        );
        if (TextUtils.isEmpty(flat)) return false;
        ComponentName expected = new ComponentName(ctx, ShelfNotificationListener.class);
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

    private boolean hasPolicyAccess() {
        Context ctx = getContext();
        if (ctx == null) return false;
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return false;
        NotificationManager nm =
            (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        return nm != null && nm.isNotificationPolicyAccessGranted();
    }

    private JSObject permResult() {
        JSObject ret = new JSObject();
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.JELLY_BEAN_MR2) {
            ret.put("notifyPolicy", "unavailable");
            ret.put("policyAccess", "unavailable");
            return ret;
        }
        ret.put("notifyPolicy", hasListenerAccess() ? "granted" : "prompt");
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            ret.put("policyAccess", hasPolicyAccess() ? "granted" : "prompt");
        } else {
            ret.put("policyAccess", "unavailable");
        }
        return ret;
    }

    @PluginMethod
    public void checkPermissions(PluginCall call) {
        call.resolve(permResult());
    }

    /** Opens Settings → Notification access so the user can enable Shelf. */
    @PluginMethod
    public void requestPermissions(PluginCall call) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.JELLY_BEAN_MR2) {
            call.resolve(permResult());
            return;
        }
        if (hasListenerAccess()) {
            call.resolve(permResult());
            return;
        }
        try {
            Intent intent = new Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            JSObject ret = permResult();
            ret.put("openedSettings", true);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Could not open Notification access settings: " + e.getMessage(), e);
        }
    }

    @PluginMethod
    public void openNotifyPolicySettings(PluginCall call) {
        try {
            Intent intent = new Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            JSObject ret = new JSObject();
            ret.put("ok", true);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Could not open Notification access settings: " + e.getMessage(), e);
        }
    }

    /** Opens DND / notification policy access (optional companion door). */
    @PluginMethod
    public void openPolicyAccessSettings(PluginCall call) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) {
            call.reject("Notification policy access needs Android 6+.");
            return;
        }
        try {
            Intent intent = new Intent(Settings.ACTION_NOTIFICATION_POLICY_ACCESS_SETTINGS);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            JSObject ret = new JSObject();
            ret.put("ok", true);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Could not open notification policy settings: " + e.getMessage(), e);
        }
    }

    /**
     * Options: enabled (bool), packages (string[] — empty = all other apps).
     * Returns { enabled, packageCount, listening }.
     */
    @PluginMethod
    public void setMute(PluginCall call) {
        if (!hasListenerAccess()) {
            call.reject(
                "Notification access is off. Tap Set up, or call Phone.allow('notifyPolicy') and enable Shelf."
            );
            return;
        }

        boolean enabled = call.getBoolean("enabled", true);
        Set<String> pkgs = new HashSet<>();
        JSArray arr = call.getArray("packages");
        if (arr != null) {
            try {
                List<Object> list = arr.toList();
                if (list != null) {
                    for (Object o : list) {
                        if (o == null) continue;
                        String p = String.valueOf(o).trim();
                        if (!p.isEmpty()) pkgs.add(p);
                    }
                }
            } catch (Exception e) {
                call.reject("packages must be a string array", e);
                return;
            }
        }

        NotifyPolicyState.setMute(getContext(), enabled, pkgs);

        // Optional DND assist when policy access is granted and muting all.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && hasPolicyAccess()) {
            try {
                NotificationManager nm = (NotificationManager)
                    getContext().getSystemService(Context.NOTIFICATION_SERVICE);
                if (nm != null) {
                    if (enabled && pkgs.isEmpty()) {
                        nm.setInterruptionFilter(NotificationManager.INTERRUPTION_FILTER_NONE);
                    } else if (!enabled) {
                        nm.setInterruptionFilter(NotificationManager.INTERRUPTION_FILTER_ALL);
                    }
                }
            } catch (Exception ignored) {
                // Listener cancel path still works without DND.
            }
        }

        call.resolve(muteSnapshot());
    }

    @PluginMethod
    public void getMute(PluginCall call) {
        call.resolve(muteSnapshot());
    }

    private JSObject muteSnapshot() {
        Context ctx = getContext();
        JSObject ret = new JSObject();
        ret.put("enabled", NotifyPolicyState.isMuteEnabled(ctx));
        ret.put("packageCount", NotifyPolicyState.packageCount(ctx));
        ret.put("listening", hasListenerAccess());
        ret.put("policyAccess", hasPolicyAccess());
        ret.put("cancelled", NotifyPolicyState.getCancelledCount(ctx));
        return ret;
    }
}
