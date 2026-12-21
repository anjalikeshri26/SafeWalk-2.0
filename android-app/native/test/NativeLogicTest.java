import com.safewalk.app.*;
import java.util.*;

/** Mirrors tests/js/deviation.test.js and tests/js/voice.test.js so the phone logic is held to the same behaviour as the web app. */
public class NativeLogicTest {
    static int n = 0;
    static void ok(boolean c, String msg) { if (!c) throw new AssertionError(msg); }
    static void test(String name, Runnable r) { r.run(); n++; System.out.println("ok " + name); }
    static final double LAT0 = 22.55, KX = 111320 * Math.cos(Math.toRadians(LAT0));
    static double[] P(double e, double nn) { return new double[]{LAT0 + nn / 110540, 88.35 + e / KX}; }
    static double[][] ROUTE = {P(0, 0), P(200, 0), P(400, 0), P(400, 100), P(400, 200)};
    static boolean has(DeviationMonitor.Result r, String t) { for (DeviationMonitor.Event e : r.events) if (e.type.equals(t)) return true; return false; }
    static List<Codeword.Heard> H(String... t) { List<Codeword.Heard> l = new ArrayList<>(); for (String s : t) l.add(new Codeword.Heard(s, .9f)); return l; }

    public static void main(String[] a) {
        test("jitter around the route never alerts", () -> { DeviationMonitor m = new DeviationMonitor(ROUTE, null); long t = 0; Random r = new Random(7); for (int e = 0; e < 400; e += 4) { double[] p = P(e, (r.nextDouble() - .5) * 24); DeviationMonitor.Result x = m.update(p[0], p[1], 12, t += 1000); ok(x.events.isEmpty(), "alert at " + e); } });
        test("three confirming fixes raise one deviation with the distance", () -> { DeviationMonitor m = new DeviationMonitor(ROUTE, null); double[] ok0 = P(100, 0); m.update(ok0[0], ok0[1], 8, 1000); int count = 0; double dist = 0; for (int i = 0; i < 5; i++) { double[] p = P(100, 80); DeviationMonitor.Result x = m.update(p[0], p[1], 8, 2000 + i * 1000); for (DeviationMonitor.Event e : x.events) { count++; dist = e.meters; ok(e.type.equals("deviation"), e.type); } } ok(count == 1 && Math.abs(dist - 80) <= 2, "count=" + count + " dist=" + dist); });
        test("two stray fixes are ignored", () -> { DeviationMonitor m = new DeviationMonitor(ROUTE, null); double[] g = P(60, 0), b = P(60, 90); m.update(g[0], g[1], 8, 1000); ok(m.update(b[0], b[1], 8, 2000).events.isEmpty() && m.update(b[0], b[1], 8, 3000).events.isEmpty(), "early"); m.update(g[0], g[1], 8, 4000); ok(m.update(b[0], b[1], 8, 5000).events.isEmpty(), "reset"); });
        test("poor accuracy fixes are ignored", () -> { DeviationMonitor m = new DeviationMonitor(ROUTE, null); double[] p = P(100, 300); for (int i = 0; i < 10; i++) ok("poor_accuracy".equals(m.update(p[0], p[1], 120, 1000 + i * 1000).ignored), "not ignored"); });
        test("cooldown, escalation, hysteresis, intentional", () -> {
            DeviationMonitor m = new DeviationMonitor(ROUTE, null); long t = 1000; double[] g = P(100, 0), f = P(100, 80); m.update(g[0], g[1], 8, t);
            int dev = 0; for (int i = 0; i < 3; i++) if (has(m.update(f[0], f[1], 8, t += 1000), "deviation")) dev++; ok(dev == 1, "first");
            for (int i = 0; i < 20; i++) ok(m.update(f[0], f[1], 8, t += 1000).events.isEmpty(), "spam in cooldown");
            double[] far = P(100, 200); t += 20000; ok(has(m.update(far[0], far[1], 8, t), "deviation_worse"), "escalate");
            t += 70000; ok(has(m.update(far[0], far[1], 8, t), "deviation_repeat"), "repeat");
            double[] near = P(100, 35); for (int i = 0; i < 5; i++) ok(!has(m.update(near[0], near[1], 8, t += 1000), "back_on_route"), "inside limit but not clearly back");
            boolean back = false; double[] on = P(100, 5); for (int i = 0; i < 3; i++) back |= has(m.update(on[0], on[1], 8, t += 1000), "back_on_route"); ok(back, "back");
            for (int i = 0; i < 3; i++) m.update(f[0], f[1], 8, t += 1000); m.acknowledgeIntentional(t); boolean any = false; for (int i = 0; i < 20; i++) any |= !m.update(f[0], f[1], 8, t += 1000).events.isEmpty(); ok(!any, "suppressed");
        });
        test("unsafe stretch ahead then now, once each", () -> { double[][] prof = {{200, 80}, {200, 25}, {100, 70}, {100, 70}}; DeviationMonitor m = new DeviationMonitor(ROUTE, null); m.setRoute(ROUTE, prof); int ahead = 0, now = 0, meters = 0; for (int e = 0; e <= 380; e += 10) { double[] p = P(e, 0); for (DeviationMonitor.Event ev : m.update(p[0], p[1], 8, e * 1000L).events) { if (ev.type.equals("unsafe_ahead")) { ahead++; meters = ev.meters; } if (ev.type.equals("unsafe_now")) now++; } } ok(ahead == 1 && now == 1 && meters <= 150 && meters >= 100, "ahead=" + ahead + " now=" + now + " m=" + meters); });
        test("codeword: exact, spacing and variants trigger", () -> { ok(Codeword.hit(H("Bluebird"), "bluebird", null, true), "exact"); ok(Codeword.hit(H("blue bird"), "bluebird", null, true), "space"); ok(Codeword.hit(H("blue bert"), "bluebird", Arrays.asList("blue bert"), true), "variant"); ok(Codeword.hit(H("Golden Lantern"), "golden lantern", null, true), "two words"); });
        test("codeword: anti-false-trigger rules", () -> {
            ok(!Codeword.hit(H("good morning everyone"), "bluebird", null, true), "chat");
            ok(!Codeword.hit(H("I saw a bluebird in the park yesterday near the lake"), "bluebird", null, true), "long sentence");
            ok(!Codeword.hit(Arrays.asList(new Codeword.Heard("bluebird", .2f)), "bluebird", null, true), "low confidence");
            ok(Codeword.hit(Arrays.asList(new Codeword.Heard("bluebird", 0f)), "bluebird", null, true), "confidence 0 = unknown");
            ok(!Codeword.hit(H("blue bud"), "bluebird", null, true), "two edits"); ok(!Codeword.hit(H("moan"), "moon", null, true), "short phrase never fuzzy"); ok(Codeword.hit(H("bluebirt"), "bluebird", null, true), "one slip, long word"); ok(!Codeword.hit(H("bluebirt"), "bluebird", null, false), "fuzzy off");
        });
        test("codeword normalisation handles Hindi/Bengali and punctuation", () -> { ok(Codeword.norm("  Blue-Bird!! ").equals("bluebird"), "punct"); ok(Codeword.norm("नीला पक्षी").equals("नीला पक्षी"), "hindi"); ok(Codeword.norm("নীল পাখি").equals("নীল পাখি"), "bengali"); });
        test("SOS message wording matches the server exactly", () -> {
            long t = 1764669600000L; // 2025-12-02T10:00:00Z
            ok(SosMessage.build("codeword", 22.5535, 88.3525, t, -330).equals("EMERGENCY! I need help. My SafeWalk emergency codeword has been activated. My latest available location is: https://maps.google.com/?q=22.55350,88.35250. Time: 02 Dec 2025, 15:30 (local time). Please contact me immediately."), "codeword");
            ok(SosMessage.build("button", null, null, t, 0).equals("SafeWalk SOS: I need immediate help. My current location is (location unavailable). My emergency was triggered at 02 Dec 2025, 10:00 (local time)."), "button");
            ok(SosMessage.build("location", 22.5, 88.3, t, -330).startsWith("SafeWalk: I'm sharing my location with you: https://maps.google.com/?q=22.50000,88.30000. Sent at 02 Dec 2025, 15:30"), "location");
        });
        System.out.println(n + " native logic tests passed");
    }
}
