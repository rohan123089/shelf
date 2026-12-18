package com.rohan.shelf.homescreen;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.os.Build;
import android.os.Bundle;
import android.text.format.DateFormat;
import android.view.View;
import android.widget.RemoteViews;

import org.json.JSONObject;

import java.util.Date;
import java.util.List;
import java.util.Locale;

/**
 * One widget kind. Each placed widget is bound to a tool (see
 * ShelfWidgetConfigActivity) and draws that tool's last pushed content.
 * A widget cannot run HTML or JS, so the tool pushes values; this only paints them.
 */
public class ShelfWidgetProvider extends AppWidgetProvider {

    @Override
    public void onUpdate(Context context, AppWidgetManager mgr, int[] appWidgetIds) {
        for (int id : appWidgetIds) {
            render(context, mgr, id);
        }
    }

    @Override
    public void onAppWidgetOptionsChanged(Context context, AppWidgetManager mgr, int appWidgetId, Bundle newOptions) {
        render(context, mgr, appWidgetId);
    }

    @Override
    public void onDeleted(Context context, int[] appWidgetIds) {
        for (int id : appWidgetIds) {
            WidgetStore.unbind(context, id);
        }
    }

    /** Repaint every widget showing this tool. Returns how many were placed. */
    static int refresh(Context ctx, String tool) {
        AppWidgetManager mgr = AppWidgetManager.getInstance(ctx);
        List<Integer> ids = WidgetStore.idsFor(ctx, tool);
        for (int id : ids) {
            render(ctx, mgr, id);
        }
        return ids.size();
    }

    /** Repaint every placed widget (the registry changed). */
    static void refreshAll(Context ctx) {
        AppWidgetManager mgr = AppWidgetManager.getInstance(ctx);
        int[] ids = mgr.getAppWidgetIds(new ComponentName(ctx, ShelfWidgetProvider.class));
        for (int id : ids) {
            render(ctx, mgr, id);
        }
    }

    static int placedCount(Context ctx) {
        AppWidgetManager mgr = AppWidgetManager.getInstance(ctx);
        return mgr.getAppWidgetIds(new ComponentName(ctx, ShelfWidgetProvider.class)).length;
    }

    static void render(Context ctx, AppWidgetManager mgr, int appWidgetId) {
        RemoteViews v = new RemoteViews(ctx.getPackageName(), R.layout.shelf_widget);

        String tool = WidgetStore.boundTool(ctx, appWidgetId);
        JSONObject entry = WidgetStore.entry(ctx, tool);

        String top;
        String value;
        String bottom = "";
        String openPath = null;
        String openId = null;

        if (tool == null) {
            top = "SHELF";
            value = "Choose a tool";
            bottom = "Remove this widget and add it again.";
        } else if (entry == null) {
            top = clip(tool, 30).toUpperCase(Locale.ROOT);
            value = "Tool removed";
            bottom = "Add it back under My files, or remove this widget.";
        } else {
            String label = entry.optString("label", tool);
            openPath = entry.optString("path", "");
            openId = entry.optString("id", null);
            JSONObject c = WidgetStore.content(ctx, tool);
            if (c == null) {
                top = clip(label, 30).toUpperCase(Locale.ROOT);
                value = "\u2014";
                bottom = "Open the tool once to fill this widget.";
            } else {
                long at = c.optLong("at", 0L);
                String when = at > 0
                    ? DateFormat.getTimeFormat(ctx).format(new Date(at))
                    : "";
                top = clip(label, 24).toUpperCase(Locale.ROOT) + (when.isEmpty() ? "" : "  \u00b7  " + when);
                value = clip(c.optString("value", ""), 24);
                if (value.isEmpty()) value = "\u2014";
                String l = clip(c.optString("label", ""), 60);
                String h = clip(c.optString("hint", ""), 120);
                if (!l.isEmpty() && !h.isEmpty()) bottom = l + " \u00b7 " + h;
                else bottom = l.isEmpty() ? h : l;
            }
        }

        v.setTextViewText(R.id.shelf_widget_top, top);
        v.setTextViewText(R.id.shelf_widget_value, value);
        v.setTextViewText(R.id.shelf_widget_hint, bottom);

        // Short widgets (one row) drop the hint so the number still fits.
        boolean tall = true;
        try {
            Bundle opts = mgr.getAppWidgetOptions(appWidgetId);
            int minH = opts == null ? 0 : opts.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, 0);
            tall = minH == 0 || minH >= 70;
        } catch (Exception ignored) {}
        v.setViewVisibility(R.id.shelf_widget_hint, tall && !bottom.isEmpty() ? View.VISIBLE : View.GONE);

        if (openPath != null && !openPath.isEmpty()) {
            int flags = PendingIntent.FLAG_UPDATE_CURRENT;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) flags |= PendingIntent.FLAG_IMMUTABLE;
            // PendingIntents match on everything but extras, so the request code must
            // differ per target or every widget would open the same tool.
            PendingIntent pi = PendingIntent.getActivity(
                ctx,
                openPath.hashCode(),
                WidgetStore.openIntent(ctx, openPath, openId),
                flags
            );
            v.setOnClickPendingIntent(R.id.shelf_widget_root, pi);
        }

        try {
            mgr.updateAppWidget(appWidgetId, v);
        } catch (Exception ignored) {
            // A launcher that just dropped the widget can throw; the next update repaints.
        }
    }

    private static String clip(String s, int max) {
        if (s == null) return "";
        s = s.trim();
        return s.length() > max ? s.substring(0, max) : s;
    }
}
