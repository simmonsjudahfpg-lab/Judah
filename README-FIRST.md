# RIVL: build an Android APK in the cloud

This bundle contains the full RIVL Capacitor project and a GitHub Actions workflow. The workflow builds an installable **debug APK** in GitHub's hosted Android build environment. No terminal or Android Studio is needed on your phone.

## Add the two files to the GitHub repository

1. Open the `Judah` repository: https://github.com/simmonsjudahfpg-lab/Judah
2. Use **Add file → Upload files** and upload `RIVL-mobile-project.zip` to the repository root. Commit the upload.
3. Use **Add file → Create new file**. Set the filename to `.github/workflows/build-rivl-apk.yml`.
4. Open the supplied `build-rivl-apk.yml`, copy its full contents into the GitHub editor and commit it.

Keep the ZIP at the repository root with this exact filename: `RIVL-mobile-project.zip`.

## Run the APK build

1. Open the repository's **Actions** tab.
2. Choose **Build RIVL Android APK**.
3. Select **Run workflow**.
4. When it finishes successfully, open that run and download the `rivl-android-debug-apk` artifact. Extract it to get `app-debug.apk`.

## Important app connection note

The APK can be compiled without a hosted backend, but sign-in, accounts, friends, competitions, messages and uploads need the RIVL Python API deployed over HTTPS. Before expecting those features to work, add repository variable `RIVL_API_URL` with the API's HTTPS origin (no trailing `/api`). Health Connect additionally needs `RIVL_PRIVACY_URL` set to the public HTTPS privacy-policy page. These URLs are not invented or prefilled in this bundle.

The APK is a debug build for direct testing, not a Play Store release. Android may show its normal warning when installing an APK downloaded outside the Play Store. The native Health Connect integration still needs testing on the actual phone after installation.
