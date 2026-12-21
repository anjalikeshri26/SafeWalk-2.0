package com.safewalk.app;

import android.app.Activity;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import org.json.JSONObject;

/** Receives the phone's real result for each SMS: handed to the network (sent), failed, and the delivery receipt. */
public class SmsStatusReceiver extends BroadcastReceiver {
    @Override public void onReceive(Context ctx, Intent i) {
        final PendingResult pr = goAsync(); final int code = getResultCode(); final String act = i.getAction(), kind = i.getStringExtra("kind"), msg = i.getStringExtra("msg"); final int rec = i.getIntExtra("rec", 1), part = i.getIntExtra("part", 0);
        final Double lat = i.hasExtra("lat") ? i.getDoubleExtra("lat", 0) : null, lon = i.hasExtra("lon") ? i.getDoubleExtra("lon", 0) : null;
        new Thread(() -> {
            try {
                if (part != 0) return;                                                // report once per recipient, not once per message part
                JSONObject j = Prefs.journey(ctx); String base = j == null ? "" : j.optString("baseUrl"); boolean ok = code == Activity.RESULT_OK;
                String status = SosSender.ACTION_DELIVERED.equals(act) ? (ok ? "delivered" : "dev_fail") : (ok ? "dev_sent" : "dev_fail");
                if (!(SosSender.ACTION_DELIVERED.equals(act) && !ok)) SosSender.report(ctx, base, kind == null ? "button" : kind, lat, lon, msg == null ? "" : msg, rec, ok ? 1 : 0, status);
                Prefs.addPending(ctx, "sms", "SMS " + status);
            } finally { pr.finish(); }
        }).start();
    }
}
