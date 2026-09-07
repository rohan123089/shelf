package com.rohan.shelf.notifypolicy;

import java.util.Collections;
import java.util.HashSet;
import java.util.Set;

/**
 * Shared mute state between NotifyPolicyPlugin and ShelfNotificationListener.
 * Package lists stay in-process only — never written to Audit / Store.
 */
final class NotifyPolicyState {
    private static final NotifyPolicyState INSTANCE = new NotifyPolicyState();

    private volatile boolean muteEnabled = false;
    /** Empty = mute every package except Shelf itself. */
    private volatile Set<String> packages = Collections.emptySet();
    private volatile int cancelledCount = 0;

    static NotifyPolicyState get() {
        return INSTANCE;
    }

    synchronized void setMute(boolean enabled, Set<String> pkgs) {
        muteEnabled = enabled;
        if (!enabled || pkgs == null || pkgs.isEmpty()) {
            packages = Collections.emptySet();
        } else {
            packages = Collections.unmodifiableSet(new HashSet<>(pkgs));
        }
        if (!enabled) cancelledCount = 0;
    }

    boolean isMuteEnabled() {
        return muteEnabled;
    }

    /** Snapshot of package filter size (0 = all-other-apps mode). */
    int packageCount() {
        return packages.size();
    }

    boolean shouldCancel(String packageName, String selfPackage) {
        if (!muteEnabled) return false;
        if (packageName == null || packageName.isEmpty()) return false;
        if (selfPackage != null && packageName.equals(selfPackage)) return false;
        Set<String> pkgs = packages;
        if (pkgs.isEmpty()) return true;
        return pkgs.contains(packageName);
    }

    synchronized void noteCancelled() {
        cancelledCount++;
    }

    int getCancelledCount() {
        return cancelledCount;
    }
}
