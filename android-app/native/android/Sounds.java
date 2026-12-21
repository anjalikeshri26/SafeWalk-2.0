package com.safewalk.app;

import android.content.Context;
import android.media.AudioAttributes;
import android.media.MediaPlayer;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import java.io.File;

/** Plays the user's own warning sound (saved by the web app) or the phone's default alarm/notification sound. */
public final class Sounds {
    private Sounds() {}
    private static MediaPlayer mp;
    public static File file(Context c, String event) { return new File(c.getFilesDir(), "sound_" + event); }
    public static synchronized void play(Context c, String event, float volume) {
        stop();
        try {
            mp = new MediaPlayer(); mp.setAudioAttributes(new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build());
            File f = file(c, event);
            if (f.exists()) mp.setDataSource(f.getAbsolutePath()); else { Uri u = RingtoneManager.getDefaultUri(event.equals("emergency") ? RingtoneManager.TYPE_ALARM : RingtoneManager.TYPE_NOTIFICATION); mp.setDataSource(c, u); }
            mp.setVolume(volume, volume); mp.setOnCompletionListener(m -> stop()); mp.prepare(); mp.start();
            new Handler(Looper.getMainLooper()).postDelayed(Sounds::stop, 6000);                    // never ring forever
        } catch (Exception e) { stop(); }
    }
    public static synchronized void stop() { if (mp != null) { try { mp.stop(); } catch (Exception ignored) { } mp.release(); mp = null; } }
}
