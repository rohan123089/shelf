package com.rohan.shelf.control;

import android.accessibilityservice.AccessibilityService;
import android.view.accessibility.AccessibilityEvent;
import android.view.accessibility.AccessibilityNodeInfo;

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

    @Override
    protected void onServiceConnected() {
        super.onServiceConnected();
        instance = this;
    }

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
        // Intentionally empty.
    }

    @Override
    public void onInterrupt() {
        // No-op.
    }

    boolean isBlockedPackage(CharSequence pkgCs) {
        if (pkgCs == null) return false;
        String pkg = pkgCs.toString();
        if (pkg.equals(getPackageName())) return true;
        for (String p : BLOCKED_PREFIXES) {
            if (pkg.startsWith(p)) return true;
        }
        return false;
    }

    /**
     * The foreground window root, or null when there is none or the app in
     * front is off limits. Callers must treat null as "refuse".
     */
    AccessibilityNodeInfo allowedRoot() {
        AccessibilityNodeInfo root = getRootInActiveWindow();
        if (root == null) return null;
        if (isBlockedPackage(root.getPackageName())) {
            root.recycle();
            return null;
        }
        return root;
    }

    /** True when the app in front is one we refuse to touch. */
    boolean foregroundBlocked() {
        AccessibilityNodeInfo root = getRootInActiveWindow();
        if (root == null) return false;
        boolean blocked = isBlockedPackage(root.getPackageName());
        root.recycle();
        return blocked;
    }
}
