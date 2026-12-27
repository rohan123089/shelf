package com.rohan.shelf.display;

import android.Manifest;
import android.app.Activity;
import android.app.NotificationManager;
import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.hardware.camera2.CameraCharacteristics;
import android.hardware.camera2.CameraManager;
import android.media.AudioManager;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import android.view.Window;

import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsControllerCompat;

import org.json.JSONObject;

import com.getcapacitor.JSArray;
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

    /**
     * Paint the system status + navigation bars to match what Shelf is showing.
     * color / navColor: "#RRGGBB" (navColor defaults to color); darkIcons / darkNavIcons: true
     * when that bar is light, so its icons go dark.
     * Android 15+ draws edge to edge (bars are transparent over the page), so there the
     * page's own background is the colour and only the icon shade matters; older Android
     * takes the colours below. Cosmetic only: never fails the call.
     */
    @PluginMethod
    public void setBars(final PluginCall call) {
        final String hex = call.getString("color");
        final String navHex = call.getString("navColor", hex);
        final boolean dark = Boolean.TRUE.equals(call.getBoolean("darkIcons", false));
        final boolean navDark = Boolean.TRUE.equals(call.getBoolean("darkNavIcons", dark));
        final Activity act = getActivity();
        if (act == null || hex == null) { call.resolve(); return; }
        act.runOnUiThread(new Runnable() {
            @Override public void run() {
                try {
                    int col = Color.parseColor(hex);
                    int navCol = Color.parseColor(navHex);
                    Window w = act.getWindow();
                    if (Build.VERSION.SDK_INT < 35) {
                        w.setStatusBarColor(col);
                        w.setNavigationBarColor(navCol);
                    }
                    w.getDecorView().setBackgroundColor(col);
                    WindowInsetsControllerCompat ic = WindowCompat.getInsetsController(w, w.getDecorView());
                    if (ic != null) {
                        ic.setAppearanceLightStatusBars(dark);
                        ic.setAppearanceLightNavigationBars(navDark);
                    }
                } catch (Exception ignored) { }
                call.resolve();
            }
        });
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
            case "dndAccess":
                return new Intent(Settings.ACTION_NOTIFICATION_POLICY_ACCESS_SETTINGS);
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

    /* ------------------------------------------------------------------
       Settings: an allowlist (see Phone.settings in phone.js). Never a
       generic Settings.put. System-table keys need "Modify system settings";
       ringer silent / DND need Do Not Disturb access, which we open.
       ------------------------------------------------------------------ */

    private static final int[] STREAMS = {
        AudioManager.STREAM_MUSIC, AudioManager.STREAM_RING, AudioManager.STREAM_ALARM,
        AudioManager.STREAM_NOTIFICATION, AudioManager.STREAM_VOICE_CALL,
    };
    private static final String[] STREAM_NAMES = { "media", "ring", "alarm", "notification", "call" };

    private int pct(int cur, int max) {
        return max <= 0 ? 0 : Math.round(cur * 100f / max);
    }

    @PluginMethod
    public void getSettings(PluginCall call) {
        try {
            Context ctx = getContext();
            ContentResolver cr = ctx.getContentResolver();
            JSObject ret = new JSObject();
            ret.put("brightness", pct(Settings.System.getInt(cr, Settings.System.SCREEN_BRIGHTNESS, 128), 255));
            ret.put("brightnessMode",
                Settings.System.getInt(cr, Settings.System.SCREEN_BRIGHTNESS_MODE, 0)
                    == Settings.System.SCREEN_BRIGHTNESS_MODE_AUTOMATIC ? "auto" : "manual");
            ret.put("screenOffTimeoutMs", Settings.System.getInt(cr, Settings.System.SCREEN_OFF_TIMEOUT, 60000));
            ret.put("rotationLock", Settings.System.getInt(cr, Settings.System.ACCELEROMETER_ROTATION, 1) == 0);
            ret.put("fontScale", Settings.System.getFloat(cr, Settings.System.FONT_SCALE, 1f));

            AudioManager am = (AudioManager) ctx.getSystemService(Context.AUDIO_SERVICE);
            if (am != null) {
                int rm = am.getRingerMode();
                ret.put("ringerMode", rm == AudioManager.RINGER_MODE_SILENT ? "silent"
                    : rm == AudioManager.RINGER_MODE_VIBRATE ? "vibrate" : "normal");
                JSObject vol = new JSObject();
                for (int i = 0; i < STREAMS.length; i++) {
                    vol.put(STREAM_NAMES[i], pct(am.getStreamVolume(STREAMS[i]), am.getStreamMaxVolume(STREAMS[i])));
                }
                ret.put("volume", vol);
            }
            NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                int f = nm.getCurrentInterruptionFilter();
                ret.put("dnd", f == NotificationManager.INTERRUPTION_FILTER_PRIORITY ? "priority"
                    : f == NotificationManager.INTERRUPTION_FILTER_ALARMS ? "alarms"
                    : f == NotificationManager.INTERRUPTION_FILTER_NONE ? "none" : "off");
            }
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Could not read settings: " + e.getMessage(), e);
        }
    }

    private void needDndAccess(PluginCall call) {
        try {
            Intent i = new Intent(Settings.ACTION_NOTIFICATION_POLICY_ACCESS_SETTINGS);
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i);
        } catch (Exception ignored) {
        }
        call.reject("Do Not Disturb access is off. Enable Shelf in the Settings screen that just opened, then try again.");
    }

    @PluginMethod
    public void setSettings(PluginCall call) {
        final Context ctx = getContext();
        final ContentResolver cr = ctx.getContentResolver();
        final JSArray applied = new JSArray();
        final JSArray skipped = new JSArray();
        try {
            boolean wantsSystem = call.hasOption("brightness") || call.hasOption("brightnessMode")
                || call.hasOption("screenOffTimeoutMs") || call.hasOption("rotationLock")
                || call.hasOption("fontScale");
            if (wantsSystem && !hasWriteSettings()) {
                call.reject("Modify system settings is off. Call Phone.allow('writeSettings') and enable Shelf.");
                return;
            }

            if (call.hasOption("brightnessMode")) {
                boolean auto = "auto".equals(call.getString("brightnessMode"));
                Settings.System.putInt(cr, Settings.System.SCREEN_BRIGHTNESS_MODE,
                    auto ? Settings.System.SCREEN_BRIGHTNESS_MODE_AUTOMATIC
                         : Settings.System.SCREEN_BRIGHTNESS_MODE_MANUAL);
                applied.put("brightnessMode");
            }
            if (call.hasOption("brightness")) {
                int pct = Math.max(0, Math.min(100, call.getInt("brightness", 50)));
                if (!call.hasOption("brightnessMode")) {
                    // A level is ignored while auto-brightness is on.
                    Settings.System.putInt(cr, Settings.System.SCREEN_BRIGHTNESS_MODE,
                        Settings.System.SCREEN_BRIGHTNESS_MODE_MANUAL);
                }
                // Floor of 1 so a tool cannot leave the screen unreadably black.
                Settings.System.putInt(cr, Settings.System.SCREEN_BRIGHTNESS,
                    Math.max(1, Math.round(pct * 255f / 100f)));
                applied.put("brightness");
            }
            if (call.hasOption("screenOffTimeoutMs")) {
                int ms = Math.max(5000, Math.min(1800000, call.getInt("screenOffTimeoutMs", 60000)));
                Settings.System.putInt(cr, Settings.System.SCREEN_OFF_TIMEOUT, ms);
                applied.put("screenOffTimeoutMs");
            }
            if (call.hasOption("rotationLock")) {
                boolean lock = call.getBoolean("rotationLock", false);
                Settings.System.putInt(cr, Settings.System.ACCELEROMETER_ROTATION, lock ? 0 : 1);
                applied.put("rotationLock");
            }
            if (call.hasOption("fontScale")) {
                double f = call.getDouble("fontScale", 1.0);
                f = Math.max(0.85, Math.min(1.5, f));
                Settings.System.putFloat(cr, Settings.System.FONT_SCALE, (float) f);
                applied.put("fontScale");
            }

            AudioManager am = (AudioManager) ctx.getSystemService(Context.AUDIO_SERVICE);
            JSObject vol = call.getObject("volume");
            if (vol != null && am != null) {
                for (int i = 0; i < STREAMS.length; i++) {
                    if (!vol.has(STREAM_NAMES[i])) continue;
                    int v = Math.max(0, Math.min(100, vol.getInteger(STREAM_NAMES[i])));
                    int max = am.getStreamMaxVolume(STREAMS[i]);
                    try {
                        am.setStreamVolume(STREAMS[i], Math.round(v * max / 100f), 0);
                        applied.put("volume." + STREAM_NAMES[i]);
                    } catch (SecurityException se) {
                        // Ring/notification volume can be locked by Do Not Disturb.
                        skipped.put("volume." + STREAM_NAMES[i]);
                    }
                }
            }

            if (call.hasOption("ringerMode") && am != null) {
                String m = call.getString("ringerMode", "normal");
                int mode = "silent".equals(m) ? AudioManager.RINGER_MODE_SILENT
                    : "vibrate".equals(m) ? AudioManager.RINGER_MODE_VIBRATE
                    : AudioManager.RINGER_MODE_NORMAL;
                try {
                    am.setRingerMode(mode);
                    applied.put("ringerMode");
                } catch (SecurityException se) {
                    needDndAccess(call);
                    return;
                }
            }

            if (call.hasOption("dnd")) {
                NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
                if (nm == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.M) {
                    skipped.put("dnd");
                } else if (!nm.isNotificationPolicyAccessGranted()) {
                    needDndAccess(call);
                    return;
                } else {
                    String d = call.getString("dnd", "off");
                    int f = "priority".equals(d) ? NotificationManager.INTERRUPTION_FILTER_PRIORITY
                        : "alarms".equals(d) ? NotificationManager.INTERRUPTION_FILTER_ALARMS
                        : "none".equals(d) ? NotificationManager.INTERRUPTION_FILTER_NONE
                        : NotificationManager.INTERRUPTION_FILTER_ALL;
                    nm.setInterruptionFilter(f);
                    applied.put("dnd");
                }
            }

            JSObject ret = new JSObject();
            ret.put("applied", applied);
            ret.put("skipped", skipped);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Could not change settings: " + e.getMessage(), e);
        }
    }

    /** Open the system's own toggle sheet: internet | wifi | volume | nfc | bluetooth | airplane. */
    @PluginMethod
    public void openPanel(PluginCall call) {
        String which = call.getString("panel", "");
        try {
            Intent i;
            boolean q = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q;
            if ("internet".equals(which)) {
                i = new Intent(q ? Settings.Panel.ACTION_INTERNET_CONNECTIVITY : Settings.ACTION_WIRELESS_SETTINGS);
            } else if ("wifi".equals(which)) {
                i = new Intent(q ? Settings.Panel.ACTION_WIFI : Settings.ACTION_WIFI_SETTINGS);
            } else if ("volume".equals(which)) {
                i = new Intent(q ? Settings.Panel.ACTION_VOLUME : Settings.ACTION_SOUND_SETTINGS);
            } else if ("nfc".equals(which)) {
                i = new Intent(q ? Settings.Panel.ACTION_NFC : Settings.ACTION_NFC_SETTINGS);
            } else if ("bluetooth".equals(which)) {
                i = new Intent(Settings.ACTION_BLUETOOTH_SETTINGS);
            } else if ("airplane".equals(which)) {
                i = new Intent(Settings.ACTION_AIRPLANE_MODE_SETTINGS);
            } else {
                call.reject("Unknown panel.");
                return;
            }
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i);
            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("panel", which);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Could not open that panel: " + e.getMessage(), e);
        }
    }

    @PluginMethod
    public void torch(PluginCall call) {
        boolean on = call.getBoolean("on", false);
        try {
            CameraManager cm = (CameraManager) getContext().getSystemService(Context.CAMERA_SERVICE);
            if (cm == null) { call.reject("No camera service."); return; }
            for (String id : cm.getCameraIdList()) {
                CameraCharacteristics cc = cm.getCameraCharacteristics(id);
                Boolean flash = cc.get(CameraCharacteristics.FLASH_INFO_AVAILABLE);
                Integer facing = cc.get(CameraCharacteristics.LENS_FACING);
                if (Boolean.TRUE.equals(flash) && facing != null
                    && facing == CameraCharacteristics.LENS_FACING_BACK) {
                    cm.setTorchMode(id, on);
                    JSObject ret = new JSObject();
                    ret.put("on", on);
                    call.resolve(ret);
                    return;
                }
            }
            call.reject("This phone has no flashlight.");
        } catch (Exception e) {
            call.reject("Could not switch the flashlight: " + e.getMessage(), e);
        }
    }
}
