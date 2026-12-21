package com.safewalk.app;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

/** Route-deviation + unsafe-stretch detection. A line-by-line port of static/js/deviation.js (same thresholds, same state machine),
 *  so the phone behaves like the web app. Pure Java: no Android classes, unit-tested on a desktop JVM. */
public class DeviationMonitor {
    public static class Config {
        public double thresholdM = 40, clearFactor = .6, worseByM = 60, aheadM = 150, maxAccuracyM = 50;
        public int confirmFixes = 3, cooldownS = 60, suppressS = 300, weakGpsS = 45, lowScore = 40;
    }
    public static class Event {
        public final String type; public final int meters, score;
        Event(String type, int meters, int score) { this.type = type; this.meters = meters; this.score = score; }
    }
    public static class Result {
        public final List<Event> events = new ArrayList<>(); public String state = "on", ignored = null; public double distance, progress, remaining;
    }

    private double[][] pts; private double[] cum; private int segs; private final Config c; private double[][] profile = new double[0][];
    private String mode = "on"; private int off = 0, back = 0, idx = 0; private double along = 0, lastAlertD = 0, lastD = 0;
    private long lastAlertT = 0, suppressUntil = 0, lastGoodT = -1; private boolean weakWarned = false, inLow = false;
    private final Set<Integer> warnedLow = new HashSet<>(), warnedNow = new HashSet<>();

    public DeviationMonitor(double[][] route, Config cfg) { c = cfg == null ? new Config() : cfg; setRoute(route, null); }

    public void setRoute(double[][] route, double[][] prof) {
        pts = route; if (prof != null) profile = prof; segs = pts.length - 1; cum = new double[pts.length];
        for (int i = 1; i < pts.length; i++) cum[i] = cum[i - 1] + hav(pts[i - 1], pts[i]);
        mode = "on"; off = back = idx = 0; along = 0; suppressUntil = 0; inLow = false; warnedLow.clear(); warnedNow.clear();
    }
    public void acknowledgeIntentional(long t) { suppressUntil = t + c.suppressS * 1000L; mode = "on"; off = 0; }

    static double hav(double[] a, double[] b) {
        double p = Math.PI / 180, x = Math.pow(Math.sin((b[0] - a[0]) * p / 2), 2) + Math.cos(a[0] * p) * Math.cos(b[0] * p) * Math.pow(Math.sin((b[1] - a[1]) * p / 2), 2);
        return 12742000 * Math.asin(Math.sqrt(x));
    }
    /** returns {distanceMetres, t along the segment 0..1} */
    static double[] toSeg(double[] p, double[] a, double[] b) {
        double kx = 111320 * Math.cos(Math.toRadians(p[0])), ky = 110540, ax = (a[1] - p[1]) * kx, ay = (a[0] - p[0]) * ky, bx = (b[1] - p[1]) * kx, by = (b[0] - p[0]) * ky;
        double dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy, t = l2 == 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l2));
        return new double[]{Math.hypot(ax + t * dx, ay + t * dy), t};
    }
    private double[] scan(double[] p, int from, int to) {          // {dist, seg, t}
        double[] best = null;
        for (int i = Math.max(0, from); i <= Math.min(segs - 1, to); i++) { double[] r = toSeg(p, pts[i], pts[i + 1]); if (best == null || r[0] < best[0]) best = new double[]{r[0], i, r[1]}; }
        return best;
    }
    private double[] locate(double[] p) {                          // {dist, along, seg}
        double[] best = scan(p, idx - 4, idx + 60);
        if (best == null || best[0] > c.thresholdM * 2) { double[] g = scan(p, 0, segs - 1); if (g != null && (best == null || g[0] < best[0] - 5)) best = g; }
        if (best == null) return new double[]{Double.POSITIVE_INFINITY, 0, 0};
        int i = (int) best[1]; return new double[]{best[0], cum[i] + best[2] * (cum[i + 1] - cum[i]), i};
    }
    private boolean low(int i) { return i >= 0 && i < profile.length && profile[i][1] < c.lowScore; }

    public Result update(double lat, double lon, double accuracy, long t) {
        Result res = new Result();
        if (accuracy > c.maxAccuracyM) {                            // a poor fix says nothing reliable about where the user is
            if (lastGoodT >= 0 && !weakWarned && t - lastGoodT > c.weakGpsS * 1000L) { weakWarned = true; res.events.add(new Event("gps_weak", 0, 0)); }
            res.ignored = "poor_accuracy"; res.state = mode; res.distance = lastD; res.progress = along; res.remaining = cum[cum.length - 1] - along; return res;
        }
        lastGoodT = t; weakWarned = false;
        double[] loc = locate(new double[]{lat, lon}); double d = loc[0], limit = c.thresholdM + Math.min(accuracy, 30); lastD = d;
        if (d <= limit) { idx = (int) loc[2]; along = loc[1]; }
        if (t < suppressUntil) { /* user said it was intentional */ }
        else if (mode.equals("on")) {
            off = d > limit ? off + 1 : 0;
            if (off >= c.confirmFixes) { mode = "off"; back = 0; lastAlertT = t; lastAlertD = d; res.events.add(new Event("deviation", (int) Math.round(d), 0)); }
        } else {
            boolean clear = d < c.thresholdM * c.clearFactor; back = clear ? back + 1 : 0;       // hysteresis: must be clearly back
            if (back >= c.confirmFixes) { mode = "on"; off = 0; res.events.add(new Event("back_on_route", 0, 0)); }
            else if (d > lastAlertD + c.worseByM && t - lastAlertT >= c.cooldownS * 500L) { lastAlertT = t; lastAlertD = d; res.events.add(new Event("deviation_worse", (int) Math.round(d), 0)); }
            else if (d > limit && t - lastAlertT >= c.cooldownS * 1000L) { lastAlertT = t; lastAlertD = Math.max(lastAlertD, d); res.events.add(new Event("deviation_repeat", (int) Math.round(d), 0)); }
        }
        if (mode.equals("on") && d <= limit && profile.length > 0) lookahead(res, loc[1]);
        res.state = mode; res.distance = d; res.progress = along; res.remaining = cum[cum.length - 1] - along; return res;
    }
    private void lookahead(Result res, double alongM) {
        int cur = Math.min(Math.max(idx, 0), profile.length - 1);
        if (low(cur) && !inLow && !warnedNow.contains(cur)) { inLow = true; warnedNow.add(cur); res.events.add(new Event("unsafe_now", 0, (int) profile[cur][1])); }
        else if (!low(cur)) inLow = false;
        if (!low(cur)) for (int i = cur + 1; i < profile.length && cum[i] - alongM <= c.aheadM; i++) {
            if (low(i) && !low(i - 1)) { if (!warnedLow.contains(i)) { warnedLow.add(i); res.events.add(new Event("unsafe_ahead", (int) Math.max(0, Math.round(cum[i] - alongM)), (int) profile[i][1])); } break; }
        }
    }
}
