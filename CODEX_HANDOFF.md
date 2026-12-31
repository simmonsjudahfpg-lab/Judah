# RIVL mobile continuation handoff

Continue from this repository. Do not rebuild the product from scratch or change its dark athletic visual identity.

## Existing functionality

The Python standard-library backend and responsive PWA already have working smoke-tested flows for auth, friends, activities, challenges, leaderboards, feed, image uploads, DMs, squads, XP, personal records and badges.

## Mobile work already scaffolded

- Capacitor 8 Android/iOS wrapper configured in `package.json`, `capacitor.config.ts` and `vite.config.js`.
- `scripts/setup-native.mjs` generates Android and iOS platform projects.
- `scripts/configure-native.mjs` configures Kotlin, Health Connect, Android manifest/permissions, iOS HealthKit descriptions and entitlements.
- Android native bridge reads Health Connect exercise sessions and associated distance. Health Fitness plugin reads daily steps.
- iOS Health Fitness plugin reads Apple Health workouts and daily step totals.
- Authenticated `POST /api/activity-imports` normalizes imported activities, deduplicates provider IDs and updates changed totals with challenge-score recalculation.
- Native app sync is attempted when the app opens/resumes once the athlete has connected health data. There is also a manual Sync now button.

## First checks

```bash
python -m py_compile server.py
python tests/smoke_test.py
node --check web/app.js
node --test tests/native-health.test.mjs
node --check web/native-health.js
node --check scripts/configure-native.mjs
node --check scripts/setup-native.mjs
node --check scripts/run-gradle.mjs
```

Then, on a connected machine with network access:

```bash
npm install
npm run setup:native
```

Set `RIVL_API_URL` and `RIVL_PRIVACY_URL` to real HTTPS endpoints before generating native assets. Do not insert example domains or credentials.

## Remaining release blockers

1. Deploy the Python backend with persistent storage for both SQLite and `/uploads`. Set demo seeding off.
2. Complete and publish the actual privacy policy; Health Connect requires a real public HTTPS URL.
3. Build Android with JDK 21 / Android Studio. Install on a real Android device, grant Health Connect permissions and verify sessions and steps from the actual health provider.
4. Build iOS on macOS with Xcode and Apple HealthKit signing entitlement. Install on a real iPhone and verify workout import and permissions.
5. Verify the CMF Watch Pro 3 data path only through the health provider it actually syncs with; do not claim Nothing X direct integration.
6. Background syncing, push notifications, squad-vs-squad competition, password recovery, account deletion UI and moderation dashboard remain unfinished.
7. Harden production: monitoring, rate limiting, backups, persistent uploads, recovery/deletion and moderation process.

## Important honesty rule

The current source checks pass, but no Android APK or iOS IPA has been built or tested yet. Do not describe native Health Connect or HealthKit integration as device-verified until the physical-device checks above pass. iOS builds require macOS/Xcode and Apple signing; this cannot be solved by generating a ZIP on a phone.


## Automated mobile builds

A GitHub Actions workflow is included at `.github/workflows/mobile-build.yml`. It builds an Android debug APK and an unsigned iOS Simulator app. A physical iPhone release still needs Apple Developer signing/provisioning. Set repository variables `RIVL_API_URL` and `RIVL_PRIVACY_URL` to real public HTTPS URLs before distributing builds.
