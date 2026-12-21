package com.safewalk.app;

import android.Manifest;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;
import android.telephony.SmsManager;
import java.util.ArrayList;
import java.util.TimeZone;
import org.json.JSONArray;
import org.json.JSONObject;

/** Sends an emergency alert from the phone itself: direct SMS (works with no mobile data) when the user allowed it, otherwise through the
 *  SafeWalk server. Status is only ever reported as the phone/server really reported it. Call from a background thread. */
public final class SosSender {
    private SosSender() {}
    public static final String ACTION_SENT = "com.safewalk.app.SMS_SENT", ACTION_DELIVERED = "com.safewalk.app.SMS_DELIVERED";

    public static String[] numbers(JSONObject journey) {
        ArrayList<String> l = new ArrayList<>(); JSONArray a = journey == null ? null : journey.optJSONArray("contacts");
        if (a != null) for (int i = 0; i < a.length(); i++) { String p = a.optJSONObject(i) == null ? "" : a.optJSONObject(i).optString("phone"); if (!p.isEmpty()) l.add(p); }
        return l.toArray(new String[0]);
    }
    public static String message(String kind, Double lat, Double lon) {
        int tz = -TimeZone.getDefault().getOffset(System.currentTimeMillis()) / 60000;
        return SosMessage.build(kind, lat, lon, System.currentTimeMillis(), tz);
    }
    /** @return "dev_pending" (handed to the phone's SMS system), "server_<status>", or "none" when nothing could be sent automatically. */
    public static String send(Context ctx, String kind, Double lat, Double lon) {
        JSONObject j = Prefs.journey(ctx); String[] nums = numbers(j), msg = {message(kind, lat, lon)}; String base = j == null ? "" : j.optString("baseUrl");
        boolean smsOk = ctx.checkSelfPermission(Manifest.permission.SEND_SMS) == PackageManager.PERMISSION_GRANTED && (j == null || j.optBoolean("directSms", true));
        if (smsOk && nums.length > 0) {
            SmsManager sm = Build.VERSION.SDK_INT >= 31 ? ctx.getSystemService(SmsManager.class) : SmsManager.getDefault();
            ArrayList<String> parts = sm.divideMessage(msg[0]);
            for (String n : nums) {
                try {
                    ArrayList<PendingIntent> sent = new ArrayList<>(), deliv = new ArrayList<>();
                    for (int i = 0; i < parts.size(); i++) { sent.add(pi(ctx, ACTION_SENT, kind, lat, lon, msg[0], nums.length, i)); deliv.add(pi(ctx, ACTION_DELIVERED, kind, lat, lon, msg[0], nums.length, i)); }
                    sm.sendMultipartTextMessage(n, null, parts, sent, deliv);
                } catch (Exception e) { report(ctx, base, kind, lat, lon, msg[0], nums.length, 0, "dev_fail"); }
            }
            return "dev_pending";
        }
        if (!base.isEmpty()) {                                                        // no SMS permission: ask the server (works only with data + an SMS service on the server)
            try { JSONObject b = new JSONObject(); b.put("kind", kind); if (lat != null) { b.put("lat", lat); b.put("lon", lon); } b.put("at", new java.text.SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'", java.util.Locale.ROOT).format(new java.util.Date())); b.put("tz", TimeZone.getDefault().getOffset(System.currentTimeMillis()) / -60000);
                int code = Reporter.post(base, "/api/sos", b); if (code >= 200 && code < 300) return "server"; } catch (Exception ignored) { }
        }
        report(ctx, base, kind, lat, lon, msg[0], nums.length, 0, "queued");           // nothing went out: record that honestly; the notification offers the SMS composer
        return "none";
    }
    private static PendingIntent pi(Context c, String action, String kind, Double lat, Double lon, String msg, int rec, int part) {
        Intent i = new Intent(c, SmsStatusReceiver.class).setAction(action).putExtra("kind", kind).putExtra("msg", msg).putExtra("rec", rec).putExtra("part", part);
        if (lat != null) { i.putExtra("lat", lat); i.putExtra("lon", lon); }
        return PendingIntent.getBroadcast(c, (action + kind + part + System.nanoTime()).hashCode(), i, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }
    public static void report(Context ctx, String base, String kind, Double lat, Double lon, String msg, int rec, int sent, String status) {
        if (base == null || base.isEmpty()) return;
        try { JSONObject b = new JSONObject(); b.put("kind", kind); b.put("status", status); b.put("recipients", rec); b.put("sent", sent); b.put("message", msg); if (lat != null) { b.put("lat", lat); b.put("lon", lon); } Reporter.postOrQueue(ctx, base, "/api/sos/report", b); } catch (Exception ignored) { }
    }
}
