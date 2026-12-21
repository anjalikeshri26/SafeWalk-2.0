package com.safewalk.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Buttons on the notifications (Stop journey, Cancel SOS, Send SOS now) are forwarded to the running service. */
public class ActionReceiver extends BroadcastReceiver {
    @Override public void onReceive(Context ctx, Intent i) { ctx.startService(new Intent(ctx, JourneyService.class).setAction(i.getAction())); }
}
