# RIVL

RIVL is a mobile-first sports competition app for friend groups. It combines activity logging, configurable competitions, leaderboards, friends, squads, chat, a community feed, image uploads, XP, personal records and badges.

The current codebase contains a working Python/SQLite backend and responsive web app, plus a Capacitor Android/iOS project generator and native health-data bridges. The native projects have not yet been compiled or tested on physical devices.

## Core features in the current app

- Account registration, sign-in, sign-out and persistent sessions.
- Profiles, profile images, athlete search, friend requests and friend lists.
- Direct messages, private squads and squad chat.
- Community feed, image posts and reactions.
- Activities for running, walking, gym, bodyweight, Krav Maga, cycling, swimming, football, tennis and other sports.
- Public, friends/invite and private competitions.
- Single-metric and configurable all-rounder scoring, invite-code joining and automatic leaderboards.
- Personal statistics, training minutes, streaks, XP, badges and personal records.
- Imported activity provenance, provider IDs, duplicate protection and updates to changed daily totals.
- Responsive PWA and Capacitor wrapper for Android and iOS.

## Run the backend and browser app

Requirements: Python 3.10 or newer. The backend uses only Python's standard library.

```bash
python server.py
```

Open `http://localhost:8765`.

Demo account for local testing:

- Username: `demo`
- Password: `rivl-demo`

For a clean database, set `RIVL_DEMO=0` before starting the server. Do not use the seeded demo account in a public production deployment.

## Native Android and iPhone projects

Requirements:

- Node.js 22 or newer and npm.
- Android builds: JDK 21 and a compatible Android Studio/SDK installation.
- iPhone builds: macOS with Xcode, an Apple developer signing setup and HealthKit capability enabled for the app identifier.

Install the JavaScript dependencies, set the API and privacy URLs, then generate the native projects:

```bash
npm install
npm run setup:native
```

Set the environment variables before `npm run setup:native` so the bundled app points to the deployed backend:

```bash
RIVL_API_URL=https://YOUR-RIVL-SERVER.example RIVL_PRIVACY_URL=https://YOUR-RIVL-SERVER.example/privacy npm run setup:native
```

On Windows PowerShell:

```powershell
$env:RIVL_API_URL = "https://YOUR-RIVL-SERVER.example"
$env:RIVL_PRIVACY_URL = "https://YOUR-RIVL-SERVER.example/privacy"
npm run setup:native
```

Android debug APK:

```bash
npm run android:debug
```

The output is `android/app/build/outputs/apk/debug/app-debug.apk`. The Gradle wrapper script selects the correct Windows or macOS/Linux wrapper automatically.

Open the iOS project in Xcode:

```bash
npm run ios
```

Select the signing team and device in Xcode, then build and run. A signed iPhone build cannot be produced on Windows, Linux or an Android phone; it requires macOS/Xcode and Apple signing.

## Health data status

- Android: Health Connect permissions are configured for read-only steps and distance. A small native bridge reads exercise sessions and associated distance records. Daily steps are imported as dated activity totals.
- iPhone: the Capacitor Health Fitness plugin reads Apple Health workouts and daily step totals after the user grants access.
- When connected, RIVL attempts a sync when the app opens or resumes, and also offers a manual **Sync now** action.
- Repeated imports are deduplicated. If a provider revises a daily total, RIVL updates the existing activity and recalculates its challenge score instead of adding another copy.
- Background health sync is not enabled. Health data is not written back to Apple Health or Health Connect.
- Direct CMF Watch Pro 3 / Nothing X integration has not been implemented or verified. Data can only appear if the watch's supported health provider makes it available through Health Connect or Apple Health.

Health Connect requires a real, publicly reachable HTTPS privacy-policy URL. `web/privacy.html` is a draft and must be completed with the operator's real contact, data-retention, account-deletion and age-policy details before release. The `RIVL_PRIVACY_URL` environment variable must point to the published page. The native Android setup deliberately does not invent a domain or enable Health Connect permissions without that URL.

## Backend deployment and persistent data

In production the backend stores everything in Turso (libSQL), including
uploaded photos as database blobs served from the same `/uploads/<name>`
URLs (2 MB cap; the app resizes photos before upload). For local
development/tests only, with no Turso variables set, it falls back to a
SQLite file in `RIVL_DATA_DIR`.

The server fails loudly at startup rather than guessing: if only one of
`TURSO_DATABASE_URL` / `TURSO_AUTH_TOKEN` is set it refuses to start, and on
Render (where the `RENDER` variable is present) it refuses to start without
both, so production data can never silently land on ephemeral local storage.

Production environment:

- `TURSO_DATABASE_URL` and `TURSO_AUTH_TOKEN` (host secret/env settings only, never in git)
- `RIVL_DEMO=0` (also the code default)
- `RIVL_CORS_ORIGIN=*` for the initial native app setup, or replace it with the exact trusted web origin when one is used.
- Serve the API over HTTPS.
- Set `RIVL_API_URL` in the native build environment to the public API origin, without `/api` at the end.
- Set `RIVL_PRIVACY_URL` to the public HTTPS `/privacy` page.

### Backups

`python scripts/backup_turso.py <path>` (with the Turso variables in the
environment) dumps the database to a local SQLite file. The dump contains
user emails and password hashes, so backups must go to **private storage
only** — never this public repo, GitHub Actions artifacts, or releases. No
scheduled backup is configured yet.

This backend is an early release candidate, not yet hardened for a large public service. Add monitoring, rate limiting, backups, account recovery/deletion workflows and a moderation process before a broad public launch.

## Automated mobile build workflow

The `.github/workflows/mobile-build.yml` workflow can build an Android debug APK and an unsigned iOS Simulator app after the project is pushed to GitHub. It runs on pushes to `main` or manually from the GitHub Actions tab. The iOS Simulator artifact is for simulator testing only; installing on a physical iPhone requires Apple signing/provisioning and a signed distribution build. Configure the GitHub repository variables `RIVL_API_URL` and `RIVL_PRIVACY_URL` after the backend and privacy policy are publicly deployed over HTTPS. Without `RIVL_API_URL`, the native shell can compile but cannot sign in to a hosted RIVL account.

## Tests

```bash
python -m py_compile server.py
python tests/smoke_test.py
node --check web/app.js
node --test tests/native-health.test.mjs
node --check web/native-health.js
node --check scripts/configure-native.mjs
node --check scripts/setup-native.mjs
```

The smoke test covers authentication, friends, activities, challenge scoring, health-import deduplication and updates, leaderboards, feed, uploads, direct messages, squads, XP, personal records and badges.

## Verified build limitations

The source-level checks and backend smoke test pass. A complete native APK/IPA build has not been verified in this environment: the Android SDK/Gradle toolchain and macOS/Xcode are not installed here, and the npm dependency download did not complete. Real Android Health Connect and iPhone HealthKit permission/data flows still require physical-device testing.
