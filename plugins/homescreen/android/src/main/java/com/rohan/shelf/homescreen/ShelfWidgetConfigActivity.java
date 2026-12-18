package com.rohan.shelf.homescreen;

import android.app.Activity;
import android.app.AlertDialog;
import android.appwidget.AppWidgetManager;
import android.content.Intent;
import android.os.Bundle;
import android.widget.Toast;

import org.json.JSONObject;

import java.util.ArrayList;
import java.util.Iterator;
import java.util.List;

/**
 * Runs when a widget is placed. If a tool asked for the pin (Phone.widgetPin) it
 * binds that tool and closes with no UI. Otherwise it lists the tools that
 * declared application/shelf-widget and binds the one picked.
 */
public class ShelfWidgetConfigActivity extends Activity {

    private int appWidgetId = AppWidgetManager.INVALID_APPWIDGET_ID;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setResult(RESULT_CANCELED);

        Intent intent = getIntent();
        if (intent != null && intent.getExtras() != null) {
            appWidgetId = intent.getExtras().getInt(
                AppWidgetManager.EXTRA_APPWIDGET_ID,
                AppWidgetManager.INVALID_APPWIDGET_ID
            );
        }
        if (appWidgetId == AppWidgetManager.INVALID_APPWIDGET_ID) {
            finish();
            return;
        }

        String pending = WidgetStore.takePending(this);
        if (pending != null && WidgetStore.entry(this, pending) != null) {
            finishWith(pending);
            return;
        }

        final List<String> tools = new ArrayList<>();
        final List<String> labels = new ArrayList<>();
        JSONObject reg = WidgetStore.registry(this);
        Iterator<String> keys = reg.keys();
        while (keys.hasNext()) {
            String k = keys.next();
            JSONObject e = reg.optJSONObject(k);
            if (e == null) continue;
            tools.add(k);
            labels.add(e.optString("label", k));
        }

        if (tools.isEmpty()) {
            Toast.makeText(
                this,
                "No tool has a widget yet. Add \u201cshelf-widget\u201d to a tool in My files, then try again.",
                Toast.LENGTH_LONG
            ).show();
            finish();
            return;
        }

        new AlertDialog.Builder(this, android.R.style.Theme_DeviceDefault_Dialog_Alert)
            .setTitle("Show which tool?")
            .setItems(labels.toArray(new String[0]), (d, which) -> finishWith(tools.get(which)))
            .setOnCancelListener(d -> finish())
            .show();
    }

    private void finishWith(String tool) {
        WidgetStore.bind(this, appWidgetId, tool);
        ShelfWidgetProvider.render(this, AppWidgetManager.getInstance(this), appWidgetId);
        Intent result = new Intent();
        result.putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, appWidgetId);
        setResult(RESULT_OK, result);
        finish();
    }
}
