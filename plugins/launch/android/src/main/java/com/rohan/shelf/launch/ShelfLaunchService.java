package com.rohan.shelf.launch;

import android.accessibilityservice.AccessibilityService;
import android.view.accessibility.AccessibilityEvent;

import java.util.Set;

/**
 * When a policy is armed, send the user Home if a listed package comes to the
 * foreground. Does not read window content — package name only.
 */
public class ShelfLaunchService extends AccessibilityService {

    @Override
    public void onAccessibilityEvent(AccessibilityEvent event) {
        if (event == null) return;
        if (event.getEventType() != AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED) return;
        if (!LaunchState.isArmed(this)) return;

        CharSequence pkgCs = event.getPackageName();
        if (pkgCs == null) return;
        String pkg = pkgCs.toString();
        if (pkg.isEmpty()) return;

        // Never bounce Shelf itself or the system UI / settings while arming.
        String self = getPackageName();
        if (pkg.equals(self)) return;
        if (pkg.equals("com.android.settings")
            || pkg.equals("com.android.systemui")
            || pkg.startsWith("com.google.android.permissioncontroller")
            || pkg.equals("com.google.android.packageinstaller")
            || pkg.equals("com.android.packageinstaller")) {
            return;
        }

        Set<String> blocked = LaunchState.packages(this);
        if (blocked.isEmpty() || !blocked.contains(pkg)) return;

        // Only "home" is implemented — leave room for overlay later.
        performGlobalAction(GLOBAL_ACTION_HOME);
    }

    @Override
    public void onInterrupt() {
        // No-op.
    }
}
