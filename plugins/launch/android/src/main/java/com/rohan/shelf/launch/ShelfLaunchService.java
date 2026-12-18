package com.rohan.shelf.launch;

import android.accessibilityservice.AccessibilityService;
import android.content.Context;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.PixelFormat;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.os.SystemClock;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.view.accessibility.AccessibilityEvent;

import java.util.Calendar;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * Applies the policy a tool armed. Shelf decides nothing: it checks the rules
 * the tool stored (package, days, time window, expiry), counts usage for meter
 * rules, and carries out what the tool named — Home, open another app / Shelf
 * tool, or a gray veil that deepens with use.
 * Does not read window content — package name only.
 */
public class ShelfLaunchService extends AccessibilityService {

    private static final String SETTINGS = "com.android.settings";
    private static final long MAX_TICK_MS = 30000;
    private static final long MIN_TICK_MS = 1000;
    /** Veil 1.0 maps to this alpha (0–255). Keeps the screen readable. */
    private static final int VEIL_MAX_ALPHA = 210;

    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable tick = this::onTick;

    // --- meter state (service lifetime) ---
    private String fgPkg = "";
    private long lastAccountedAt = 0;
    private final Map<String, Long> sessionMs = new HashMap<>();
    private final Map<String, Long> leftAt = new HashMap<>();
    private final Map<String, Integer> firedStep = new HashMap<>();
    private final Map<String, Long> dailyLive = new HashMap<>();

    private View veilView = null;
    private float veilLevel = 0f;

    @Override
    public void onAccessibilityEvent(AccessibilityEvent event) {
        if (event == null) return;
        if (event.getEventType() != AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED) return;

        CharSequence pkgCs = event.getPackageName();
        if (pkgCs == null) return;
        String pkg = pkgCs.toString();
        if (pkg.isEmpty()) return;

        // Shade / quick settings float over the app — not a switch of app.
        if (pkg.equals("com.android.systemui")) return;

        String self = getPackageName();
        if (pkg.equals(self)) {
            meterForeground(pkg);
            return;
        }

        // A tool asked for Settings to be closed off while its lock is on.
        if (pkg.equals(SETTINGS) && LaunchState.lockBlocksSettings(this)) {
            performGlobalAction(GLOBAL_ACTION_HOME);
            return;
        }

        // Never bounce settings / installers by accident.
        if (pkg.equals(SETTINGS)
            || pkg.startsWith("com.google.android.permissioncontroller")
            || pkg.equals("com.google.android.packageinstaller")
            || pkg.equals("com.android.packageinstaller")) {
            meterForeground(pkg);
            return;
        }

        List<LaunchRules.Rule> rules = LaunchState.rules(this);
        if (!rules.isEmpty()) {
            Calendar now = Calendar.getInstance();
            int dow = now.get(Calendar.DAY_OF_WEEK) - 1; // 0 = Sunday
            int minute = now.get(Calendar.HOUR_OF_DAY) * 60 + now.get(Calendar.MINUTE);
            LaunchRules.Rule hit = LaunchRules.match(rules, pkg, dow, minute, System.currentTimeMillis());
            if (hit != null) {
                apply(hit.action, hit.openPackage, hit.openPath, hit.openId, pkg);
                return;
            }
        }

        // Plain "arm" list: always on, always Home.
        if (LaunchState.isArmed(this)) {
            Set<String> blocked = LaunchState.packages(this);
            if (!blocked.isEmpty() && blocked.contains(pkg)) {
                performGlobalAction(GLOBAL_ACTION_HOME);
                return;
            }
        }

        meterForeground(pkg);
    }

    /* ---------------- meter ---------------- */

    private boolean interactive() {
        PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
        return pm == null || pm.isInteractive();
    }

    /** Add the time since the last tick to whichever meter rules were in front. */
    private void account(long nowElapsed) {
        if (lastAccountedAt > 0 && !fgPkg.isEmpty() && interactive()) {
            long delta = Math.max(0, nowElapsed - lastAccountedAt);
            for (LaunchRules.Rule r : LaunchState.rules(this)) {
                if (r.meter == null || !r.packages.contains(fgPkg)) continue;
                if (r.meter.perDay) {
                    long cur = dailyLive.containsKey(r.id) ? dailyLive.get(r.id) : LaunchState.dailyMs(this, r.id);
                    cur += delta;
                    dailyLive.put(r.id, cur);
                    LaunchState.setDailyMs(this, r.id, cur);
                } else {
                    Long s = sessionMs.get(r.id);
                    sessionMs.put(r.id, (s == null ? 0 : s) + delta);
                }
            }
        }
        lastAccountedAt = nowElapsed;
    }

    private void meterForeground(String pkg) {
        long now = SystemClock.elapsedRealtime();
        account(now);
        boolean entered = !pkg.equals(fgPkg);
        String previous = fgPkg;
        fgPkg = pkg;
        List<LaunchRules.Rule> rules = LaunchState.rules(this);
        for (LaunchRules.Rule r : rules) {
            if (r.meter == null) continue;
            if (!previous.isEmpty() && r.packages.contains(previous) && !r.packages.contains(pkg)) {
                leftAt.put(r.id, now);
            }
            if (entered && r.packages.contains(pkg)) {
                Long left = leftAt.get(r.id);
                if (left != null && now - left > r.meter.resetAfterMs) sessionMs.put(r.id, 0L);
                // A fresh entry past an action step is gated again right away.
                firedStep.put(r.id, -1);
            }
        }
        evaluate(rules);
    }

    private void onTick() {
        account(SystemClock.elapsedRealtime());
        evaluate(LaunchState.rules(this));
    }

    private long usageFor(LaunchRules.Rule r) {
        if (r.meter.perDay) {
            Long d = dailyLive.get(r.id);
            return d != null ? d : LaunchState.dailyMs(this, r.id);
        }
        Long s = sessionMs.get(r.id);
        return s == null ? 0 : s;
    }

    private void evaluate(List<LaunchRules.Rule> rules) {
        handler.removeCallbacks(tick);
        if (fgPkg.isEmpty()) { setVeil(0f); return; }
        Calendar c = Calendar.getInstance();
        int dow = c.get(Calendar.DAY_OF_WEEK) - 1;
        int minute = c.get(Calendar.HOUR_OF_DAY) * 60 + c.get(Calendar.MINUTE);
        List<LaunchRules.Rule> live = LaunchRules.liveMeters(rules, fgPkg, dow, minute, System.currentTimeMillis());
        if (live.isEmpty()) { setVeil(0f); return; }

        float veil = 0f;
        long nextIn = MAX_TICK_MS;
        LaunchRules.Step toFire = null;
        for (LaunchRules.Rule r : live) {
            long used = usageFor(r);
            veil = Math.max(veil, LaunchRules.veilAt(r.meter, used));
            long until = LaunchRules.untilNextStep(r.meter, used);
            if (until > 0) nextIn = Math.min(nextIn, until);
            int idx = LaunchRules.stepIndex(r.meter, used);
            Integer fired = firedStep.get(r.id);
            if (idx >= 0 && (fired == null || idx > fired)) {
                firedStep.put(r.id, idx);
                LaunchRules.Step st = r.meter.steps.get(idx);
                if (!st.action.isEmpty() && toFire == null) toFire = st;
            }
        }
        setVeil(veil);
        if (toFire != null) {
            apply(toFire.action, toFire.openPackage, toFire.openPath, toFire.openId, fgPkg);
            return; // leaving the app re-evaluates via the next event
        }
        handler.postDelayed(tick, Math.max(MIN_TICK_MS, nextIn));
    }

    /* ---------------- veil (accessibility overlay: no extra permission) ---------------- */

    private void setVeil(float level) {
        if (Math.abs(level - veilLevel) < 0.005f && (level <= 0f) == (veilView == null)) return;
        try {
            WindowManager wm = (WindowManager) getSystemService(Context.WINDOW_SERVICE);
            if (wm == null) return;
            if (veilView != null) {
                try { wm.removeView(veilView); } catch (Exception ignored) {}
                veilView = null;
            }
            veilLevel = level;
            if (level <= 0f) return;
            View v = new View(this);
            v.setBackgroundColor(Color.argb(Math.round(Math.min(1f, level) * VEIL_MAX_ALPHA), 128, 128, 128));
            WindowManager.LayoutParams p = new WindowManager.LayoutParams(
                WindowManager.LayoutParams.MATCH_PARENT,
                WindowManager.LayoutParams.MATCH_PARENT,
                WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
                WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN
                    | WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE
                    | WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE
                    | WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL,
                PixelFormat.TRANSLUCENT
            );
            p.gravity = Gravity.TOP | Gravity.START;
            wm.addView(v, p);
            veilView = v;
        } catch (Exception ignored) {
            // A veil that fails to draw must never take the service down.
        }
    }

    /* ---------------- actions ---------------- */

    private void apply(String action, String openPackage, String openPath, String openId, String blockedPkg) {
        performGlobalAction(GLOBAL_ACTION_HOME);
        if (!"open".equals(action)) return;
        // Never redirect into the app that was just blocked (would loop).
        if (!openPackage.isEmpty() && openPackage.equals(blockedPkg)) return;
        try {
            Intent intent = null;
            if (!openPath.isEmpty()) {
                // Same contract as Phone.pinHome: MainActivity reads these extras.
                intent = new Intent(Intent.ACTION_VIEW);
                intent.setClassName(getPackageName(), getPackageName() + ".MainActivity");
                intent.putExtra("shelf_home_path", openPath);
                if (!openId.isEmpty()) intent.putExtra("shelf_home_id", openId);
                intent.addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
            } else if (!openPackage.isEmpty()) {
                intent = getPackageManager().getLaunchIntentForPackage(openPackage);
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
        handler.removeCallbacks(tick);
        setVeil(0f);
    }

    @Override
    public boolean onUnbind(Intent intent) {
        handler.removeCallbacks(tick);
        setVeil(0f);
        return super.onUnbind(intent);
    }
}
