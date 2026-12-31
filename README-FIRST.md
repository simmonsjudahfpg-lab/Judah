# RIVL: source layout and APK build

Stage 1 of the 2027 upgrade (branch `rivl-2027-upgrade`): the full RIVL
Capacitor project source is committed directly in this repository root
(`server.py`, `web/`, `native/`, `scripts/`, `tests/`, `package.json`, …).
`RIVL-mobile-project.zip` is kept only as the original bundle until the new
build is verified; the workflow no longer extracts it, and the former
build-time `sed`/CSS/JS patches live in the real source files.

The old `.github/workflows/mobile-build.yml` from inside the ZIP is not
committed: `.github/workflows/build-rivl-apk.yml` supersedes it (it also
restores the stable debug signing key). The binary PNG icons
(`web/icon-192.png`, `web/icon-512.png`, `web/public/icon-192.png`,
`web/public/icon-512.png`) still exist only inside the ZIP — they could not
be included in the text snapshot push and need one binary-capable upload.

## Run the APK build

1. Open the repository's **Actions** tab.
2. Choose **Build RIVL Android APK**.
3. Select **Run workflow** (choose the branch to build).
4. When it finishes successfully, open that run and download the
   `rivl-android-debug-apk` artifact. Extract it to get `app-debug.apk`.

The workflow points the app at `https://rivl-api.onrender.com` with the
privacy page at `https://rivl-api.onrender.com/privacy.html`.

The APK is a debug build for direct testing, not a Play Store release.
Android may show its normal warning when installing an APK downloaded
outside the Play Store. The native Health Connect integration still needs
testing on the actual phone after installation (Stage 3).
