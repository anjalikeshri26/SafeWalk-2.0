package com.safewalk.app;

import android.content.Context;
import android.webkit.CookieManager;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import org.json.JSONArray;
import org.json.JSONObject;

/** Talks to the SafeWalk server using the signed-in session cookie of the WebView. Failed posts are kept and retried by WorkManager. */
public final class Reporter {
    private Reporter() {}
    /** Blocking: call from a background thread. Returns the HTTP status or -1 when the network is unreachable. */
    public static int post(String base, String path, JSONObject body) {
        HttpURLConnection c = null;
        try {
            c = (HttpURLConnection) new URL(base + path).openConnection(); c.setConnectTimeout(8000); c.setReadTimeout(12000); c.setRequestMethod("POST"); c.setDoOutput(true);
            c.setRequestProperty("Content-Type", "application/json"); c.setRequestProperty("X-SafeWalk", "1"); c.setRequestProperty("Origin", base);
            String cookie = CookieManager.getInstance().getCookie(base); if (cookie != null) c.setRequestProperty("Cookie", cookie);
            try (OutputStream o = c.getOutputStream()) { o.write(body.toString().getBytes(StandardCharsets.UTF_8)); }
            return c.getResponseCode();
        } catch (Exception e) { return -1; } finally { if (c != null) c.disconnect(); }
    }
    /** Post now; if it cannot be delivered, store it and let the worker retry when the network is back. */
    public static void postOrQueue(Context ctx, String base, String path, JSONObject body) {
        int code = post(base, path, body);
        if (code >= 200 && code < 300) return;
        if (code >= 400 && code < 500) return;                                  // rejected (e.g. signed out): retrying will not help
        try { JSONArray q = new JSONArray(Prefs.get(ctx, "queue") == null ? "[]" : Prefs.get(ctx, "queue")); JSONObject o = new JSONObject(); o.put("base", base); o.put("path", path); o.put("body", body); q.put(o); Prefs.put(ctx, "queue", q.toString()); } catch (Exception ignored) { }
        QueueWorker.schedule(ctx);
    }
}
