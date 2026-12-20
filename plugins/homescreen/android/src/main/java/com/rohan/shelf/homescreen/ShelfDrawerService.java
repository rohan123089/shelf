package com.rohan.shelf.homescreen;

import android.accessibilityservice.AccessibilityService;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.view.accessibility.AccessibilityEvent;
import android.view.accessibility.AccessibilityNodeInfo;

import java.util.List;

/**
 * Swipe up on the Pixel home screen and Shelf's list opens instead of the Pixel drawer.
 *
 * Android has no setting for swapping only the drawer, so this watches the Pixel
 * launcher (the manifest limits it to that one package), notices its all-apps view
 * become visible, sends the launcher back to its home page, and opens Shelf's list.
 * It reads no text and touches no other app. The switch is off by default; with it
 * off this does nothing, and with the Accessibility entry off it cannot run at all.
 */
public class ShelfDrawerService extends AccessibilityService {

    private static final String PREFS = "shelf_drawer";
    private static final String KEY = "swipe";
    private static final String LAUNCHER = "com.google.android.apps.nexuslauncher";
    /** Ids the Pixel launcher gives its all-apps screen. Best known names; update here if a Pixel update renames them. */
    private static final String[] IDS = { "apps_view", "apps_list_view", "search_container_all_apps" };
    private static final String PATH = "apps/drawer.html?from=swipe";

    private final Handler main = new Handler(Looper.getMainLooper());
    private long quietUntil = 0;

    static boolean isEnabled(Context c) {
        return c.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean(KEY, false);
    }

    static void setEnabled(Context c, boolean on) {
        SharedPreferences.Editor e = c.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit();
        e.putBoolean(KEY, on);
        e.apply();
    }

    static boolean isServiceOn(Context c) {
        try {
            String list = Settings.Secure.getString(c.getContentResolver(),
                Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES);
            return list != null && list.contains(c.getPackageName() + "/" + ShelfDrawerService.class.getName());
        } catch (Exception e) {
            return false;
        }
    }

    @Override
    public void onAccessibilityEvent(AccessibilityEvent event) {
        if (event == null || !isEnabled(this)) return;
        CharSequence pkg = event.getPackageName();
        if (pkg == null || !LAUNCHER.equals(pkg.toString())) return;
        long now = System.currentTimeMillis();
        if (now < quietUntil) return;

        AccessibilityNodeInfo root = getRootInActiveWindow();
        if (root == null) return;
        boolean open = false;
        try {
            for (String id : IDS) {
                List<AccessibilityNodeInfo> hits = root.findAccessibilityNodeInfosByViewId(LAUNCHER + ":id/" + id);
                if (hits == null) continue;
                for (AccessibilityNodeInfo n : hits) {
                    if (n != null && n.isVisibleToUser()) open = true;
                    if (n != null) n.recycle();
                }
                if (open) break;
            }
        } finally {
            root.recycle();
        }
        if (!open) return;

        quietUntil = now + 2500;            // never loop
        performGlobalAction(GLOBAL_ACTION_HOME);   // closes the Pixel drawer, so Back from Shelf lands on home
        main.postDelayed(new Runnable() {
            @Override public void run() {
                try {
                    startActivity(WidgetStore.openIntent(ShelfDrawerService.this, PATH, "drawer-swipe"));
                } catch (Exception ignored) {}
            }
        }, 120);
    }

    @Override
    public void onInterrupt() {}
}
