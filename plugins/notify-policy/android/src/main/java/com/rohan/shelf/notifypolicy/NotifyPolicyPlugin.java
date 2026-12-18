package com.rohan.shelf.notifypolicy;

import android.app.NotificationManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;
import android.service.notification.Condition;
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

    /* ---------- grayscale via a Mode (Android 15+ device effects) ----------
       Shelf owns one automatic rule whose device effect is "display grayscale",
       with no interruption filter (so DND itself stays off). Activating the rule
       turns grayscale on; deactivating it turns it off. Whether the system honours
       the effect for a non-system app is device-dependent, so failures are returned
       as readable messages rather than swallowed. */

    private static final String GS_PREFS = "shelf_gray_mode";
    private static final String GS_RULE_ID = "ruleId";

    private JSObject grayStatus(NotificationManager nm, boolean active) {
        JSObject ret = new JSObject();
        ret.put("supported", Build.VERSION.SDK_INT >= 35);
        ret.put("policyAccess", hasPolicyAccess());
        ret.put("active", active);
        return ret;
    }

    @PluginMethod
    public void grayscaleModeSet(PluginCall call) {
        if (Build.VERSION.SDK_INT < 35) {
            call.reject("Grayscale modes need Android 15 or newer. This phone is on API " + Build.VERSION.SDK_INT + ".");
            return;
        }
        if (!hasPolicyAccess()) {
            call.reject("Do Not Disturb access is off. Phone.grayscaleMode opens that Settings screen — enable Shelf there, then retry.");
            return;
        }
        boolean on = Boolean.TRUE.equals(call.getBoolean("on", true));
        try {
            Context ctx = getContext();
            NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
            SharedPreferences prefs = ctx.getSharedPreferences(GS_PREFS, Context.MODE_PRIVATE);
            Uri cond = Uri.parse("shelf://gray-mode");
            String id = prefs.getString(GS_RULE_ID, null);
            if (id != null && nm.getAutomaticZenRule(id) == null) id = null;
            if (id == null) {
                android.app.AutomaticZenRule rule = new android.app.AutomaticZenRule.Builder("Shelf grayscale", cond)
                    .setConfigurationActivity(new ComponentName(ctx.getPackageName(), ctx.getPackageName() + ".MainActivity"))
                    .setInterruptionFilter(NotificationManager.INTERRUPTION_FILTER_ALL)
                    .setDeviceEffects(new android.service.notification.ZenDeviceEffects.Builder()
                        .setShouldDisplayGrayscale(true).build())
                    .setEnabled(true)
                    .build();
                id = nm.addAutomaticZenRule(rule);
                prefs.edit().putString(GS_RULE_ID, id).apply();
            }
            nm.setAutomaticZenRuleState(id, new Condition(cond, "Shelf grayscale",
                on ? Condition.STATE_TRUE : Condition.STATE_FALSE));
            JSObject ret = grayStatus(nm, on);
            ret.put("ok", true);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Could not switch the grayscale mode: " + e.getClass().getSimpleName() + ": " + e.getMessage(), e);
        }
    }

    @PluginMethod
    public void grayscaleModeGet(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("supported", Build.VERSION.SDK_INT >= 35);
        ret.put("policyAccess", hasPolicyAccess());
        call.resolve(ret);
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
