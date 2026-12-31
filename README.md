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
- Today and Plan views backed by personal tasks (`/api/tasks`): quick-add for today, a 14-day plan grouped by day (plus earlier open and undated tasks), priorities, notes, due dates and complete/reopen. Tasks are private to their owner; Today also summarises the day's real logged training and current XP/level.
- Habits view backed by `/api/habits`: daily or specific-weekday habits, one check-in per day, last-7-days dots, encouraging streaks (a not-yet-done today never breaks one), archive/restore with history kept. Today shows a real habits done/total summary.
- Focus view backed by `/api/focus/sessions`: 15/25/45/60-minute presets plus custom length, start/pause/resume/end-and-save, timestamp-based timer, and today/last-7-days totals from recorded sessions. It is a timer only — it does not block other apps.
- Coach view backed by `/api/coach/*`: **disabled by default**. With no AI provider configured on the server it says so honestly, disables input and never fakes a reply or stores a message. See "AI Coach" below.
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

- Android: Health Connect permissions are read-only steps, distance and exercise sessions (`READ_STEPS`, `READ_DISTANCE`, `READ_EXERCISE` — nothing else). RIVL's Kotlin bridge checks Health Connect availability, requests those three permissions in one Health Connect screen, and reads exercise sessions with their associated distance; `@capacitor/health-fitness` reads daily step totals (its workout query is iOS-only). The profile shows not-available / denied / ready / syncing / last-synced / error states with retry. This flow has not yet been verified on a physical device.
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

## AI Coach (disabled by default)

No AI provider is enabled, no API key exists in this codebase, and the coach
makes no external calls until an operator deliberately switches it on. The
provider choice — including whether it costs anything — is the operator's
decision to make first; do not enable a paid provider without explicit
approval.

Endpoints (all require the bearer token and are scoped to the signed-in user):

- `GET /api/coach/status` → `{configured, model}` (`model` is `null` when off; no key information is ever returned).
- `GET /api/coach/history` → the user's own last 50 coach messages.
- `DELETE /api/coach/history` → clears the user's own coach history.
- `POST /api/coach/message` with `{content, date?}` → when unconfigured, an honest `503 {error, configured: false}` and **nothing is stored** (neither the user's message nor any invented reply). When configured, the user and assistant messages are stored only after a successful provider reply; a provider failure returns `502` and stores nothing.

To enable it later, set **all three** variables in the server host's
secret/env settings only (for example Render's environment settings) — never
in git, the frontend, or chat:

- `RIVL_AI_API_KEY` — the provider key (server-only; never logged or returned).
- `RIVL_AI_MODEL` — the model name to request.
- `RIVL_AI_BASE_URL` — base URL of an OpenAI-compatible chat-completions API (the server appends `/chat/completions` unless the URL already ends with it), so the provider choice stays open.

If any of the three is missing or the base URL is not a valid http(s) URL,
the coach stays off. Guards: messages are capped at 2,000 characters, each
user can send at most 50 coach messages per UTC day, provider calls time out
after 30 seconds, and replies are capped before storage.

Privacy: when (and only when) a configured coach message is sent, the server
shares with the provider a summary of that user's own data — last-7-days
activity session/minute totals by sport, active habit titles with
streak/today status, up to 10 open task titles with due dates/priorities,
focus totals, the recent coach conversation (last 20 messages) and the new
message. Email addresses, usernames, friends and other users' data are never
sent. The coach's system prompt requires direct, constructive coaching
focused on health, performance and consistency: no shaming, no encouraging
overtraining or training through injury/illness, no appearance judgement, no
calorie-restriction or weight-loss coaching, rest suggested when appropriate,
and a plain "not a medical professional" boundary for medical questions.

The real provider call is deliberately untested (no provider, key or spend
has been approved). The smoke test strips `RIVL_AI_*` from its environment,
verifies the unconfigured behaviour end-to-end, and unit-tests configuration
gating, request-payload building and the no-email context offline without
any network call.

## Tests

```bash
python -m py_compile server.py
python tests/smoke_test.py
node --check web/app.js
node --test tests/native-health.test.mjs tests/configure-native.test.mjs
node --check web/native-health.js
node --check scripts/configure-native.mjs
node --check scripts/setup-native.mjs
```

The smoke test covers authentication, friends, activities, challenge scoring, health-import deduplication and updates, leaderboards, feed, uploads, direct messages, squads, tasks, habits, focus sessions, the unconfigured AI coach (status, honest 503, nothing stored, validation, isolation, plus offline payload/context unit checks), XP, personal records and badges.

## Verified build limitations

The source-level checks and backend smoke test pass. A complete native APK/IPA build has not been verified in this environment: the Android SDK/Gradle toolchain and macOS/Xcode are not installed here, and the npm dependency download did not complete. Real Android Health Connect and iPhone HealthKit permission/data flows still require physical-device testing.
