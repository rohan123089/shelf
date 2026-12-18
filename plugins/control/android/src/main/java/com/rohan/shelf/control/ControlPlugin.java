package com.rohan.shelf.control;

import android.accessibilityservice.AccessibilityService;
import android.accessibilityservice.GestureDescription;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.graphics.Path;
import android.graphics.Rect;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.text.TextUtils;
import android.view.accessibility.AccessibilityNodeInfo;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.Set;
import java.util.List;

/**
 * Phone control door. The user enables "Shelf phone control" under
 * Settings → Accessibility. Tools then read the foreground screen and act on
 * it. Audit (JS side) logs the kind of action and sizes only.
 *
 * Refused inside Shelf, system Settings, permission dialogs and the package
 * installer (see ShelfControlService). Password fields are never read or typed.
 */
@CapacitorPlugin(name = "Control")
public class ControlPlugin extends Plugin {

    private static final int MAX_DEPTH = 40;

    /* ---------------- permission ---------------- */

    private boolean hasAccessibilityAccess() {
        Context ctx = getContext();
        if (ctx == null) return false;
        String flat = Settings.Secure.getString(
            ctx.getContentResolver(), Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES
        );
        if (TextUtils.isEmpty(flat)) return false;
        ComponentName expected = new ComponentName(ctx, ShelfControlService.class);
        for (String part : flat.split(":")) {
            if (part == null || part.isEmpty()) continue;
            ComponentName cn = ComponentName.unflattenFromString(part);
            if (cn != null && cn.equals(expected)) return true;
        }
        return false;
    }

    private JSObject permResult() {
        JSObject ret = new JSObject();
        ret.put("control", hasAccessibilityAccess() ? "granted" : "prompt");
        return ret;
    }

    @PluginMethod
    public void checkPermissions(PluginCall call) {
        call.resolve(permResult());
    }

    /** Opens Settings → Accessibility so the user can enable Shelf phone control. */
    @PluginMethod
    public void requestPermissions(PluginCall call) {
        if (hasAccessibilityAccess()) {
            call.resolve(permResult());
            return;
        }
        try {
            Intent intent = new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            JSObject ret = permResult();
            ret.put("openedSettings", true);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Could not open Accessibility settings: " + e.getMessage(), e);
        }
    }

    /** The connected service, or rejects the call and returns null. */
    private ShelfControlService service(PluginCall call) {
        ShelfControlService s = ShelfControlService.instance;
        if (s == null || !hasAccessibilityAccess()) {
            call.reject(
                "Phone control is off. Call Phone.allow('control') and enable Shelf phone control under Accessibility."
            );
            return null;
        }
        return s;
    }

    private static final String BLOCKED_MSG =
        "Shelf will not read or act in this app (Shelf itself, Settings, permission dialogs, installer).";

    /* ---------------- reading the screen ---------------- */

    @PluginMethod
    public void screen(PluginCall call) {
        ShelfControlService s = service(call);
        if (s == null) return;
        int max = call.getInt("maxNodes", 300);
        if (max < 1) max = 1;
        if (max > 1000) max = 1000;

        AccessibilityNodeInfo root = s.allowedRoot();
        if (root == null) {
            call.reject(BLOCKED_MSG);
            return;
        }
        try {
            JSArray nodes = new JSArray();
            int[] budget = { max };
            walk(root, 0, budget, nodes);
            JSObject ret = new JSObject();
            ret.put("package", String.valueOf(root.getPackageName()));
            ret.put("nodes", nodes);
            ret.put("truncated", budget[0] <= 0);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Could not read the screen: " + e.getMessage(), e);
        } finally {
            root.recycle();
        }
    }

    private void walk(AccessibilityNodeInfo n, int depth, int[] budget, JSArray out) throws Exception {
        if (n == null || budget[0] <= 0 || depth > MAX_DEPTH) return;
        if (n.isVisibleToUser()) {
            budget[0]--;
            JSObject o = new JSObject();
            boolean pw = n.isPassword();
            if (!pw && n.getText() != null) o.put("t", n.getText().toString());
            if (n.getContentDescription() != null) o.put("d", n.getContentDescription().toString());
            if (n.getViewIdResourceName() != null) o.put("id", n.getViewIdResourceName());
            if (n.getClassName() != null) {
                String c = n.getClassName().toString();
                o.put("cls", c.substring(c.lastIndexOf('.') + 1));
            }
            Rect r = new Rect();
            n.getBoundsInScreen(r);
            JSArray b = new JSArray();
            b.put(r.left); b.put(r.top); b.put(r.right); b.put(r.bottom);
            o.put("b", b);
            if (n.isClickable()) o.put("k", true);
            if (!n.isEnabled()) o.put("e", false);
            if (n.isFocused()) o.put("f", true);
            if (n.isScrollable()) o.put("s", true);
            if (pw) o.put("p", true);
            out.put(o);
        }
        for (int i = 0; i < n.getChildCount() && budget[0] > 0; i++) {
            AccessibilityNodeInfo c = n.getChild(i);
            if (c == null) continue;
            try {
                walk(c, depth + 1, budget, out);
            } finally {
                c.recycle();
            }
        }
    }

    /* ---------------- gestures ---------------- */

    private boolean gesturesSupported(PluginCall call) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.N) {
            call.reject("Tap and swipe need Android 7 or newer.");
            return false;
        }
        return true;
    }

    private void dispatch(ShelfControlService s, PluginCall call, Path path, long durationMs) {
        GestureDescription.Builder b = new GestureDescription.Builder();
        b.addStroke(new GestureDescription.StrokeDescription(path, 0, durationMs));
        boolean sent = s.dispatchGesture(b.build(), new AccessibilityService.GestureResultCallback() {
            @Override
            public void onCompleted(GestureDescription g) {
                JSObject ret = new JSObject();
                ret.put("ok", true);
                call.resolve(ret);
            }

            @Override
            public void onCancelled(GestureDescription g) {
                call.reject("The gesture was cancelled.");
            }
        }, null);
        if (!sent) call.reject("Android refused the gesture.");
    }

    @PluginMethod
    public void tap(PluginCall call) {
        ShelfControlService s = service(call);
        if (s == null || !gesturesSupported(call)) return;
        if (s.foregroundBlocked()) { call.reject(BLOCKED_MSG); return; }
        Integer x = call.getInt("x");
        Integer y = call.getInt("y");
        if (x == null || y == null) { call.reject("tap needs x and y."); return; }
        Path p = new Path();
        p.moveTo(x, y);
        dispatch(s, call, p, 50);
    }

    @PluginMethod
    public void swipe(PluginCall call) {
        ShelfControlService s = service(call);
        if (s == null || !gesturesSupported(call)) return;
        if (s.foregroundBlocked()) { call.reject(BLOCKED_MSG); return; }
        Integer x1 = call.getInt("x1");
        Integer y1 = call.getInt("y1");
        Integer x2 = call.getInt("x2");
        Integer y2 = call.getInt("y2");
        if (x1 == null || y1 == null || x2 == null || y2 == null) {
            call.reject("swipe needs x1, y1, x2, y2.");
            return;
        }
        int ms = call.getInt("durationMs", 300);
        if (ms < 50) ms = 50;
        if (ms > 5000) ms = 5000;
        Path p = new Path();
        p.moveTo(x1, y1);
        p.lineTo(x2, y2);
        dispatch(s, call, p, ms);
    }

    /* ---------------- node actions ---------------- */

    private void collect(AccessibilityNodeInfo n, String text, String desc,
                         List<AccessibilityNodeInfo> out, int depth) {
        if (n == null || depth > MAX_DEPTH) return;
        boolean hit = false;
        if (text != null && n.getText() != null
            && n.getText().toString().toLowerCase().contains(text.toLowerCase())) hit = true;
        if (desc != null && n.getContentDescription() != null
            && n.getContentDescription().toString().toLowerCase().contains(desc.toLowerCase())) hit = true;
        if (hit) out.add(AccessibilityNodeInfo.obtain(n));
        for (int i = 0; i < n.getChildCount(); i++) {
            AccessibilityNodeInfo c = n.getChild(i);
            if (c == null) continue;
            try { collect(c, text, desc, out, depth + 1); } finally { c.recycle(); }
        }
    }

    @PluginMethod
    public void click(PluginCall call) {
        ShelfControlService s = service(call);
        if (s == null) return;
        String text = call.getString("text");
        String id = call.getString("id");
        String desc = call.getString("desc");
        int index = call.getInt("index", 0);
        if (index < 0) index = 0;

        AccessibilityNodeInfo root = s.allowedRoot();
        if (root == null) { call.reject(BLOCKED_MSG); return; }
        List<AccessibilityNodeInfo> found = new ArrayList<>();
        try {
            if (id != null && !id.isEmpty()) {
                List<AccessibilityNodeInfo> byId = root.findAccessibilityNodeInfosByViewId(id);
                if (byId != null) found.addAll(byId);
            } else {
                collect(root, text, desc, found, 0);
            }
            if (found.isEmpty() || index >= found.size()) {
                call.reject("No matching item on screen.");
                return;
            }
            AccessibilityNodeInfo t = found.get(index);
            AccessibilityNodeInfo cur = AccessibilityNodeInfo.obtain(t);
            boolean done = false;
            for (int up = 0; up < 8 && cur != null; up++) {
                if (cur.isClickable() && cur.isEnabled()) {
                    done = cur.performAction(AccessibilityNodeInfo.ACTION_CLICK);
                    break;
                }
                AccessibilityNodeInfo parent = cur.getParent();
                cur.recycle();
                cur = parent;
            }
            if (cur != null) cur.recycle();
            JSObject ret = new JSObject();
            ret.put("clicked", done);
            if (done) call.resolve(ret);
            else call.reject("That item is not clickable.");
        } finally {
            for (AccessibilityNodeInfo n : found) n.recycle();
            root.recycle();
        }
    }

    @PluginMethod
    public void type(PluginCall call) {
        ShelfControlService s = service(call);
        if (s == null) return;
        String text = call.getString("text", "");
        if (text == null || text.length() > 5000) { call.reject("Text is missing or too long."); return; }
        AccessibilityNodeInfo root = s.allowedRoot();
        if (root == null) { call.reject(BLOCKED_MSG); return; }
        AccessibilityNodeInfo target = null;
        try {
            target = root.findFocus(AccessibilityNodeInfo.FOCUS_INPUT);
            if (target == null || !target.isEditable()) {
                call.reject("No text field is focused. Click into a field first.");
                return;
            }
            if (target.isPassword()) {
                call.reject("Shelf will not type into password fields.");
                return;
            }
            Bundle args = new Bundle();
            args.putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, text);
            boolean ok = target.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args);
            JSObject ret = new JSObject();
            ret.put("typed", ok);
            if (ok) call.resolve(ret);
            else call.reject("The field refused the text.");
        } finally {
            if (target != null) target.recycle();
            root.recycle();
        }
    }

    private AccessibilityNodeInfo firstScrollable(AccessibilityNodeInfo n, int depth) {
        if (n == null || depth > MAX_DEPTH) return null;
        if (n.isScrollable()) return AccessibilityNodeInfo.obtain(n);
        for (int i = 0; i < n.getChildCount(); i++) {
            AccessibilityNodeInfo c = n.getChild(i);
            if (c == null) continue;
            try {
                AccessibilityNodeInfo hit = firstScrollable(c, depth + 1);
                if (hit != null) return hit;
            } finally {
                c.recycle();
            }
        }
        return null;
    }

    @PluginMethod
    public void scroll(PluginCall call) {
        ShelfControlService s = service(call);
        if (s == null) return;
        String dir = call.getString("direction", "down");
        AccessibilityNodeInfo root = s.allowedRoot();
        if (root == null) { call.reject(BLOCKED_MSG); return; }
        AccessibilityNodeInfo target = null;
        try {
            target = firstScrollable(root, 0);
            if (target == null) { call.reject("Nothing scrollable on screen."); return; }
            boolean ok;
            if ("down".equals(dir)) ok = target.performAction(AccessibilityNodeInfo.ACTION_SCROLL_FORWARD);
            else if ("up".equals(dir)) ok = target.performAction(AccessibilityNodeInfo.ACTION_SCROLL_BACKWARD);
            else if ("left".equals(dir)) ok = target.performAction(
                AccessibilityNodeInfo.AccessibilityAction.ACTION_SCROLL_LEFT.getId());
            else if ("right".equals(dir)) ok = target.performAction(
                AccessibilityNodeInfo.AccessibilityAction.ACTION_SCROLL_RIGHT.getId());
            else { call.reject("Bad direction."); return; }
            JSObject ret = new JSObject();
            ret.put("scrolled", ok);
            call.resolve(ret);
        } finally {
            if (target != null) target.recycle();
            root.recycle();
        }
    }

    @PluginMethod
    public void global(PluginCall call) {
        ShelfControlService s = service(call);
        if (s == null) return;
        String a = call.getString("action", "");
        int code;
        if ("back".equals(a)) code = AccessibilityService.GLOBAL_ACTION_BACK;
        else if ("home".equals(a)) code = AccessibilityService.GLOBAL_ACTION_HOME;
        else if ("recents".equals(a)) code = AccessibilityService.GLOBAL_ACTION_RECENTS;
        else if ("notifications".equals(a)) code = AccessibilityService.GLOBAL_ACTION_NOTIFICATIONS;
        else if ("quickSettings".equals(a)) code = AccessibilityService.GLOBAL_ACTION_QUICK_SETTINGS;
        else if ("powerDialog".equals(a)) code = AccessibilityService.GLOBAL_ACTION_POWER_DIALOG;
        else if ("lock".equals(a)) {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.P) { call.reject("lock needs Android 9."); return; }
            code = AccessibilityService.GLOBAL_ACTION_LOCK_SCREEN;
        } else if ("screenshot".equals(a)) {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.P) { call.reject("screenshot needs Android 9."); return; }
            code = AccessibilityService.GLOBAL_ACTION_TAKE_SCREENSHOT;
        } else { call.reject("Unknown action."); return; }
        boolean ok = s.performGlobalAction(code);
        JSObject ret = new JSObject();
        ret.put("ok", ok);
        call.resolve(ret);
    }

    /* ---------------- apps ---------------- */

    @PluginMethod
    public void apps(PluginCall call) {
        if (service(call) == null) return;
        try {
            PackageManager pm = getContext().getPackageManager();
            Intent q = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER);
            List<ResolveInfo> list = pm.queryIntentActivities(q, 0);
            JSArray arr = new JSArray();
            int n = 0;
            for (ResolveInfo ri : list) {
                if (n++ >= 500) break;
                JSObject o = new JSObject();
                o.put("package", ri.activityInfo.packageName);
                o.put("label", String.valueOf(ri.loadLabel(pm)));
                arr.put(o);
            }
            JSObject ret = new JSObject();
            ret.put("apps", arr);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Could not list apps: " + e.getMessage(), e);
        }
    }

    @PluginMethod
    public void openApp(PluginCall call) {
        if (service(call) == null) return;
        String pkg = call.getString("package", "");
        if (pkg == null || !pkg.matches("[A-Za-z][A-Za-z0-9_]*(\\.[A-Za-z0-9_]+)+")) {
            call.reject("Bad package name.");
            return;
        }
        try {
            Intent i = getContext().getPackageManager().getLaunchIntentForPackage(pkg);
            if (i == null) { call.reject("That app is not installed or has no launcher."); return; }
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i);
            JSObject ret = new JSObject();
            ret.put("opened", true);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Could not open that app: " + e.getMessage(), e);
        }
    }

    /* ---------------- shell-only blocklist ---------------- */
    // The JS seal keeps these off every tool. Names are exact package names.

    @PluginMethod
    public void setBlocklist(PluginCall call) {
        JSArray arr = call.getArray("packages");
        if (arr == null) { call.reject("setBlocklist needs packages."); return; }
        Set<String> out = new HashSet<>();
        try {
            for (int i = 0; i < arr.length() && out.size() < 200; i++) {
                String p = arr.getString(i);
                if (p != null && p.matches("^[A-Za-z][A-Za-z0-9_]*(\\.[A-Za-z0-9_]+)+$") && p.length() <= 200) out.add(p);
            }
        } catch (Exception e) {
            call.reject("setBlocklist needs a list of package names.");
            return;
        }
        ShelfControlService.saveBlocklist(getContext(), out);
        JSObject ret = new JSObject();
        ret.put("count", out.size());
        call.resolve(ret);
    }

    @PluginMethod
    public void getBlocklist(PluginCall call) {
        JSArray arr = new JSArray();
        for (String p : ShelfControlService.loadBlocklist(getContext())) arr.put(p);
        JSObject ret = new JSObject();
        ret.put("packages", arr);
        call.resolve(ret);
    }
}
