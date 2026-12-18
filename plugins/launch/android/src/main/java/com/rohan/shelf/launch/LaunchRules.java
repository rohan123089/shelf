package com.rohan.shelf.launch;

import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

/**
 * Pure rule matching — no Android types, so it can be tested with plain javac.
 * Shelf makes no decisions here: a tool supplies rules, this only answers
 * "does a rule apply to this package right now?".
 */
public final class LaunchRules {
    private LaunchRules() {}

    public static final class Rule {
        public String id = "";
        public Set<String> packages = new HashSet<>();
        /** 0 = Sunday … 6 = Saturday. Empty means every day. */
        public Set<Integer> days = new HashSet<>();
        /** Minutes since midnight, or -1 for "no time limit". */
        public int from = -1;
        public int to = -1;
        /** Epoch ms after which the rule is ignored; 0 means never expires. */
        public long until = 0;
        /** "home" or "open". */
        public String action = "home";
        public String openPackage = "";
        public String openPath = "";
        public String openId = "";
        /** Non-null: this rule meters usage instead of blocking on open. */
        public Meter meter = null;
        /** Tool opted in to timed exceptions via Phone.launchAllow. */
        public boolean allowGrants = false;
        /** Epoch ms until which the tool let the rule stand down (0 = none). */
        public long allowedUntil = 0;
    }

    public static final class Step {
        /** Usage (ms) at which this step takes effect. */
        public long at = 0;
        /** 0–1 gray veil, or -1 for "leave the veil as it is". */
        public float veil = -1f;
        /** "" (nothing), "home" or "open". Fires when the step is crossed. */
        public String action = "";
        public String openPackage = "";
        public String openPath = "";
        public String openId = "";
    }

    public static final class Meter {
        /** true = total for the day; false = one continuous session. */
        public boolean perDay = false;
        /** Session only: time away before the session counter restarts. */
        public long resetAfterMs = 60000;
        /** Sorted by `at` ascending. */
        public List<Step> steps = new ArrayList<>();
    }

    private static boolean live(Rule r, int dow, int minuteOfDay, long nowMs) {
        if (r.until > 0 && nowMs >= r.until) return false;
        if (r.allowedUntil > nowMs) return false;
        return activeAt(r, dow, minuteOfDay);
    }

    /** Meter rules covering pkg that are in effect right now. */
    public static List<Rule> liveMeters(List<Rule> rules, String pkg, int dow, int minuteOfDay, long nowMs) {
        List<Rule> out = new ArrayList<>();
        if (rules == null || pkg == null) return out;
        for (Rule r : rules) {
            if (r == null || r.meter == null || !r.packages.contains(pkg)) continue;
            if (live(r, dow, minuteOfDay, nowMs)) out.add(r);
        }
        return out;
    }

    /** Index of the last step reached at this usage, or -1. */
    public static int stepIndex(Meter m, long elapsedMs) {
        int idx = -1;
        for (int i = 0; i < m.steps.size(); i++) {
            if (m.steps.get(i).at <= elapsedMs) idx = i;
        }
        return idx;
    }

    /** Veil level in force at this usage (last step that sets one), 0 if none. */
    public static float veilAt(Meter m, long elapsedMs) {
        float v = 0f;
        for (Step st : m.steps) {
            if (st.at <= elapsedMs && st.veil >= 0f) v = st.veil;
        }
        return v;
    }

    /** Ms until the next step starts, or -1 when none are left. */
    public static long untilNextStep(Meter m, long elapsedMs) {
        long best = -1;
        for (Step st : m.steps) {
            if (st.at > elapsedMs) {
                long d = st.at - elapsedMs;
                if (best < 0 || d < best) best = d;
            }
        }
        return best;
    }

    /** First blocking (non-meter) rule that covers pkg at this moment, or null. */
    public static Rule match(List<Rule> rules, String pkg, int dow, int minuteOfDay, long nowMs) {
        if (rules == null || pkg == null) return null;
        for (Rule r : rules) {
            if (r == null || r.meter != null || !r.packages.contains(pkg)) continue;
            if (live(r, dow, minuteOfDay, nowMs)) return r;
        }
        return null;
    }

    public static boolean activeAt(Rule r, int dow, int minuteOfDay) {
        boolean timed = r.from >= 0 && r.to >= 0 && r.from != r.to;
        if (!timed) return r.days.isEmpty() || r.days.contains(dow);
        if (r.from < r.to) {
            if (minuteOfDay < r.from || minuteOfDay >= r.to) return false;
            return r.days.isEmpty() || r.days.contains(dow);
        }
        // Window wraps midnight (e.g. 22:00–06:00). The part after midnight
        // belongs to the day the window started on.
        if (minuteOfDay >= r.from) return r.days.isEmpty() || r.days.contains(dow);
        if (minuteOfDay < r.to) {
            int prev = (dow + 6) % 7;
            return r.days.isEmpty() || r.days.contains(prev);
        }
        return false;
    }

    public static List<Rule> none() {
        return new ArrayList<>(Collections.<Rule>emptyList());
    }
}
