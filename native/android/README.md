# Android Health Connect native extension

`RIVLHealthConnectPlugin.kt` is RIVL's own Health Connect bridge. It checks
Health Connect availability (`getStatus`), requests exactly three read
permissions in one Health Connect screen (`requestPermissions`: steps,
distance, exercise sessions), and reads `ExerciseSessionRecord` entries with
their associated distance records (`readWorkouts`).

This exists because `@capacitor/health-fitness` 1.0.5 cannot do those jobs on
Android: its `getWorkoutData()` is iOS-only, it exposes no availability or
granted-permission check, and its `requestHealthPermissions()` failed on a
Galaxy A55 with "There was an error requesting the variable permissions". The
plugin is still used for daily steps (`getData` with the `STEPS` variable),
and as a fallback permission request in older APKs without this bridge.

The configure-native script installs these source files, registers the plugin,
adds the Health Connect client dependency, writes
`android/healthfitness.config.json` (plugin variables `STEPS`/`DISTANCE`,
read-only, no groups), and declares exactly `READ_STEPS`, `READ_DISTANCE` and
`READ_EXERCISE` outside `<application>` in the manifest after
`npx cap add android` has generated the Android project.

This native source must still be compiled with the Android SDK and tested on a
real device (Galaxy A55). Health Connect may be unavailable or contain no
records, and each user controls the granted data types. Do not claim wearable
support (CMF Watch, Garmin, ...) until that data path is tested end to end.
