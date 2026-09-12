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
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;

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

    @Override
    protected void handleOnDestroy() {
        hideInternal();
        hideWashInternal();
        super.handleOnDestroy();
    }
}
