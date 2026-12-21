package com.safewalk.app;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override public void onCreate(Bundle savedInstanceState) { registerPlugin(SafeWalkNativePlugin.class); super.onCreate(savedInstanceState); }
}
