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
    }

    /** First rule that covers pkg at this moment, or null. */
    public static Rule match(List<Rule> rules, String pkg, int dow, int minuteOfDay, long nowMs) {
        if (rules == null || pkg == null) return null;
        for (Rule r : rules) {
            if (r == null || !r.packages.contains(pkg)) continue;
            if (r.until > 0 && nowMs >= r.until) continue;
            if (activeAt(r, dow, minuteOfDay)) return r;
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
