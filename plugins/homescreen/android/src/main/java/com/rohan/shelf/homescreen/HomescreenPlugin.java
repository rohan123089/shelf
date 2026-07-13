package com.rohan.shelf.homescreen;

import android.app.Activity;
import android.content.Intent;
import android.content.pm.ShortcutInfo;
import android.content.pm.ShortcutManager;
import android.graphics.drawable.Icon;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Asks Android to pin a launcher shortcut that re-opens Shelf at a given path
 * (e.g. apps/run.html?id=…). The system shows its own confirm dialog.
 */
@CapacitorPlugin(name = "Homescreen")
public class HomescreenPlugin extends Plugin {

    private static final String EXTRA_PATH = "shelf_home_path";
    private static final String EXTRA_ID = "shelf_home_id";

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

    private boolean pinSupported() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return false;
        ShortcutManager sm = getContext().getSystemService(ShortcutManager.class);
        return sm != null && sm.isRequestPinShortcutSupported();
    }

    private void stashFromIntent(Intent intent) {
        if (intent == null) return;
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
