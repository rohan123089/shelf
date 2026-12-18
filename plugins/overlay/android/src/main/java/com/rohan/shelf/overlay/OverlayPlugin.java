package com.rohan.shelf.overlay;

import android.content.Context;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.PixelFormat;
import android.graphics.Typeface;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;

import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * SYSTEM_ALERT_WINDOW door. User enables Shelf under Settings → Display over
 * other apps. Tools show/hide a simple full-screen overlay; Audit logs
 * show/hide only — never title/body text.
 */
@CapacitorPlugin(name = "Overlay")
public class OverlayPlugin extends Plugin {

    private View overlayView = null;
    private View washView = null;
    private float washLevel = 0f;
    private final Map<String, WebView> panels = new HashMap<>();

    private boolean canDrawOverlays() {
        Context ctx = getContext();
        if (ctx == null) return false;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            return Settings.canDrawOverlays(ctx);
        }
        return true;
    }

    private JSObject permResult() {
        JSObject ret = new JSObject();
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) {
            // Pre-M: permission granted at install if declared.
            ret.put("overlay", "granted");
            return ret;
        }
        ret.put("overlay", canDrawOverlays() ? "granted" : "prompt");
        return ret;
    }

    @PluginMethod
    public void checkPermissions(PluginCall call) {
        call.resolve(permResult());
    }

    /** Opens Settings → Display over other apps for Shelf. */
    @PluginMethod
    public void requestPermissions(PluginCall call) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) {
            call.resolve(permResult());
            return;
        }
        if (canDrawOverlays()) {
            call.resolve(permResult());
            return;
        }
        try {
            Intent intent = new Intent(
                Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                Uri.parse("package:" + getContext().getPackageName())
            );
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            JSObject ret = permResult();
            ret.put("openedSettings", true);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Could not open Display over other apps settings: " + e.getMessage(), e);
        }
    }

    @PluginMethod
    public void openOverlaySettings(PluginCall call) {
        try {
            Intent intent;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                intent = new Intent(
                    Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                    Uri.parse("package:" + getContext().getPackageName())
                );
            } else {
                intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
                intent.setData(Uri.parse("package:" + getContext().getPackageName()));
            }
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            JSObject ret = new JSObject();
            ret.put("ok", true);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Could not open overlay settings: " + e.getMessage(), e);
        }
    }

    /**
     * Options: title, body, opacity (0–1), dismissible (bool).
     * Returns { shown: true }.
     */
    @PluginMethod
    public void show(PluginCall call) {
        if (!canDrawOverlays()) {
            call.reject(
                "Display over other apps is off. Tap Set up, or call Phone.allow('overlay') and enable Shelf."
            );
            return;
        }

        final String title = call.getString("title", "");
        final String body = call.getString("body", "");
        double opacity = call.getDouble("opacity", 0.92);
        if (opacity < 0.2) opacity = 0.2;
        if (opacity > 1.0) opacity = 1.0;
        final boolean dismissible = call.getBoolean("dismissible", true);
        final int alpha = (int) Math.round(opacity * 255);

        getActivity().runOnUiThread(() -> {
            try {
                hideInternal();
                Context ctx = getContext();
                WindowManager wm = (WindowManager) ctx.getSystemService(Context.WINDOW_SERVICE);
                if (wm == null) {
                    call.reject("WindowManager unavailable.");
                    return;
                }

                FrameLayout root = new FrameLayout(ctx);
                root.setBackgroundColor(Color.argb(alpha, 18, 58, 51)); // Shelf green ground
                root.setClickable(true);
                root.setFocusable(true);

                LinearLayout col = new LinearLayout(ctx);
                col.setOrientation(LinearLayout.VERTICAL);
                col.setGravity(Gravity.CENTER);
                int pad = (int) TypedValue.applyDimension(
                    TypedValue.COMPLEX_UNIT_DIP, 28, ctx.getResources().getDisplayMetrics()
                );
                col.setPadding(pad, pad, pad, pad);

                if (title != null && !title.isEmpty()) {
                    TextView t = new TextView(ctx);
                    t.setText(title);
                    t.setTextColor(Color.WHITE);
                    t.setTextSize(TypedValue.COMPLEX_UNIT_SP, 22);
                    t.setTypeface(Typeface.SANS_SERIF, Typeface.BOLD);
                    t.setGravity(Gravity.CENTER);
                    col.addView(t);
                }
                if (body != null && !body.isEmpty()) {
                    TextView b = new TextView(ctx);
                    b.setText(body);
                    b.setTextColor(Color.argb(220, 255, 255, 255));
                    b.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16);
                    b.setGravity(Gravity.CENTER);
                    LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                        LinearLayout.LayoutParams.WRAP_CONTENT,
                        LinearLayout.LayoutParams.WRAP_CONTENT
                    );
                    lp.topMargin = (int) TypedValue.applyDimension(
                        TypedValue.COMPLEX_UNIT_DIP, 12, ctx.getResources().getDisplayMetrics()
                    );
                    col.addView(b, lp);
                }

                if (dismissible) {
                    TextView hint = new TextView(ctx);
                    hint.setText("Tap to dismiss");
                    hint.setTextColor(Color.argb(160, 255, 255, 255));
                    hint.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
                    hint.setGravity(Gravity.CENTER);
                    LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                        LinearLayout.LayoutParams.WRAP_CONTENT,
                        LinearLayout.LayoutParams.WRAP_CONTENT
                    );
                    lp.topMargin = (int) TypedValue.applyDimension(
                        TypedValue.COMPLEX_UNIT_DIP, 28, ctx.getResources().getDisplayMetrics()
                    );
                    col.addView(hint, lp);
                    root.setOnClickListener(v -> {
                        hideInternal();
                        notifyListeners("overlayDismissed", new JSObject());
                    });
                }

                FrameLayout.LayoutParams center = new FrameLayout.LayoutParams(
                    FrameLayout.LayoutParams.MATCH_PARENT,
                    FrameLayout.LayoutParams.MATCH_PARENT,
                    Gravity.CENTER
                );
                root.addView(col, center);

                int type = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                    ? WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
                    : WindowManager.LayoutParams.TYPE_PHONE;

                WindowManager.LayoutParams params = new WindowManager.LayoutParams(
                    WindowManager.LayoutParams.MATCH_PARENT,
                    WindowManager.LayoutParams.MATCH_PARENT,
                    type,
                    WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN
                        | WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE,
                    PixelFormat.TRANSLUCENT
                );
                params.gravity = Gravity.TOP | Gravity.START;

                // Allow tap when dismissible — need focusable for click.
                if (dismissible) {
                    params.flags = WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN;
                }

                wm.addView(root, params);
                overlayView = root;

                JSObject ret = new JSObject();
                ret.put("shown", true);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("Could not show overlay: " + e.getMessage(), e);
            }
        });
    }

    @PluginMethod
    public void hide(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            try {
                hideInternal();
                JSObject ret = new JSObject();
                ret.put("shown", false);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("Could not hide overlay: " + e.getMessage(), e);
            }
        });
    }

    @PluginMethod
    public void isShowing(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("shown", overlayView != null);
        ret.put("washLevel", washLevel);
        ret.put("washShown", washView != null);
        ret.put("panelCount", panels.size());
        call.resolve(ret);
    }

    /**
     * Variable screen wash (0–1). Pass-through taps. Approximates “less color”
     * by laying a gray veil over other apps — Android does not let third-party
     * apps apply a real ColorMatrix to the whole display. level 0 removes it.
     * Returns { level, shown }.
     */
    @PluginMethod
    public void setWash(PluginCall call) {
        double level = call.getDouble("level", 0.0);
        if (level < 0) level = 0;
        if (level > 1) level = 1;
        final float lvl = (float) level;

        if (lvl <= 0.001f) {
            getActivity().runOnUiThread(() -> {
                hideWashInternal();
                washLevel = 0f;
                JSObject ret = new JSObject();
                ret.put("level", 0);
                ret.put("shown", false);
                call.resolve(ret);
            });
            return;
        }

        if (!canDrawOverlays()) {
            call.reject(
                "Display over other apps is off. Tap Set up, or call Phone.allow('overlay') and enable Shelf."
            );
            return;
        }

        // Cap alpha so the screen stays usable (~0.55 max gray veil).
        final int alpha = (int) Math.round(lvl * 140);

        getActivity().runOnUiThread(() -> {
            try {
                Context ctx = getContext();
                WindowManager wm = (WindowManager) ctx.getSystemService(Context.WINDOW_SERVICE);
                if (wm == null) {
                    call.reject("WindowManager unavailable.");
                    return;
                }

                if (washView != null) {
                    try { wm.removeView(washView); } catch (Exception ignored) {}
                    washView = null;
                }

                View veil = new View(ctx);
                // Neutral gray — washes chroma without a green cast.
                veil.setBackgroundColor(Color.argb(alpha, 128, 128, 128));
                veil.setClickable(false);
                veil.setFocusable(false);

                int type = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                    ? WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
                    : WindowManager.LayoutParams.TYPE_PHONE;

                WindowManager.LayoutParams params = new WindowManager.LayoutParams(
                    WindowManager.LayoutParams.MATCH_PARENT,
                    WindowManager.LayoutParams.MATCH_PARENT,
                    type,
                    WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN
                        | WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE
                        | WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE
                        | WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL,
                    PixelFormat.TRANSLUCENT
                );
                params.gravity = Gravity.TOP | Gravity.START;

                wm.addView(veil, params);
                washView = veil;
                washLevel = lvl;

                JSObject ret = new JSObject();
                ret.put("level", lvl);
                ret.put("shown", true);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("Could not set screen wash: " + e.getMessage(), e);
            }
        });
    }

    @PluginMethod
    public void getWash(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("level", washLevel);
        ret.put("shown", washView != null && washLevel > 0.001f);
        call.resolve(ret);
    }

    private void hideWashInternal() {
        if (washView == null) {
            washLevel = 0f;
            return;
        }
        try {
            Context ctx = getContext();
            WindowManager wm = (WindowManager) ctx.getSystemService(Context.WINDOW_SERVICE);
            if (wm != null) wm.removeView(washView);
        } catch (Exception ignored) {
        }
        washView = null;
        washLevel = 0f;
    }

    private void hideInternal() {
        if (overlayView == null) return;
        try {
            Context ctx = getContext();
            WindowManager wm = (WindowManager) ctx.getSystemService(Context.WINDOW_SERVICE);
            if (wm != null) wm.removeView(overlayView);
        } catch (Exception ignored) {
        }
        overlayView = null;
    }


    /* ------------------------------------------------------------------
       HTML panels. A tool's HTML runs in a WebView with no Shelf globals and
       no network: every request that is not inline (data:/about:) is answered
       with an empty body, navigation is blocked, storage and file access are
       off, and a CSP forbids connect/frame/form. The page can only talk to
       its tool through ShelfPanel.post(obj) → "overlayMessage".
       ------------------------------------------------------------------ */

    private static final int PANEL_MAX_HTML = 256 * 1024;
    private static final int PANEL_MAX_MSG = 64 * 1024;
    private static final int PANEL_MAX_COUNT = 6;

    private static final String PANEL_HEAD =
        "<!doctype html><meta charset=\"utf-8\">"
        + "<meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">"
        + "<meta http-equiv=\"Content-Security-Policy\" content=\""
        + "default-src 'none'; img-src data:; font-src data:; media-src data:; "
        + "style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'none'; "
        + "frame-src 'none'; form-action 'none'; base-uri 'none'\">"
        + "<script>(function(){var n=window.__ShelfPanelNative;"
        + "try{delete window.__ShelfPanelNative;}catch(e){}"
        + "window.ShelfPanel={post:function(o){try{var j=JSON.stringify(o===undefined?null:o);"
        + "if(n)n.post(j);}catch(e){}}};"
        + "window.__shelfRecv=function(j){var m;try{m=JSON.parse(j);}catch(e){return;}"
        + "if(typeof window.onShelfMessage==='function')window.onShelfMessage(m);};})();</script>";

    /** Native → tool channel for one panel. Strings only; flood-limited. */
    private class PanelBridge {
        private final String id;
        private long windowStart = 0L;
        private int inWindow = 0;

        PanelBridge(String id) { this.id = id; }

        @JavascriptInterface
        public void post(String json) {
            if (json == null || json.length() > PANEL_MAX_MSG) return;
            long now = System.currentTimeMillis();
            synchronized (this) {
                if (now - windowStart > 1000L) { windowStart = now; inWindow = 0; }
                if (++inWindow > 20) return;
            }
            JSObject o = new JSObject();
            o.put("id", id);
            o.put("json", json);
            notifyListeners("overlayMessage", o);
        }
    }

    private int dp(Context ctx, int v) {
        return (int) TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_DIP, v, ctx.getResources().getDisplayMetrics()
        );
    }

    private int panelSize(Context ctx, PluginCall call, String key) {
        String s = call.getString(key, "match");
        if ("wrap".equals(s)) return WindowManager.LayoutParams.WRAP_CONTENT;
        Integer n = call.getInt(key);
        if (n != null && n > 0 && n <= 4000) return dp(ctx, n);
        return WindowManager.LayoutParams.MATCH_PARENT;
    }

    private int panelGravity(String g) {
        if (g == null) g = "center";
        switch (g) {
            case "top": return Gravity.TOP | Gravity.CENTER_HORIZONTAL;
            case "bottom": return Gravity.BOTTOM | Gravity.CENTER_HORIZONTAL;
            case "left": return Gravity.START | Gravity.CENTER_VERTICAL;
            case "right": return Gravity.END | Gravity.CENTER_VERTICAL;
            case "top-left": return Gravity.TOP | Gravity.START;
            case "top-right": return Gravity.TOP | Gravity.END;
            case "bottom-left": return Gravity.BOTTOM | Gravity.START;
            case "bottom-right": return Gravity.BOTTOM | Gravity.END;
            default: return Gravity.CENTER;
        }
    }

    /**
     * Options: id, html, width, height ("match"|"wrap"|dp), x, y (dp),
     * gravity, touchable, focusable, opacity. Same id replaces the panel.
     */
    @PluginMethod
    public void panel(PluginCall call) {
        if (!canDrawOverlays()) {
            call.reject(
                "Display over other apps is off. Tap Set up, or call Phone.allow('overlay') and enable Shelf."
            );
            return;
        }
        final String id = call.getString("id", "main");
        final String html = call.getString("html", "");
        if (id == null || !id.matches("[A-Za-z0-9_-]{1,32}")) {
            call.reject("Bad panel id.");
            return;
        }
        if (html == null || html.trim().isEmpty() || html.length() > PANEL_MAX_HTML) {
            call.reject("Panel html is empty or too large.");
            return;
        }
        final boolean touchable = call.getBoolean("touchable", true);
        final boolean focusable = call.getBoolean("focusable", false);
        double op = call.getDouble("opacity", 1.0);
        final float opacity = (float) Math.max(0.0, Math.min(1.0, op));
        final String gravity = call.getString("gravity", "center");

        getActivity().runOnUiThread(() -> {
            try {
                Context ctx = getContext();
                WindowManager wm = (WindowManager) ctx.getSystemService(Context.WINDOW_SERVICE);
                if (wm == null) {
                    call.reject("WindowManager unavailable.");
                    return;
                }
                closePanelInternal(id);
                if (panels.size() >= PANEL_MAX_COUNT) {
                    call.reject("Too many panels open (max " + PANEL_MAX_COUNT + "). Close one first.");
                    return;
                }

                WebView wv = new WebView(ctx);
                WebSettings st = wv.getSettings();
                st.setJavaScriptEnabled(true);
                st.setAllowFileAccess(false);
                st.setAllowContentAccess(false);
                st.setAllowFileAccessFromFileURLs(false);
                st.setAllowUniversalAccessFromFileURLs(false);
                st.setDomStorageEnabled(false);
                st.setDatabaseEnabled(false);
                st.setGeolocationEnabled(false);
                st.setJavaScriptCanOpenWindowsAutomatically(false);
                st.setSupportMultipleWindows(false);
                st.setCacheMode(WebSettings.LOAD_NO_CACHE);
                st.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
                wv.setBackgroundColor(Color.TRANSPARENT);
                wv.setWebViewClient(new WebViewClient() {
                    @Override
                    public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                        return true; // no navigation, ever
                    }

                    @Override
                    public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
                        String scheme = r.getUrl() == null ? "" : r.getUrl().getScheme();
                        if ("data".equals(scheme) || "about".equals(scheme)) return null;
                        return new WebResourceResponse(
                            "text/plain", "utf-8", new ByteArrayInputStream(new byte[0])
                        );
                    }
                });
                wv.addJavascriptInterface(new PanelBridge(id), "__ShelfPanelNative");

                int type = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                    ? WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
                    : WindowManager.LayoutParams.TYPE_PHONE;
                int flags = WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN
                    | WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL;
                if (!focusable) flags |= WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE;
                if (!touchable) flags |= WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE;

                WindowManager.LayoutParams params = new WindowManager.LayoutParams(
                    panelSize(ctx, call, "width"),
                    panelSize(ctx, call, "height"),
                    type,
                    flags,
                    PixelFormat.TRANSLUCENT
                );
                params.gravity = panelGravity(gravity);
                Integer x = call.getInt("x");
                Integer y = call.getInt("y");
                params.x = x == null ? 0 : dp(ctx, x);
                params.y = y == null ? 0 : dp(ctx, y);
                params.alpha = opacity;
                if (focusable) {
                    params.softInputMode = WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE;
                }

                wm.addView(wv, params);
                panels.put(id, wv);
                wv.loadDataWithBaseURL(null, PANEL_HEAD + html, "text/html", "utf-8", null);

                JSObject ret = new JSObject();
                ret.put("shown", true);
                ret.put("id", id);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("Could not show panel: " + e.getMessage(), e);
            }
        });
    }

    /** Deliver { json } to window.onShelfMessage inside a panel. */
    @PluginMethod
    public void panelPost(PluginCall call) {
        final String id = call.getString("id", "main");
        final String json = call.getString("json", "null");
        if (json == null || json.length() > PANEL_MAX_MSG) {
            call.reject("Message too large.");
            return;
        }
        getActivity().runOnUiThread(() -> {
            WebView wv = panels.get(id);
            JSObject ret = new JSObject();
            if (wv == null) {
                ret.put("delivered", false);
                call.resolve(ret);
                return;
            }
            wv.evaluateJavascript(
                "window.__shelfRecv&&window.__shelfRecv(" + JSONObject.quote(json) + ")", null
            );
            ret.put("delivered", true);
            call.resolve(ret);
        });
    }

    /** Close one panel by id, or all when id is omitted. */
    @PluginMethod
    public void panelClose(PluginCall call) {
        final String id = call.getString("id");
        getActivity().runOnUiThread(() -> {
            if (id == null) closeAllPanelsInternal();
            else closePanelInternal(id);
            JSObject ret = new JSObject();
            ret.put("closed", true);
            call.resolve(ret);
        });
    }

    private void closePanelInternal(String id) {
        WebView wv = panels.remove(id);
        if (wv == null) return;
        try {
            WindowManager wm = (WindowManager) getContext().getSystemService(Context.WINDOW_SERVICE);
            if (wm != null) wm.removeView(wv);
        } catch (Exception ignored) {
        }
        try {
            wv.stopLoading();
            wv.removeJavascriptInterface("__ShelfPanelNative");
            wv.destroy();
        } catch (Exception ignored) {
        }
    }

    private void closeAllPanelsInternal() {
        for (String id : new ArrayList<>(panels.keySet())) closePanelInternal(id);
    }

    @Override
    protected void handleOnDestroy() {
        closeAllPanelsInternal();
        hideInternal();
        hideWashInternal();
        super.handleOnDestroy();
    }
}
