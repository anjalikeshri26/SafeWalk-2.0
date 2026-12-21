# SafeWalk Android app (Capacitor + native Java service)

**Status: written, NOT compiled or run on a device by me.** The pure logic (route-deviation detection, codeword matching, SOS wording)
is compiled and unit-tested on a desktop JVM (`native/run-java-tests.sh`, 10 tests). The Android classes (foreground service, plugin,
SMS sender, receivers) need Android Studio to build and a real phone to verify. Use the checklist at the bottom and tell me what fails.

## What it adds on top of the website
* **Foreground service** for an active walk: persistent notification "SafeWalk is monitoring your journey" (with a Stop button), GPS with
  the screen off, battery-aware (relaxes GPS after ~90 s standing still), restarts itself if Android kills the process.
* **Background route-deviation + unsafe-area warnings** (same rules as the web app): notification, your own warning sound (if you set one),
  spoken warning (Android text-to-speech). Skipped while the SafeWalk screen is visible, because the page already alerts.
* **Codeword in the background** (optional): Android speech recognizer in the service, with the same anti-false-trigger rules. Needs the
  microphone permission AND your consent in Account → Hands-free SOS.
* **SOS from the phone**: notification countdown with Cancel / Send now; then direct SMS (if you allowed SMS) with the real *sent* /
  *delivered* / *failed* results reported to SOS history; otherwise the server; otherwise a notification that opens your SMS app with the
  message ready, plus Call 112. Failed reports are retried when the network returns (WorkManager).
* **Offline**: SMS and calls need no mobile data. The web part of the app uses the service worker cache, the offline alert queue and the saved route.

## Build it (Windows PowerShell)
Prerequisites: Node 18+, JDK 17, Android Studio (SDK 34), a phone with USB debugging (or an emulator).
```
cd android-app
npm install
# the phone must reach your Flask server: use your PC's LAN IP (run `ipconfig`), the emulator can use http://10.0.2.2:5000
python ..\app.py            # in another window; start Flask with host 0.0.0.0:  flask run --host 0.0.0.0  (or set host in app.run)
node scripts/setup.js http://192.168.1.50:5000
npx cap open android        # Android Studio: Run ▶ on your phone
```
`setup.js` adds the Android project, copies the native code, adds the permissions/service/receivers to the manifest, adds the Google
location and WorkManager dependencies and sets minSdk 26. It is safe to run again. For a real deployment serve the site over **https**
and remove `usesCleartextTraffic` from the manifest.

## Permissions (only what is used)
| Permission | Why | Notes |
|---|---|---|
| Location (fine/coarse) | follow your route during a walk | **No "background location" permission is requested**: a foreground service started while the app is visible keeps location access with the screen off. |
| Notifications (Android 13+) | the monitoring notice and warnings | |
| Foreground service (location, microphone) | keep monitoring running | microphone type only used when the codeword is on |
| Microphone | optional codeword | asked only if you tick it in the explanation screen |
| Send SMS | optional direct SMS to contacts | **Google Play restricts this permission**; fine for a demo / sideloaded APK. Without it the app opens your SMS app instead. |

## Limits you should know
* A service can only be **started while the app is visible** (Android 12+/14 rules). Start the walk, then lock the phone.
* Some phone makers (Xiaomi, Oppo, Vivo, Samsung "sleeping apps") kill background services. Set SafeWalk to *Unrestricted / Don't optimise* battery use
  (the app can open that settings screen).
* **Codeword in the background** uses Android's `SpeechRecognizer`: it needs Google speech services, may use the network unless an offline
  language pack is installed, may make a small start sound on some phones, and is not as reliable as a dedicated keyword engine. For production use an on-device keyword engine such as Vosk/Porcupine.
* SMS delivery reports depend on the carrier. "Sent" means the phone handed the SMS to the network.
* Not possible by any app: sending anything with the phone **switched off**.

## Test checklist on a real phone (please run these)
1. Install, open, sign in, start a walk: permission explanation appears first; "SafeWalk is monitoring" notification appears.
2. Lock the phone, walk (or use a mock-location app) away from the route: a warning notification + sound + speech arrives.
3. Tap Stop in the notification: the notification disappears and GPS stops.
4. Tick the codeword consent, say the codeword with the screen off: SOS countdown notification; Cancel stops it; wait and the SMS goes out.
5. Turn on airplane mode, trigger SOS: SMS still goes (no data needed) or the "Open SMS" notification appears. Turn airplane mode off: queued reports reach SOS history.
6. Reboot the phone / swipe the app away mid-walk: note whether the service survives (it should restart itself).
