# SafeWalk demo guide (about 6 minutes)

## Before you go on stage (10 minutes)
1. `python -m pytest -q` and `node tests/js/deviation.test.js tests/js/navigation.test.js tests/js/voice.test.js`: all green.
2. Start the app: `python app.py`. Open it once in Chrome **while online**, load the demo area on the map (the first load takes up to a minute), then reload: the area is cached.
3. Create two accounts so you can show confirmations: yours (with 2 emergency contacts, a codeword, Home + Office saved) and a second one. Make yourself a moderator: `flask make-moderator you@example.com`.
4. Put 2-3 verified reports on your demo streets (file them, confirm with the second account / verify as moderator).
5. Optional: Twilio keys (real SMS to a teammate's phone) and `GROQ_API_KEY` (open-ended assistant). Without them the demo still works and says so honestly: tell the judges that.
6. Allow microphone and location in Chrome. Sound on. Use Chrome or Edge.

## The story (say it, then show it)
1. **Problem (20 s):** "The fastest route home is often the darkest. SafeWalk scores every street by lighting, footfall and open shops for the hour you walk."
2. **Safest vs fastest (45 s):** set a night time, plan a route: compare the two cards. Toggle "Show community reports": category markers; open one: "verified by moderator / confirmed by 3 people. It's an allegation, not a proven crime."
3. **One-tap places (15 s):** tap **Home** chip: route starts from your location.
4. **Directions (30 s):** open **Directions** (full step list, tap a step). "Turns come from the route geometry, not street names."
5. **Live walk + deviation (60 s):** Start walk → **Simulate walk** → press **Simulate wrong turn**: red banner, alarm (play your recorded custom voice), spoken warning, distance off route. Press **Find a safer route from here**. Show the unsafe-area warning before the dark stretch.
6. **Codeword SOS (60 s):** (Hands-free SOS enabled beforehand.) Say the codeword: countdown screen → let it send. Show the honest result (real SMS if Twilio is set; otherwise "not sent automatically" plus Open SMS / WhatsApp / Call 112). Show **Account → SOS history**.
7. **Assistant (45 s):** tap the microphone: "Take me home" → confirm by voice; "Where is the nearest hospital?"; "I need help" → the red SOS strip appears instantly with no AI involved.
8. **Offline (45 s):** DevTools → Network → Offline (or airplane mode), reload: app still loads. Trigger SOS: "Offline: SOS saved, **nothing has been sent yet**", Call 112 / SMS ready. Go back online: it sends with the original time.
9. **Android (30 s, if built):** lock the phone mid-walk: notification, warning with sound. "The web page can't do this; the native service can."
10. **Close (15 s):** "Estimates, not guarantees; never claims a message was sent unless it was."

## If something goes wrong
* No internet: skip the hospital search (or use the cached one), use the offline story.
* Microphone refuses: type the commands; use the SOS button; the codeword Test button.
* Map area not loaded: use a cached area from the `cache/` folder (keep it in the project) and the Simulate walk.
* Twilio not set: show the honest "not sent automatically" screen: it's a feature, not a bug.
