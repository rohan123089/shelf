package com.rohan.shelf.clock;

import android.content.Intent;
import android.provider.AlarmClock;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "Clock")
public class ClockPlugin extends Plugin {

    /**
     * Opens / sets an alarm in the phone's Clock app.
     * Options: label (string), hour (0-23), minute (0-59), skipUi (boolean, default true).
     */
    @PluginMethod
    public void setAlarm(PluginCall call) {
        Integer hour = call.getInt("hour");
        Integer minute = call.getInt("minute");
        if (hour == null || minute == null) {
            call.reject("hour and minute are required");
            return;
        }
        if (hour < 0 || hour > 23 || minute < 0 || minute > 59) {
            call.reject("hour must be 0-23 and minute 0-59");
            return;
        }

        String label = call.getString("label", "");
        boolean skipUi = call.getBoolean("skipUi", true);

        Intent intent = new Intent(AlarmClock.ACTION_SET_ALARM);
        intent.putExtra(AlarmClock.EXTRA_HOUR, hour);
        intent.putExtra(AlarmClock.EXTRA_MINUTES, minute);
        intent.putExtra(AlarmClock.EXTRA_MESSAGE, label);
        intent.putExtra(AlarmClock.EXTRA_SKIP_UI, skipUi);
        intent.putExtra(AlarmClock.EXTRA_VIBRATE, true);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);

        try {
            getContext().startActivity(intent);
            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("hour", hour);
            ret.put("minute", minute);
            ret.put("label", label);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Could not open the Clock app: " + e.getMessage(), e);
        }
    }

    /**
     * Opens the Clock app's alarm list. Android does not let apps read
     * those alarms — this is the closest door: take the user there.
     */
    @PluginMethod
    public void openAlarms(PluginCall call) {
        Intent intent = new Intent(AlarmClock.ACTION_SHOW_ALARMS);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            getContext().startActivity(intent);
            JSObject ret = new JSObject();
            ret.put("ok", true);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Could not open alarms: " + e.getMessage(), e);
        }
    }
}
