# RIVL project guide for Codex

## Product direction
RIVL is a cross-platform, social sports competition product for friend groups. It should feel like a polished sports platform: dark graphite surfaces, lime accent, restrained typography, clean scoreboards, confident spacing and strong mobile usability. Do not turn it into a pastel wellness tracker or a generic admin dashboard.

## Current architecture
- `server.py`: Python standard-library HTTP API, SQLite persistence, password hashing, sessions, uploads, scoring and stats.
- `web/`: vanilla JavaScript single-page PWA, responsive CSS, manifest and service worker.
- `tests/smoke_test.py`: end-to-end integration smoke test.
- No package installation is required for the current web build.

## Run and verify
- Start locally with `python server.py`.
- Run the integration test with `python tests/smoke_test.py`.
- Run `node --check web/app.js` and `python -m py_compile server.py` after changes.
- Keep database and uploaded images on persistent storage for deployments.

## Implementation rules
- Preserve working account, friendship, chat, upload and competition flows.
- Any new authenticated route must verify the bearer session.
- Keep DMs restricted to accepted friends. Do not add stranger-to-stranger messaging.
- Never expose private email addresses in public profile or feed responses.
- Validate and limit every uploaded file. Only allow raster images; never render user-provided SVG or HTML.
- Escape user-generated text before inserting it into HTML.
- Challenge scoring must use the challenge's own scoring definition. In all-rounder challenges, an activity can score both its primary metric and its recorded duration minutes.
- Keep scoring auditable in `challenge_entries`; leaderboard scores must be derived from saved entries.
- Add DB migrations when changing an existing schema. Do not silently discard user data.
- Update the smoke test for every significant API or persistence change.
- Avoid hardcoding personal information or real user records in demo data.

## Current known gaps / next milestones
1. **Native health integrations:** wrap the existing client as a Capacitor Android/iOS app or build native clients. Add Android Health Connect and Apple HealthKit permission flows and upload deduplicated activity records to the existing API. Do not claim CMF Watch Pro 3 support until the Nothing X → Health Connect path is tested on a physical device.
2. **Squad competitions:** connect squad membership to challenge entries so the same challenge can have individual and squad-versus-squad leaderboards.
3. **Anti-cheat and verification:** imported activities need source IDs, duplicate protection, timestamps, optional proof review and clear labels for manually entered vs imported results.
4. **Notifications:** add push notifications for friend requests, challenge starts/ends, leaderboard changes and messages.
5. **Account lifecycle:** add email verification, password reset, account deletion and privacy controls.
6. **Moderation:** add a review queue for reports and a simple moderator workflow. Maintain block/report access.
7. **Production infrastructure:** move from SQLite/local uploads to managed Postgres and object storage before significant multi-user traffic. Add rate limiting, audit logs, backups and production monitoring.

## Do not overstate current capabilities
The current PWA supports manual activity entry and image uploads. It does **not** currently connect to Health Connect, Apple Health, Nothing X, Garmin or other wearable services. It has no push notification service, no verified activity import, and no automatic anti-cheat. Be explicit about this until those paths are implemented and tested.
