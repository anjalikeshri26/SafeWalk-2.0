package com.safewalk.app;

import android.content.Context;
import androidx.annotation.NonNull;
import androidx.work.Constraints;
import androidx.work.NetworkType;
import androidx.work.OneTimeWorkRequest;
import androidx.work.WorkManager;
import androidx.work.Worker;
import androidx.work.WorkerParameters;
import org.json.JSONArray;
import org.json.JSONObject;

/** Sends alert reports that could not be delivered earlier, as soon as the phone has a network connection again. */
public class QueueWorker extends Worker {
    public QueueWorker(@NonNull Context c, @NonNull WorkerParameters p) { super(c, p); }
    static void schedule(Context c) {
        WorkManager.getInstance(c).enqueue(new OneTimeWorkRequest.Builder(QueueWorker.class).setConstraints(new Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build()).build());
    }
    @NonNull @Override public Result doWork() {
        try {
            String raw = Prefs.get(getApplicationContext(), "queue"); if (raw == null) return Result.success();
            JSONArray q = new JSONArray(raw), keep = new JSONArray();
            for (int i = 0; i < q.length(); i++) { JSONObject o = q.getJSONObject(i); int code = Reporter.post(o.getString("base"), o.getString("path"), o.getJSONObject("body")); if (code == -1 || code >= 500) keep.put(o); }
            Prefs.put(getApplicationContext(), "queue", keep.toString());
            return keep.length() == 0 ? Result.success() : Result.retry();
        } catch (Exception e) { return Result.retry(); }
    }
}
