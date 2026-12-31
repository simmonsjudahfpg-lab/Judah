# Android Health Connect native extension

`RIVLHealthConnectPlugin.kt` reads ExerciseSessionRecord entries and their associated distance records from Health Connect. The app also uses `@capacitor/health-fitness` for daily steps. The permission screen requests read-only access.

The configure-native script installs these source files, registers the plugin, adds the Health Connect client dependency and declares `READ_EXERCISE` after `npx cap add android` has generated the Android project.

This native source must still be compiled with the Android SDK and tested on a real device. Health Connect may be unavailable or contain no records, and each user controls the granted data types.
