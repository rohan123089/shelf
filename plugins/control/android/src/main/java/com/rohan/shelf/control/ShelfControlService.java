package com.rohan.shelf.control;

import android.accessibilityservice.AccessibilityService;
import android.view.accessibility.AccessibilityEvent;
import android.content.Context;
import android.content.SharedPreferences;
import android.view.accessibility.AccessibilityNodeInfo;

import java.util.Collections;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;

/**
 * Holds the live accessibility connection for Phone.control. Does nothing on
 * its own: every action is requested by ControlPlugin. The package guard here
 * is what stops a tool from approving its own permission dialogs.
 */
public class ShelfControlService extends AccessibilityService {

    /** Set while the user has the service enabled and it is connected. */
    static volatile ShelfControlService instance = null;

    /** Never read or act inside these (prefix match). Best effort across OEMs. */
    private static final String[] BLOCKED_PREFIXES = {
        "com.android.settings",
        "com.google.android.settings",
        "com.samsung.android.settings",
        "com.samsung.android.app.settings",
        "com.android.permissioncontroller",
        "com.google.android.permissioncontroller",
        "com.android.packageinstaller",
        "com.google.android.packageinstaller",
        "com.samsung.android.packageinstaller",
        "com.android.managedprovisioning",
    };

    /**
     * Windows we refuse by class name, wherever they come from: runtime
     * permission prompts, installers, device-admin and credential prompts,
     * and the screens that turn accessibility or notification access on or off.
     * Substring match, case-sensitive, best effort across makers.
     */
    private static final String[] BLOCKED_CLASS_PARTS = {
        "GrantPermissions", "PermissionActivity", "ReviewPermissions",
        "InstallStart", "InstallInstalling", "ConfirmInstall", "UninstallerActivity", "PackageInstaller",
        "DeviceAdmin", "ConfirmLockPassword", "ConfirmLockPattern", "ConfirmDeviceCredential",
        "AccessibilityMenu", "AccessibilitySettings", "NotificationAccess", "UsageAccess", "OverlaySettings",
    };

    /** Text that means "this screen is about turning Shelf's own control off or on". */
    private static final String SELF_MARKER = "shelf phone control";

    private static final String PREFS = "shelf_control";
    private static final String PREF_BLOCKLIST = "blocklist";
    private static volatile Set<String> userBlocked = Collections.emptySet();

    private volatile String curPkg = null;
    private volatile String curClass = null;

    @Override
    protected void onServiceConnected() {
        super.onServiceConnected();
        instance = this;
        userBlocked = loadBlocklist(this);
    }

    static Set<String> loadBlocklist(Context ctx) {
        SharedPreferences sp = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        Set<String> saved = sp.getStringSet(PREF_BLOCKLIST, null);
        return saved == null ? Collections.<String>emptySet() : new HashSet<>(saved);
    }

    /** Shell-only: saved by ControlPlugin.setBlocklist, never reachable from a tool. */
    static void saveBlocklist(Context ctx, Set<String> pkgs) {
        ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
            .putStringSet(PREF_BLOCKLIST, new HashSet<>(pkgs)).apply();
        userBlocked = new HashSet<>(pkgs);
    }

    static Set<String> currentBlocklist() { return userBlocked; }

    @Override
    public boolean onUnbind(android.content.Intent intent) {
        if (instance == this) instance = null;
        return super.onUnbind(intent);
    }

    @Override
    public void onDestroy() {
        if (instance == this) instance = null;
        super.onDestroy();
    }

    @Override
    public void onAccessibilityEvent(AccessibilityEvent event) {
        // Only remember which window is in front. Nothing is read or acted on here.
        if (event == null || event.getEventType() != AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED) return;
        CharSequence pkg = event.getPackageName();
        CharSequence cls = event.getClassName();
        if (pkg == null) return;
        curPkg = pkg.toString();
        curClass = cls == null ? null : cls.toString();
    }

    @Override
    public void onInterrupt() {
        // No-op.
    }

    boolean isBlockedPackage(CharSequence pkgCs) {
        if (pkgCs == null) return false;
        String pkg = pkgCs.toString();
        if (pkg.equals(getPackageName())) return true;
        if (userBlocked.contains(pkg)) return true;
        for (String p : BLOCKED_PREFIXES) {
            if (pkg.startsWith(p)) return true;
        }
        return false;
    }

    private boolean blockedClass(String pkg) {
        String cls = curClass;
        if (cls == null || pkg == null || !pkg.equals(curPkg)) return false;
        for (String part : BLOCKED_CLASS_PARTS) {
            if (cls.contains(part)) return true;
        }
        return false;
    }

    /** True when the visible text names Shelf's own control (a dialog about turning it off). */
    private boolean mentionsSelf(AccessibilityNodeInfo node, int[] budget, int depth) {
        if (node == null || budget[0] <= 0 || depth > 12) return false;
        budget[0]--;
        CharSequence t = node.getText();
        CharSequence d = node.getContentDescription();
        if (t != null && t.toString().toLowerCase(Locale.ROOT).contains(SELF_MARKER)) return true;
        if (d != null && d.toString().toLowerCase(Locale.ROOT).contains(SELF_MARKER)) return true;
        for (int i = 0; i < node.getChildCount(); i++) {
            AccessibilityNodeInfo c = node.getChild(i);
            if (c == null) continue;
            boolean hit = mentionsSelf(c, budget, depth + 1);
            c.recycle();
            if (hit) return true;
        }
        return false;
    }

    private boolean rootBlocked(AccessibilityNodeInfo root) {
        CharSequence pkgCs = root.getPackageName();
        if (isBlockedPackage(pkgCs)) return true;
        if (blockedClass(pkgCs == null ? null : pkgCs.toString())) return true;
        return mentionsSelf(root, new int[] { 400 }, 0);
    }

    /**
     * The foreground window root, or null when there is none or the app in
     * front is off limits. Callers must treat null as "refuse".
     */
    AccessibilityNodeInfo allowedRoot() {
        AccessibilityNodeInfo root = getRootInActiveWindow();
        if (root == null) return null;
        if (rootBlocked(root)) {
            root.recycle();
            return null;
        }
        return root;
    }

    /** True when the app in front is one we refuse to touch. No readable window counts as blocked. */
    boolean foregroundBlocked() {
        AccessibilityNodeInfo root = getRootInActiveWindow();
        if (root == null) return true;
        boolean blocked = rootBlocked(root);
        root.recycle();
        return blocked;
    }
}
