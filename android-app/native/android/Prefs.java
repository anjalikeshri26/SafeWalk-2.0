package com.safewalk.app;

import android.content.Context;
import android.content.SharedPreferences;
import org.json.JSONArray;
import org.json.JSONObject;

/** Small persistent store so the service can restart itself (after the process is killed) and keep working without the web page. */
public final class Prefs {
    private Prefs() {}
    static SharedPreferences sp(Context c) { return c.getSharedPreferences("safewalk", Context.MODE_PRIVATE); }
    static void put(Context c, String k, String v) { sp(c).edit().putString(k, v).apply(); }
    static String get(Context c, String k) { return sp(c).getString(k, null); }
    static JSONObject journey(Context c) { try { String s = get(c, "journey"); return s == null ? null : new JSONObject(s); } catch (Exception e) { return null; } }
    static void addPending(Context c, String type, String text) {              // events that happened while the web page was not visible
        try { JSONArray a = new JSONArray(get(c, "pending") == null ? "[]" : get(c, "pending")); JSONObject o = new JSONObject(); o.put("type", type); o.put("text", text); o.put("at", System.currentTimeMillis()); a.put(o);
            JSONArray cut = new JSONArray(); for (int i = Math.max(0, a.length() - 50); i < a.length(); i++) cut.put(a.get(i)); put(c, "pending", cut.toString()); } catch (Exception ignored) { }
    }
}
