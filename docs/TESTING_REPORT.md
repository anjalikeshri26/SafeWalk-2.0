# SafeWalk 2.0 – testing report (honest status)

Legend: **Confirmed** = automated tests you ran on your own machine and reported passing (Phases 2-5: 61 tests). **Verified here** = checked by me in a
headless browser / JVM / Node with mocked services (no real internet, phone, microphone or SMS). **Not tested** = written but never run in the real
environment. Tests added in Phases 6-7 (`test_assistant_sos.py`, `test_offline.py`, plus `test_journeys.py`/`test_sounds.py` from Phase 4) have **not** been run by me
(SQLAlchemy cannot be installed in my sandbox): run `python -m pytest -q` and tell me about any failure.

## The 22 workflows from the brief
| # | Workflow | Status |
|---|---|---|
| 1 | Register a new user | Confirmed (backend tests); UI flow verified here with mocked API |
| 2 | Log out and log in again | Confirmed |
| 3 | Emergency contacts persist in the database | Confirmed |
| 4 | Add / edit / delete contacts (min. 1, max. 5) | Confirmed |
| 5 | Register an emergency codeword | Typed codeword verified here. **Microphone recording not tested with a real microphone** (needs Chrome/Edge) |
| 6 | Trigger the codeword workflow | Verified here with a fake speech engine (false-trigger rules, countdown, cancel, cooldown). Real voice / background noise **not tested** (use Account → Hands-free SOS → Test) |
| 7 | Trigger SOS manually | Verified here (countdown, status screen). **Real SMS needs Twilio keys**; without them the app says "not sent automatically" |
| 8 | Verify location links | Message wording + Google Maps link unit-tested identically in Python, JavaScript and Java |
| 9 | Submit a detailed manual report | Confirmed |
| 10 | View report history | Confirmed |
| 11 | Save home and office | Confirmed |
| 12 | Start navigation | Verified here (turn engine on your real cached routes; UI with mocked data) |
| 13 | Simulate route deviation | Verified here ("Simulate walk" → "Simulate wrong turn"; also a faked GPS feed) |
| 14 | Warning notifications | Banner, sound, speech verified here. Browser system notifications **not verified**; Android notifications **not tested** |
| 15 | Custom audio playback | Verified here: the uploaded sound plays for the deviation event; built-in fallback verified |
| 16 | Nearby hospital / police search | API verified with mocked map data. **Live OpenStreetMap lookup not tested** (my sandbox has no internet) |
| 17 | Voice assistant | Verified here with fake speech + mocked AI (basic mode, AI mode, AI-down fallback, emergency strip). **Live Groq call and real voice not tested** |
| 18 | Background tracking on a real Android device | **Not tested.** Code written (`android-app/`); needs your phone. Checklist in `android-app/README-ANDROID.md` |
| 19 | Offline calling and SMS fallback | Web version verified here (offline SOS screen, tel:/sms: links). Android direct SMS **not tested** |
| 20 | Recovery when internet returns | Verified here with a real service worker (queued SOS sent with its original time; status honest) |
| 21 | User-data isolation | Confirmed for accounts, contacts, places, reports (Phases 2-3). Journeys, sounds, SOS history: tests written, **not run by me** |
| 22 | Mobile responsiveness | Login/registration checked at 390 px width. Other screens partly (layout rules exist; no full real-device pass) |

## What works fully (as far as I can verify)
Accounts and sessions, emergency contacts, saved places, manual reports with photos / voting / moderation, verified-report street scoring, live
route-deviation detection and warnings, custom warning sounds, journey history, turn-by-turn navigation with voice, nearby help (given internet), the SOS
workflow and honest status/history, offline app + offline SOS queue, voice/chat assistant (basic mode).

## Needs external configuration
| Feature | What you must provide |
|---|---|
| Automatic SMS to contacts (online) | Twilio account: `TWILIO_SID`, `TWILIO_TOKEN`, `TWILIO_FROM` in `.env` (paid; trial accounts only text verified numbers) |
| AI answers for open questions | `GROQ_API_KEY` (+ optional `GROQ_MODEL`) from console.groq.com |
| Password-reset email | `SMTP_*` settings (otherwise the link prints in the server console) |
| Android app | Node, JDK 17, Android Studio, a phone, your PC's Wi-Fi IP, `FLASK_HOST=0.0.0.0` |
| Installable app / service worker on a real server | HTTPS (localhost is fine for development) |
| PostgreSQL (optional) | `DATABASE_URL=postgresql+psycopg2://...` and `pip install psycopg2-binary` |

## Platform limits (cannot be fixed by code)
* A web page cannot listen for the codeword, play sound or track location with the screen locked: use the Android app.
* Nothing can send an alert while the phone is **switched off**.
* Android 12+ only lets a foreground service start while the app is visible; some phone makers kill background apps.
* Direct SMS permission is restricted by Google Play (fine for a sideloaded demo APK).
* Chrome/Edge speech recognition may use a cloud speech service; Android's recogniser may need Google speech services.
* Safety scores are estimates from lighting, footfall and open shops plus verified reports: not guarantees. Reports are allegations, never proof of a crime.
* New map areas load from OpenStreetMap and can take up to a minute; routes work within about 4 km.
