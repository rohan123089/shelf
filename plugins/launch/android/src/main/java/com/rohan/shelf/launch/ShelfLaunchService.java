package com.rohan.shelf.launch;

import android.accessibilityservice.AccessibilityService;
import android.content.Context;
import android.content.Intent;
import android.view.accessibility.AccessibilityEvent;

import java.util.Calendar;
import java.util.List;
import java.util.Set;

/**
 * Applies the policy a tool armed. Shelf decides nothing: it checks the rules
 * the tool stored (package, days, time window, expiry) and carries out the
 * action the tool named — Home, or open another app / Shelf tool.
 * Does not read window content — package name only.
 */
public class ShelfLaunchService extends AccessibilityService {

    private static final String SETTINGS = "com.android.settings";

    @Override
    public void onAccessibilityEvent(AccessibilityEvent event) {
        if (event == null) return;
        if (event.getEventType() != AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED) return;

        CharSequence pkgCs = event.getPackageName();
        if (pkgCs == null) return;
        String pkg = pkgCs.toString();
        if (pkg.isEmpty()) return;

        String self = getPackageName();
        if (pkg.equals(self)) return;

        // A tool asked for Settings to be closed off while its lock is on.
        if (pkg.equals(SETTINGS) && LaunchState.lockBlocksSettings(this)) {
            performGlobalAction(GLOBAL_ACTION_HOME);
            return;
        }

        // Never bounce the system UI / settings / installer by accident.
        if (pkg.equals(SETTINGS)
            || pkg.equals("com.android.systemui")
            || pkg.startsWith("com.google.android.permissioncontroller")
            || pkg.equals("com.google.android.packageinstaller")
            || pkg.equals("com.android.packageinstaller")) {
            return;
        }

        // Rules supplied by a tool (time windows, redirects).
        List<LaunchRules.Rule> rules = LaunchState.rules(this);
        if (!rules.isEmpty()) {
            Calendar now = Calendar.getInstance();
            int dow = now.get(Calendar.DAY_OF_WEEK) - 1; // 0 = Sunday
            int minute = now.get(Calendar.HOUR_OF_DAY) * 60 + now.get(Calendar.MINUTE);
            LaunchRules.Rule hit = LaunchRules.match(rules, pkg, dow, minute, System.currentTimeMillis());
            if (hit != null) {
                apply(hit, pkg);
                return;
            }
        }

        // Plain "arm" list: always on, always Home.
        if (LaunchState.isArmed(this)) {
            Set<String> blocked = LaunchState.packages(this);
            if (!blocked.isEmpty() && blocked.contains(pkg)) {
                performGlobalAction(GLOBAL_ACTION_HOME);
            }
        }
    }

    private void apply(LaunchRules.Rule rule, String blockedPkg) {
        performGlobalAction(GLOBAL_ACTION_HOME);
        if (!"open".equals(rule.action)) return;
        // Never redirect into the app that was just blocked (would loop).
        if (!rule.openPackage.isEmpty() && rule.openPackage.equals(blockedPkg)) return;
        try {
            Intent intent = null;
            if (!rule.openPath.isEmpty()) {
                // Same contract as Phone.pinHome: MainActivity reads these extras.
                intent = new Intent(Intent.ACTION_VIEW);
                intent.setClassName(getPackageName(), getPackageName() + ".MainActivity");
                intent.putExtra("shelf_home_path", rule.openPath);
                if (!rule.openId.isEmpty()) intent.putExtra("shelf_home_id", rule.openId);
                intent.addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
            } else if (!rule.openPackage.isEmpty()) {
                intent = getPackageManager().getLaunchIntentForPackage(rule.openPackage);
            }
            if (intent == null) return;
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(intent);
        } catch (Exception ignored) {
            // Home already happened; a bad redirect target must not crash the service.
        }
    }

    @Override
    public void onInterrupt() {
        // No-op.
    }
}
