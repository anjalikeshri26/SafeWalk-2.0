package com.safewalk.app;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import android.util.Base64;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import java.io.FileOutputStream;
import org.json.JSONArray;

/** Bridge between the SafeWalk web app and the native service. Permissions are requested by alias from the web app, AFTER it has explained
 *  why each one is needed. (Capacitor's built-in requestPermissions / checkPermissions methods are used.) */
@CapacitorPlugin(name = "SafeWalkNative", permissions = {
    @Permission(alias = "location", strings = {Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION}),
    @Permission(alias = "notifications", strings = {Manifest.permission.POST_NOTIFICATIONS}),
    @Permission(alias = "microphone", strings = {Manifest.permission.RECORD_AUDIO}),
    @Permission(alias = "sms", strings = {Manifest.permission.SEND_SMS})})
public class SafeWalkNativePlugin extends Plugin {
    @Override protected void handleOnResume() { AppState.foreground = true; }
    @Override protected void handleOnPause() { AppState.foreground = false; }

    @PluginMethod public void startJourney(PluginCall call) {
        Context c = getContext(); Prefs.put(c, "journey", call.getData().toString());
        ContextCompat.startForegroundService(c, new Intent(c, JourneyService.class).setAction(JourneyService.ACTION_START)); call.resolve();
    }
    @PluginMethod public void stopJourney(PluginCall call) { getContext().startService(new Intent(getContext(), JourneyService.class).setAction(JourneyService.ACTION_STOP)); call.resolve(); }
    @PluginMethod public void status(PluginCall call) { JSObject o = new JSObject(); o.put("running", AppState.serviceRunning); o.put("sdk", Build.VERSION.SDK_INT); call.resolve(o); }
    @PluginMethod public void setSound(PluginCall call) {
        try (FileOutputStream f = new FileOutputStream(Sounds.file(getContext(), call.getString("event", "deviation")))) { f.write(Base64.decode(call.getString("base64", ""), Base64.DEFAULT)); call.resolve(); } catch (Exception e) { call.reject("Could not save the sound"); }
    }
    @PluginMethod public void clearSound(PluginCall call) { Sounds.file(getContext(), call.getString("event", "deviation")).delete(); call.resolve(); }
    @PluginMethod public void dial(PluginCall call) { Intent i = new Intent(Intent.ACTION_DIAL, Uri.parse("tel:" + call.getString("number", "112"))).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK); getContext().startActivity(i); call.resolve(); }
    @PluginMethod public void openSms(PluginCall call) {
        JSArray n = call.getArray("numbers", new JSArray()); StringBuilder sb = new StringBuilder(); try { for (int i = 0; i < n.length(); i++) sb.append(i > 0 ? ";" : "").append(n.getString(i)); } catch (Exception ignored) { }
        getContext().startActivity(new Intent(Intent.ACTION_SENDTO, Uri.parse("smsto:" + sb)).putExtra("sms_body", call.getString("message", "")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); call.resolve();
    }
    /** Direct SMS from the phone (needs the SMS permission). Resolves immediately: the real sent/delivered result arrives later and is recorded in SOS history. */
    @PluginMethod public void sendSos(PluginCall call) {
        final Double lat = call.hasOption("lat") ? call.getDouble("lat") : null, lon = call.hasOption("lon") ? call.getDouble("lon") : null; final String kind = call.getString("kind", "button");
        new Thread(() -> { String r = SosSender.send(getContext(), kind, lat, lon); JSObject o = new JSObject(); o.put("result", r); o.put("message", SosSender.message(kind, lat, lon)); call.resolve(o); }).start();
    }
    @PluginMethod public void pendingEvents(PluginCall call) { String s = Prefs.get(getContext(), "pending"); Prefs.put(getContext(), "pending", "[]"); JSObject o = new JSObject(); try { o.put("events", new JSArray(s == null ? "[]" : s)); } catch (Exception e) { o.put("events", new JSArray()); } call.resolve(o); }
    @PluginMethod public void openBatterySettings(PluginCall call) { getContext().startActivity(new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); call.resolve(); }
}
