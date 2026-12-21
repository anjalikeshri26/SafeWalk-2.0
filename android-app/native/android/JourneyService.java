package com.safewalk.app;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.location.Location;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import android.speech.tts.TextToSpeech;
import androidx.annotation.Nullable;
import androidx.core.app.NotificationCompat;
import androidx.core.app.ServiceCompat;
import com.google.android.gms.location.FusedLocationProviderClient;
import com.google.android.gms.location.LocationCallback;
import com.google.android.gms.location.LocationRequest;
import com.google.android.gms.location.LocationResult;
import com.google.android.gms.location.LocationServices;
import com.google.android.gms.location.Priority;
import java.util.ArrayList;
import java.util.Locale;
import org.json.JSONArray;
import org.json.JSONObject;

/** Foreground service for an active walk. Keeps following GPS with the screen off, raises route-deviation / unsafe-area warnings (sound, speech,
 *  notification), optionally listens for the emergency codeword, and runs the SOS countdown + send. Started only while the app is visible
 *  (Android 12+ forbids starting it from the background). Warnings are skipped while the SafeWalk screen is visible: the web page shows them. */
public class JourneyService extends Service {
    public static final String ACTION_START = "com.safewalk.app.START", ACTION_STOP = "com.safewalk.app.STOP", ACTION_SOS_CANCEL = "com.safewalk.app.SOS_CANCEL", ACTION_SOS_NOW = "com.safewalk.app.SOS_NOW", ACTION_SOS_TEST = "com.safewalk.app.SOS";
    private static final String CH_ON = "safewalk_ongoing", CH_ALERT = "safewalk_alerts", CH_SOS = "safewalk_sos";
    private static final int ID_ON = 1, ID_ALERT = 2, ID_SOS = 3;
    private final Handler h = new Handler(Looper.getMainLooper());
    private JSONObject cfg; private DeviationMonitor mon; private FusedLocationProviderClient fused; private LocationCallback locCb; private Location last;
    private TextToSpeech tts; private boolean ttsReady; private SpeechRecognizer sr; private boolean listening; private long lastHit = 0, stillSince = 0; private final ArrayList<Long> restarts = new ArrayList<>();
    private Runnable countdown; private boolean sosActive; private boolean highPower = true;

    @Nullable @Override public IBinder onBind(Intent i) { return null; }
    @Override public void onCreate() {
        super.onCreate(); NotificationManager nm = getSystemService(NotificationManager.class);
        if (Build.VERSION.SDK_INT >= 26) {
            nm.createNotificationChannel(new NotificationChannel(CH_ON, "Journey monitoring", NotificationManager.IMPORTANCE_LOW));
            nm.createNotificationChannel(new NotificationChannel(CH_ALERT, "Safety warnings", NotificationManager.IMPORTANCE_HIGH));
            nm.createNotificationChannel(new NotificationChannel(CH_SOS, "SOS", NotificationManager.IMPORTANCE_HIGH));
        }
        tts = new TextToSpeech(this, st -> ttsReady = st == TextToSpeech.SUCCESS);
    }
    @Override public int onStartCommand(Intent in, int flags, int startId) {
        String a = in == null ? ACTION_START : in.getAction();           // null intent = the system restarted us after the process was killed
        if (ACTION_STOP.equals(a)) { shutdown(); return START_NOT_STICKY; }
        if (ACTION_SOS_CANCEL.equals(a)) { cancelSos(); return START_STICKY; }
        if (ACTION_SOS_NOW.equals(a)) { if (countdown != null) h.removeCallbacks(countdown); sendSos("button"); return START_STICKY; }
        if (ACTION_SOS_TEST.equals(a)) { startSos("button"); return START_STICKY; }
        cfg = Prefs.journey(this); if (cfg == null) { stopSelf(); return START_NOT_STICKY; }
        begin(); return START_STICKY;
    }
    private void begin() {
        try {
            JSONArray r = cfg.getJSONArray("route"); double[][] route = new double[r.length()][2]; for (int i = 0; i < r.length(); i++) { route[i][0] = r.getJSONArray(i).getDouble(0); route[i][1] = r.getJSONArray(i).getDouble(1); }
            DeviationMonitor.Config c = new DeviationMonitor.Config(); c.thresholdM = cfg.optDouble("thresholdM", 40); c.confirmFixes = cfg.optInt("confirmFixes", 3); c.cooldownS = cfg.optInt("cooldownS", 60);
            mon = new DeviationMonitor(route, c); JSONArray pr = cfg.optJSONArray("profile");
            if (pr != null) { double[][] p = new double[pr.length()][2]; for (int i = 0; i < pr.length(); i++) { p[i][0] = pr.getJSONArray(i).getDouble(0); p[i][1] = pr.getJSONArray(i).getDouble(1); } mon.setRoute(route, p); }
        } catch (Exception e) { stopSelf(); return; }
        boolean mic = codewordWanted();
        int type = ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION | (mic ? ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE : 0);
        ServiceCompat.startForeground(this, ID_ON, ongoing(mic), type);
        AppState.serviceRunning = true; startLocation(); if (mic) h.post(this::startListening);
    }
    private Notification ongoing(boolean mic) {
        PendingIntent stop = PendingIntent.getBroadcast(this, 1, new Intent(this, ActionReceiver.class).setAction(ACTION_STOP), PendingIntent.FLAG_IMMUTABLE);
        PendingIntent open = PendingIntent.getActivity(this, 0, getPackageManager().getLaunchIntentForPackage(getPackageName()), PendingIntent.FLAG_IMMUTABLE);
        return new NotificationCompat.Builder(this, CH_ON).setSmallIcon(android.R.drawable.ic_menu_mylocation).setContentTitle("SafeWalk is monitoring your journey")
            .setContentText(mic ? "Following your route · listening for your codeword" : "Following your route").setOngoing(true).setContentIntent(open).addAction(0, "Stop", stop).setCategory(NotificationCompat.CATEGORY_SERVICE).build();
    }
    private void startLocation() {
        if (checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED) { shutdown(); return; }
        fused = LocationServices.getFusedLocationProviderClient(this);
        locCb = new LocationCallback() { @Override public void onLocationResult(LocationResult r) { for (Location l : r.getLocations()) onFix(l); } };
        request(true);
    }
    private void request(boolean high) {                                   // battery-conscious: relax the GPS when you have stopped moving
        highPower = high;
        LocationRequest rq = new LocationRequest.Builder(high ? Priority.PRIORITY_HIGH_ACCURACY : Priority.PRIORITY_BALANCED_POWER_ACCURACY, high ? 4000 : 12000).setMinUpdateIntervalMillis(high ? 2000 : 6000).build();
        try { fused.removeLocationUpdates(locCb); fused.requestLocationUpdates(rq, locCb, Looper.getMainLooper()); } catch (SecurityException e) { shutdown(); }
    }
    private void onFix(Location l) {
        last = l; long now = System.currentTimeMillis();
        if (l.hasSpeed() && l.getSpeed() < .3f) { if (stillSince == 0) stillSince = now; if (highPower && now - stillSince > 90000) request(false); } else { stillSince = 0; if (!highPower) request(true); }
        if (mon == null) return;
        DeviationMonitor.Result res = mon.update(l.getLatitude(), l.getLongitude(), l.hasAccuracy() ? l.getAccuracy() : 10, now);
        for (DeviationMonitor.Event e : res.events) alert(e);
    }
    private String lang() { String l = cfg == null ? "en" : cfg.optString("lang", "en"); return l.equals("hi") || l.equals("bn") ? l : "en"; }
    private void alert(DeviationMonitor.Event e) {
        String l = lang(), text, ev = "unsafe_zone", title = "SafeWalk";
        switch (e.type) {
            case "deviation": case "deviation_repeat": case "deviation_worse": ev = "deviation";
                text = l.equals("hi") ? "आप अपने तय रास्ते से हट गए हैं। आप रास्ते से " + e.meters + " मीटर दूर हैं।" : l.equals("bn") ? "আপনি আপনার নির্ধারিত পথ থেকে সরে গেছেন। পথ থেকে " + e.meters + " মিটার দূরে।" : "You have moved away from your planned route. You are " + e.meters + " metres from it."; break;
            case "unsafe_ahead": text = l.equals("hi") ? "आप कम सुरक्षा स्कोर वाले क्षेत्र के पास पहुँच रहे हैं। सतर्क रहें।" : l.equals("bn") ? "আপনি কম নিরাপত্তা স্কোরের এলাকার কাছে যাচ্ছেন। সতর্ক থাকুন।" : "You are approaching an area with a low safety score. Please be alert."; break;
            case "unsafe_now": text = l.equals("hi") ? "आप कम सुरक्षा स्कोर वाले क्षेत्र में हैं। सतर्क रहें।" : l.equals("bn") ? "আপনি কম নিরাপত্তা স্কোরের এলাকায় আছেন। সতর্ক থাকুন।" : "You are in an area with a low safety score. Stay alert."; break;
            default: return;                                                // back_on_route / gps_weak need no alarm
        }
        Prefs.addPending(this, e.type, text);
        if (AppState.foreground) return;                                    // the visible page is already alerting
        getSystemService(NotificationManager.class).notify(ID_ALERT, new NotificationCompat.Builder(this, CH_ALERT).setSmallIcon(android.R.drawable.ic_dialog_alert).setContentTitle(title).setContentText(text).setStyle(new NotificationCompat.BigTextStyle().bigText(text))
            .setPriority(NotificationCompat.PRIORITY_MAX).setCategory(NotificationCompat.CATEGORY_ALARM).setAutoCancel(true).setVibrate(new long[]{0, 300, 150, 300})
            .setContentIntent(PendingIntent.getActivity(this, 2, getPackageManager().getLaunchIntentForPackage(getPackageName()), PendingIntent.FLAG_IMMUTABLE)).build());
        Sounds.play(this, ev, (float) cfg.optDouble("warnVolume", 1.0));
        if (ttsReady && cfg.optBoolean("voice", true)) { tts.setLanguage(new Locale(l.equals("en") ? "en" : l, "IN")); tts.speak(text, TextToSpeech.QUEUE_FLUSH, null, "sw"); }
    }

    // ---------- codeword (Android speech recogniser; needs RECORD_AUDIO and the user's consent) ----------
    private boolean codewordWanted() {
        JSONObject cw = cfg == null ? null : cfg.optJSONObject("codeword");
        return cw != null && cw.optBoolean("enabled") && cw.optBoolean("consent") && checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED && SpeechRecognizer.isRecognitionAvailable(this);
    }
    private void startListening() {
        if (!codewordWanted() || sr != null) return;
        sr = SpeechRecognizer.createSpeechRecognizer(this);
        sr.setRecognitionListener(new RecognitionListener() {
            @Override public void onResults(Bundle b) {
                ArrayList<String> t = b.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION); float[] cs = b.getFloatArray(SpeechRecognizer.CONFIDENCE_SCORES); ArrayList<Codeword.Heard> hs = new ArrayList<>();
                if (t != null) for (int i = 0; i < t.size(); i++) hs.add(new Codeword.Heard(t.get(i), cs != null && i < cs.length ? cs[i] : 0f));
                try {
                    JSONObject cw = cfg.getJSONObject("codeword"); ArrayList<String> vars = new ArrayList<>(); JSONArray va = cw.optJSONArray("variants"); if (va != null) for (int i = 0; i < va.length(); i++) vars.add(va.getString(i));
                    if (Codeword.hit(hs, cw.getString("phrase"), vars, true) && System.currentTimeMillis() - lastHit > 20000) { lastHit = System.currentTimeMillis(); startSos("codeword"); }
                } catch (Exception ignored) { }
                again(300);
            }
            @Override public void onError(int err) { again(err == SpeechRecognizer.ERROR_RECOGNIZER_BUSY ? 1500 : 400); }
            @Override public void onReadyForSpeech(Bundle b) { } @Override public void onBeginningOfSpeech() { } @Override public void onRmsChanged(float v) { } @Override public void onBufferReceived(byte[] b) { }
            @Override public void onEndOfSpeech() { } @Override public void onPartialResults(Bundle b) { } @Override public void onEvent(int t, Bundle b) { }
        });
        listen();
    }
    private void listen() {
        if (sr == null) return; Intent i = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            .putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 3).putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true).putExtra(RecognizerIntent.EXTRA_LANGUAGE, lang().equals("en") ? "en-IN" : lang() + "-IN");
        try { sr.startListening(i); listening = true; } catch (Exception e) { listening = false; }
    }
    private void again(long delay) {                                      // the recogniser stops after every phrase: restart, but never in a tight loop
        long now = System.currentTimeMillis(); restarts.removeIf(t -> now - t > 60000); restarts.add(now);
        if (restarts.size() > 40) { stopListening(); Prefs.addPending(this, "codeword", "Codeword listening stopped: the speech service kept ending"); return; }
        h.postDelayed(() -> { if (sr != null) { try { sr.cancel(); } catch (Exception ignored) { } listen(); } }, delay);
    }
    private void stopListening() { if (sr != null) { try { sr.cancel(); sr.destroy(); } catch (Exception ignored) { } sr = null; } listening = false; }

    // ---------- SOS ----------
    private void startSos(String source) {
        if (sosActive) return; sosActive = true; Sounds.play(this, "emergency", (float) cfg.optDouble("emergencyVolume", 1.0));
        JSONObject cw = cfg.optJSONObject("codeword"); boolean immediate = "codeword".equals(source) && cw != null && "immediate".equals(cw.optString("mode"));
        final int[] left = {immediate ? 0 : Math.max(0, Math.min(30, cfg.optInt("sosCancel", 5)))};
        if (left[0] == 0) { sendSos(source); return; }
        countdown = new Runnable() { @Override public void run() { if (left[0] <= 0) { sendSos(source); return; } sosNote("SOS in " + left[0] + " seconds", "Tap Cancel if you are safe.", true); left[0]--; h.postDelayed(this, 1000); } };
        h.post(countdown);
    }
    private void cancelSos() { if (countdown != null) h.removeCallbacks(countdown); Sounds.stop(); sosActive = false; sosNote("SOS cancelled", "Nothing was sent.", false); h.postDelayed(() -> getSystemService(NotificationManager.class).cancel(ID_SOS), 4000); }
    private void sendSos(String source) {
        sosNote("Sending SOS…", "Getting your location and alerting your contacts.", false);
        new Thread(() -> {
            Double la = last == null ? null : last.getLatitude(), lo = last == null ? null : last.getLongitude();
            String r = SosSender.send(this, source, la, lo);
            String text = r.equals("dev_pending") ? "Handed to your phone's SMS for your contacts. The real result (sent / delivered / failed) is recorded in SOS history." : r.equals("server") ? "Sent through SafeWalk's server." : "NOT sent automatically. Tap to open your SMS app with the message ready, or call 112.";
            PendingIntent sms = PendingIntent.getActivity(this, 5, new Intent(Intent.ACTION_SENDTO, Uri.parse("smsto:" + String.join(";", SosSender.numbers(cfg)))).putExtra("sms_body", SosSender.message(source, la, lo)), PendingIntent.FLAG_IMMUTABLE);
            PendingIntent call = PendingIntent.getActivity(this, 6, new Intent(Intent.ACTION_DIAL, Uri.parse("tel:112")), PendingIntent.FLAG_IMMUTABLE);
            getSystemService(NotificationManager.class).notify(ID_SOS, new NotificationCompat.Builder(this, CH_SOS).setSmallIcon(android.R.drawable.ic_dialog_alert).setContentTitle(r.equals("none") ? "SOS not sent" : "SOS activated").setContentText(text).setStyle(new NotificationCompat.BigTextStyle().bigText(text))
                .setPriority(NotificationCompat.PRIORITY_MAX).setContentIntent(sms).addAction(0, "Open SMS", sms).addAction(0, "Call 112", call).build());
            Prefs.addPending(this, "sos", text); h.post(() -> { sosActive = false; Sounds.stop(); });
        }).start();
    }
    private void sosNote(String t, String x, boolean actions) {
        NotificationCompat.Builder b = new NotificationCompat.Builder(this, CH_SOS).setSmallIcon(android.R.drawable.ic_dialog_alert).setContentTitle(t).setContentText(x).setPriority(NotificationCompat.PRIORITY_MAX).setOnlyAlertOnce(true).setOngoing(actions);
        if (actions) { b.addAction(0, "Cancel", PendingIntent.getBroadcast(this, 3, new Intent(this, ActionReceiver.class).setAction(ACTION_SOS_CANCEL), PendingIntent.FLAG_IMMUTABLE)); b.addAction(0, "Send now", PendingIntent.getBroadcast(this, 4, new Intent(this, ActionReceiver.class).setAction(ACTION_SOS_NOW), PendingIntent.FLAG_IMMUTABLE)); }
        getSystemService(NotificationManager.class).notify(ID_SOS, b.build());
    }
    private void shutdown() {
        AppState.serviceRunning = false; stopListening(); Sounds.stop(); if (countdown != null) h.removeCallbacks(countdown);
        try { if (fused != null && locCb != null) fused.removeLocationUpdates(locCb); } catch (Exception ignored) { }
        stopForeground(STOP_FOREGROUND_REMOVE); stopSelf();
    }
    @Override public void onDestroy() { AppState.serviceRunning = false; stopListening(); if (tts != null) tts.shutdown(); super.onDestroy(); }
}
