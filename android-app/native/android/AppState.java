package com.safewalk.app;

/** True while the SafeWalk screen is visible. The web page already shows alerts then, so the service stays quiet to avoid doubles. */
public final class AppState { private AppState() {} public static volatile boolean foreground = false; public static volatile boolean serviceRunning = false; }
