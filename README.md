# SafeWalk 🛡️
### Navigate Smarter. Walk Safer. Get Home with Confidence.

**SafeWalk** is an intelligent, community-powered personal safety and navigation platform that helps people choose safer walking routes instead of simply taking the shortest or fastest path.

Unlike conventional navigation systems, SafeWalk evaluates street-level safety using OpenStreetMap data, including street lighting, pedestrian activity, nearby open shops, and verified community reports. It combines safety-aware route planning, real-time monitoring, emergency assistance, voice interaction, and offline capabilities into one platform.

> **The idea is simple: The fastest route home isn't always the safest.**

---

## 🌟 Why SafeWalk?

Traditional navigation applications prioritize distance and travel time. However, when walking alone, especially at night, safety matters just as much as speed.

SafeWalk addresses this problem by providing safety-aware navigation and emergency assistance designed around real-world walking situations.

**What makes SafeWalk different?**

- Safety-aware route scoring instead of distance-only navigation.
- Comparison between the safest and fastest walking routes.
- Dynamic safety evaluation based on the time of day.
- Community-powered street safety reporting.
- Real-time route deviation detection and alerts.
- Emergency SOS with multiple delivery and fallback mechanisms.
- Hands-free emergency activation through voice codewords.
- Offline emergency assistance.
- Android background monitoring support.

---

## ✨ Key Features

### 1. 🗺️ Intelligent Safety-Aware Navigation

- Calculates walking routes using OpenStreetMap street-network data.
- Evaluates street safety using lighting, pedestrian activity, open shops, and community reports.
- Compares the safest route with the fastest route.
- Includes a time-of-day slider to evaluate safety at different hours.
- Provides adjustable route-priority controls.
- Offers turn-by-turn walking directions.
- Supports English, Hindi, and Bengali voice navigation.

### 2. 🚶 Live Walk Monitoring

- Monitors the user's GPS location during an active journey.
- Detects deviations from the planned route.
- Provides warning banners, sounds, speech announcements, vibrations, and notifications where supported.
- Warns users about potentially unsafe areas ahead.
- Highlights verified community reports along the route.
- Allows users to find a safer route after leaving the planned path.
- Includes a simulated walking mode for demonstrations and testing.

### 3. 🚨 Emergency SOS System

- One-tap emergency SOS activation.
- Emergency countdown with cancellation support.
- Sends emergency messages to saved contacts when configured.
- Includes the user's latest available location and a Google Maps location link.
- Supports Twilio-based automatic SMS delivery.
- Provides fallback options through SMS, WhatsApp, emergency calling, and contact calling.
- Maintains an SOS history with honest delivery statuses.

**Emergency number:** 112 (India).

### 4. 🎙️ Hands-Free Voice-Activated SOS

- Allows users to configure a personal emergency codeword.
- Detects the configured codeword through speech recognition.
- Provides a configurable cancellation countdown.
- Includes false-trigger prevention and cooldown mechanisms.
- Offers a test mode without sending an emergency alert.
- Supports optional background codeword monitoring through the Android implementation.

### 5. 🤖 AI-Powered Voice Assistant

- Supports both voice and text interaction.
- Provides navigation-related assistance.
- Helps locate nearby hospitals, police stations, pharmacies, and clinics.
- Understands common emergency phrases.
- Provides route-safety explanations and nearby-report summaries.
- Supports optional Groq-powered AI responses.
- Maintains basic command functionality without an AI API key.

Emergency actions are handled separately from AI-generated responses, ensuring that critical emergency options remain accessible.

### 6. 👥 Community-Powered Safety Reports

- Allows registered users to report potentially unsafe locations.
- Supports multiple report categories and severity levels.
- Allows optional supporting links and photo uploads.
- Includes community confirmations and moderator verification.
- Uses report recency, severity, and verification status when adjusting street safety scores.
- Includes duplicate detection and reporting limits.
- Supports report disputes and moderation.

**Important:** Community reports are allegations, not proof of criminal activity. Verification means a report has been reviewed as plausible, not that an incident has been legally established.

### 7. 📍 Nearby Emergency Assistance

Find nearby:

- Hospitals
- Police stations
- Pharmacies

Nearby locations are retrieved from OpenStreetMap data where available. Users can view available location details, navigate to a nearby facility, or call a listed phone number when the map data provides one.

### 8. 🔒 Accounts and Personalization

- User registration and login.
- Secure password hashing.
- Persistent user profiles.
- Emergency contact management (up to five contacts).
- Saved locations such as Home and Office.
- Personal emergency codeword configuration.
- Journey history.
- Custom alert sound settings.
- SOS history and account management.

### 9. 📶 Offline Support

SafeWalk includes offline capabilities through a Progressive Web App (PWA), service worker caching, and local storage.

Available offline features include:

- Previously cached application pages and resources.
- Saved profile information and personal settings.
- Previously viewed map areas.
- Saved places and recent reports.
- Active route recovery.
- Offline SOS queuing.
- Emergency calling and prefilled SMS fallback options.

When connectivity returns, queued emergency alerts can be synchronized with their original timestamps.

**Note:** New map searches, new routes, and live external data require internet access. An offline queued alert has not been sent until delivery is confirmed.

### 10. 📱 Android Application Support

SafeWalk includes an Android application implementation using Capacitor and native Java components.

The planned native capabilities include:

- Foreground service for active journey monitoring.
- Background GPS monitoring with the screen off.
- Route deviation notifications.
- Background safety warnings.
- Optional background codeword recognition.
- Native SMS sending with delivery-status handling.
- Retry queue for failed reports.

**Development status:** Android native logic has unit tests, but the complete Android application still requires compilation and real-device verification.

---

## 🛠️ Technology Stack

| Category | Technologies |
|---|---|
| Backend | Python, Flask |
| Database | SQLite, SQLAlchemy |
| Database migrations | Flask-Migrate, Alembic |
| Frontend | HTML5, CSS3, JavaScript |
| Mapping | OpenStreetMap |
| Navigation | Walking graph and route geometry |
| AI integration | Groq API |
| Speech interaction | Browser Speech Recognition and Speech Synthesis |
| Emergency SMS | Twilio API |
| Email | SMTP |
| Offline support | PWA, Service Workers, Local Storage |
| Android | Capacitor 6, Java |
| Testing | Pytest, Node.js, Java JVM tests |

---

## 🏗️ System Architecture

SafeWalk follows a modular architecture consisting of a Flask backend, browser-based frontend, persistent database, external service integrations, and a native Android layer.

```text
                    ┌──────────────────────┐
                    │      SafeWalk        │
                    │   Web / PWA Client   │
                    └──────────┬───────────┘
                               │
                    ┌──────────▼───────────┐
                    │    Flask Backend     │
                    │   Application Layer  │
                    └──────────┬───────────┘
                               │
             ┌─────────────────┼─────────────────┐
             │                 │                 │
      ┌──────▼──────┐   ┌──────▼──────┐   ┌──────▼──────┐
      │ Navigation  │   │   Safety    │   │ Emergency   │
      │   Module    │   │   Reports   │   │  Services   │
      └─────────────┘   └─────────────┘   └─────────────┘
             │                 │                 │
             └─────────────────┼─────────────────┘
                               │
                    ┌──────────▼───────────┐
                    │    SQLite Database   │
                    │ Users, Reports, SOS,  │
                    │ Journeys, Settings    │
                    └──────────────────────┘

          External Integrations:
          OpenStreetMap | Groq | Twilio | SMTP

                    ┌──────────────────────┐
                    │   Native Android     │
                    │ Capacitor + Java     │
                    │ Background Services  │
                    └──────────────────────┘
```

---

## 📂 Project Structure

```text
safewalk-live/
│
├── app.py
├── auth.py
├── extensions.py
├── models.py
├── init_db.py
├── validators.py
├── ratelimit.py
├── mailer.py
│
├── account_api.py
├── assistant_api.py
├── journeys_api.py
├── nearby_api.py
├── reporting.py
├── reports_api.py
├── sounds_api.py
│
├── requirements.txt
├── setup.ps1
├── .env.example
├── .gitignore
│
├── static/
│   ├── index.html
│   ├── login.html
│   ├── register.html
│   ├── account.html
│   ├── watch.html
│   ├── report.html
│   ├── manifest.webmanifest
│   ├── sw.js
│   │
│   ├── css/
│   │   ├── index.css
│   │   ├── navigation.css
│   │   ├── safety.css
│   │   ├── watch.css
│   │   ├── assistant.css
│   │   └── ...
│   │
│   ├── js/
│   │   ├── navigation.js
│   │   ├── safety-monitor.js
│   │   ├── deviation.js
│   │   ├── sos-flow.js
│   │   ├── assistant.js
│   │   ├── voice-logic.js
│   │   ├── offline.js
│   │   └── ...
│   │
│   └── icons/
│
├── android-app/
│   ├── www/
│   ├── scripts/
│   ├── native/
│   │   ├── android/
│   │   ├── java/
│   │   └── test/
│   ├── package.json
│   ├── capacitor.config.json
│   └── README-ANDROID.md
│
├── tests/
│   ├── test_auth.py
│   ├── test_account.py
│   ├── test_journeys.py
│   ├── test_reports.py
│   ├── test_nearby.py
│   ├── test_offline.py
│   ├── test_sounds.py
│   ├── test_assistant_sos.py
│   └── js/
│
└── docs/
    ├── DEMO_GUIDE.md
    └── TESTING_REPORT.md
```

---

## ⚙️ Installation and Setup

### Prerequisites

Make sure you have installed:

- Python 3.10 or later.
- pip (Python package manager).
- Git.
- Node.js (required for JavaScript tests and Android development).
- A modern browser such as Google Chrome or Microsoft Edge.

### Step 1: Clone the Repository

```bash
git clone https://github.com/YOUR_USERNAME/SafeWalk-2.0.git
cd SafeWalk
```

Replace `YOUR_USERNAME` with your GitHub username.

### Step 2: Run the Setup Script (Windows)

Open PowerShell in the project directory:

```powershell
.\setup.ps1
```

The script automatically:

- Creates a Python virtual environment.
- Installs the required dependencies.
- Creates the `.env` configuration file.
- Initializes the database.

If PowerShell blocks script execution:

```powershell
Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass
.\setup.ps1
```

### Step 3: Start the Application

```bash
python app.py
```

Open your browser:

```text
http://127.0.0.1:5000
```

### Manual Installation

If you prefer installing everything manually:

```bash
python -m venv .venv
```

Activate the environment:

**Windows PowerShell:**

```powershell
.\.venv\Scripts\Activate.ps1
```

Install dependencies:

```bash
pip install -r requirements.txt
```

Create the environment configuration:

```powershell
copy .env.example .env
```

Initialize the database:

```bash
python init_db.py
```

Start the application:

```bash
python app.py
```

---

## 🔑 Environment Configuration

SafeWalk supports optional integrations through environment variables.

Copy `.env.example` to `.env` and configure the services you want to enable.

| Variable | Purpose |
|---|---|
| `SECRET_KEY` | Flask session signing |
| `DATABASE_URL` | Database connection |
| `FLASK_HOST` | Server host |
| `PORT` | Server port |
| `TWILIO_SID` | Twilio account SID |
| `TWILIO_TOKEN` | Twilio authentication token |
| `TWILIO_FROM` | Twilio sender number |
| `GROQ_API_KEY` | Groq AI integration |
| `GROQ_MODEL` | AI model selection |
| `SMTP_HOST` | Email server |
| `SMTP_PORT` | Email server port |
| `SMTP_USER` | Email account |
| `SMTP_PASSWORD` | Email password |
| `SMTP_FROM` | Sender email address |

**Important:**
- API keys are optional for basic application functionality.
- Without Twilio credentials, automatic SMS is unavailable.
- Without a Groq API key, the assistant uses its basic command functionality.
- Without SMTP configuration, password-reset links are printed in the development server console.
- Never commit your `.env` file or expose API credentials publicly.

---

## 🧪 Testing

SafeWalk includes automated tests for backend logic, frontend JavaScript functionality, and native Android logic.

### Python Backend Tests

```bash
python -m pytest -q
```

### JavaScript Tests

Run the following commands individually:

```bash
node tests/js/deviation.test.js
```

```bash
node tests/js/navigation.test.js
```

```bash
node tests/js/voice.test.js
```

### Android Native Logic Tests

From the project root:

```bash
cd android-app
```

```bash
native/run-java-tests.sh
```

See the detailed testing report:

[`docs/TESTING_REPORT.md`](docs/TESTING_REPORT.md)

**Testing transparency:** Automated tests do not establish that every feature works in a live environment. Real SMS delivery, live map services, microphone recognition, and Android background services require their respective external configurations and real-device testing.

---

## 📱 Android Application

The Android implementation is located in:

```text
android-app/
```

It uses Capacitor and native Java components.

For complete Android installation, configuration, permissions, and testing instructions, refer to:

[`android-app/README-ANDROID.md`](android-app/README-ANDROID.md)

**Current status:** Native implementation is available in the repository. A complete Android build and real-device verification are still required.

---

## 🔐 Security and Privacy

SafeWalk incorporates several security and privacy considerations:

- Passwords are stored using password hashing.
- User-specific information is associated with authenticated accounts.
- Emergency contacts are stored as account data.
- Uploaded report photographs are resized, and EXIF/GPS metadata is removed.
- Uploaded custom sounds are validated and stored outside the public static directory.
- AI API credentials remain on the backend.
- AI requests do not include emergency contacts, phone numbers, or user coordinates.
- Browser speech audio is not uploaded to the SafeWalk backend by its codeword workflow.

Location and emergency information should still be handled carefully. Use HTTPS, secure environment variables, and appropriate production access controls when deploying the application.

---

## ⚠️ Limitations

SafeWalk is designed to improve situational awareness, but it cannot guarantee personal safety.

1. Safety scores are estimates based on available map information and community reports.
2. OpenStreetMap data may be incomplete or outdated.
3. Route availability depends on the loaded map area.
4. New map searches and live navigation require internet access.
5. Browser-based location monitoring and audio cannot reliably continue when the phone is locked or the browser is closed.
6. Background Android functionality depends on device permissions, operating-system restrictions, and manufacturer battery-management policies.
7. Voice recognition accuracy depends on the device and available speech services.
8. Automatic SMS requires a properly configured messaging service.
9. An emergency message cannot be transmitted if the phone is switched off or no usable communication network is available.

**SafeWalk is an assistance and awareness tool, not a replacement for emergency services. In India, call 112 when immediate emergency assistance is required.**

---

## 🚀 Future Enhancements

Potential future improvements include:

- More advanced street-level safety prediction using machine learning.
- Improved real-time crowd-density estimation.
- More robust on-device voice recognition.
- Enhanced Android background monitoring and reliability.
- Additional map-data sources.
- Improved multilingual accessibility.
- Expanded safety analytics and community insights.
- More comprehensive real-device and field testing.

---

## 🤝 Contributing

Contributions, suggestions, and bug reports are welcome.

1. Fork the repository.
2. Create a feature branch.
3. Make your changes.
4. Run the relevant tests.
5. Submit a pull request describing your changes.

---

## 📄 License

Choose and add an appropriate open-source license before publishing this project. Until a license is added, the repository should not be presented as having an open-source reuse license.

---

## 👩‍💻 Developed With Purpose

**SafeWalk — Because getting home safely matters more than getting home quickly.**

Built with Python, Flask, JavaScript, OpenStreetMap, and native Android technologies.

If you find this project interesting, consider giving the repository a ⭐ on GitHub.

**Project:** SafeWalk  
**Category:** AI-Assisted Personal Safety & Smart Navigation  
**Platform:** Web / Progressive Web App / Android implementation
