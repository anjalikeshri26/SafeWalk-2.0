package com.safewalk.app;

import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;

/** The exact emergency wording (kept identical to sos_text() on the server). tzOffsetMinutes follows JavaScript's getTimezoneOffset():
 *  minutes BEHIND UTC (India = -330). */
public class SosMessage {
    public static String build(String kind, Double lat, Double lon, long whenMs, int tzOffsetMinutes) {
        String link = lat != null && lon != null ? String.format(Locale.ROOT, "https://maps.google.com/?q=%.5f,%.5f", lat, lon) : "(location unavailable)";
        SimpleDateFormat f = new SimpleDateFormat("dd MMM yyyy, HH:mm", Locale.ENGLISH); f.setTimeZone(TimeZone.getTimeZone("GMT")); String when = f.format(new Date(whenMs - tzOffsetMinutes * 60000L)) + " (local time)";
        switch (kind) {
            case "codeword": return "EMERGENCY! I need help. My SafeWalk emergency codeword has been activated. My latest available location is: " + link + ". Time: " + when + ". Please contact me immediately.";
            case "location": return "SafeWalk: I'm sharing my location with you: " + link + ". Sent at " + when + ".";
            default: String m = "SafeWalk SOS: I need immediate help. My current location is " + link + ". My emergency was triggered at " + when + "."; return kind.equals("assistant") ? m + " I asked SafeWalk's voice assistant to alert you." : m;
        }
    }
}
