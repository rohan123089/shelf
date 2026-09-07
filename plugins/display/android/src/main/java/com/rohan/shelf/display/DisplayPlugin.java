package com.rohan.shelf.display;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Settings / display doors.
 *
 * - settingsOpen(which): always available — opens a system settings screen.
 * - grayscale on/off: needs WRITE_SECURE_SETTINGS (adb: pm grant … WRITE_SECURE_SETTINGS).
 *   Without that grant, open color-correction settings instead of failing silently.
 *
 * Audit from JS logs on/off / which — never other Secure values.
 */
@CapacitorPlugin(name = "Display")
public class DisplayPlugin extends Plugin {

    private static final int DALTONIZER_MONOCHROME = 0;

    private boolean hasSecureWrite() {
        Context ctx = getContext();
        if (ctx == null) return false;
        return ctx.checkCallingOrSelfPermission(Manifest.permission.WRITE_SECURE_SETTINGS)
            == PackageManager.PERMISSION_GRANTED;
    }

    private boolean hasWriteSettings() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            return Settings.System.canWrite(getContext());
        }
        return true;
    }

    private JSObject permResult() {
        JSObject ret = new JSObject();
        ret.put("secureSettings", hasSecureWrite() ? "granted" : "prompt");
        ret.put("writeSettings", hasWriteSettings() ? "granted" : "prompt");
        return ret;
    }

    @PluginMethod
    public void checkPermissions(PluginCall call) {
        call.resolve(permResult());
    }

    /**
     * Cannot show a system dialog that grants WRITE_SECURE_SETTINGS.
     * Opens Accessibility (color correction) + returns status; JS docs explain adb grant.
     */
    @PluginMethod
    public void requestPermissions(PluginCall call) {
        if (hasSecureWrite()) {
            call.resolve(permResult());
            return;
        }
        try {
            Intent intent = new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            JSObject ret = permResult();
            ret.put("openedSettings", true);
            ret.put(
                "hint",
                "System grayscale needs: adb shell pm grant com.rohan.shelf android.permission.WRITE_SECURE_SETTINGS"
            );
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Could not open Accessibility settings: " + e.getMessage(), e);
        }
    }

    /**
     * Open a settings screen. which:
     * accessibility | display | daltonizer | writeSettings | app | wireless | sound | date
     */
    @PluginMethod
    public void openSettings(PluginCall call) {
        String which = call.getString("which", "accessibility");
        if (which == null) which = "accessibility";
        try {
            Intent intent = intentFor(which);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("which", which);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Could not open settings (" + which + "): " + e.getMessage(), e);
        }
    }

    private Intent intentFor(String which) {
        Context ctx = getContext();
        switch (which) {
            case "display":
                return new Intent(Settings.ACTION_DISPLAY_SETTINGS);
            case "daltonizer":
            case "colorCorrection":
            case "grayscale":
                // No stable public Intent on all OEMs — Accessibility is the reliable door.
                return new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS);
            case "writeSettings":
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                    Intent i = new Intent(Settings.ACTION_MANAGE_WRITE_SETTINGS);
                    i.setData(Uri.parse("package:" + ctx.getPackageName()));
                    return i;
                }
                return new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS)
                    .setData(Uri.parse("package:" + ctx.getPackageName()));
            case "app":
                return new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS)
                    .setData(Uri.parse("package:" + ctx.getPackageName()));
            case "wireless":
                return new Intent(Settings.ACTION_WIRELESS_SETTINGS);
            case "sound":
                return new Intent(Settings.ACTION_SOUND_SETTINGS);
            case "date":
                return new Intent(Settings.ACTION_DATE_SETTINGS);
            case "accessibility":
            default:
                return new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS);
        }
    }

    /** { on: boolean } — read current monochrome daltonizer state (best-effort). */
    @PluginMethod
    public void grayscaleGet(PluginCall call) {
        try {
            int enabled = Settings.Secure.getInt(
                getContext().getContentResolver(),
                "accessibility_display_daltonizer_enabled",
                0
            );
            int mode = Settings.Secure.getInt(
                getContext().getContentResolver(),
                "accessibility_display_daltonizer",
                -1
            );
            JSObject ret = new JSObject();
            ret.put("on", enabled == 1 && mode == DALTONIZER_MONOCHROME);
            ret.put("enabled", enabled);
            ret.put("mode", mode);
            ret.put("canWrite", hasSecureWrite());
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Could not read grayscale state: " + e.getMessage(), e);
        }
    }

    /**
     * Set system grayscale (color correction → monochrome).
     * Requires WRITE_SECURE_SETTINGS. Options: { on: boolean }.
     */
    @PluginMethod
    public void grayscaleSet(PluginCall call) {
        boolean on = call.getBoolean("on", true);
        if (!hasSecureWrite()) {
            call.reject(
                "WRITE_SECURE_SETTINGS not granted. Run: adb shell pm grant com.rohan.shelf android.permission.WRITE_SECURE_SETTINGS — or Phone.settingsOpen('daltonizer') and toggle Color correction manually."
            );
            return;
        }
        try {
            if (on) {
                Settings.Secure.putInt(
                    getContext().getContentResolver(),
                    "accessibility_display_daltonizer",
                    DALTONIZER_MONOCHROME
                );
                Settings.Secure.putInt(
                    getContext().getContentResolver(),
                    "accessibility_display_daltonizer_enabled",
                    1
                );
            } else {
                Settings.Secure.putInt(
                    getContext().getContentResolver(),
                    "accessibility_display_daltonizer_enabled",
                    0
                );
            }
            JSObject ret = new JSObject();
            ret.put("on", on);
            ret.put("ok", true);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Could not set grayscale: " + e.getMessage(), e);
        }
    }
}
