package com.rivl.app

import androidx.health.connect.client.HealthConnectClient
import androidx.health.connect.client.permission.HealthPermission
import androidx.health.connect.client.records.DistanceRecord
import androidx.health.connect.client.records.ExerciseSessionRecord
import androidx.health.connect.client.records.StepsRecord
import androidx.health.connect.client.request.ReadRecordsRequest
import androidx.health.connect.client.time.TimeRangeFilter
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.time.Duration
import java.time.Instant
import java.util.concurrent.atomic.AtomicBoolean

/**
 * RIVL's own Health Connect bridge.
 *
 * @capacitor/health-fitness 1.0.5 has no workout query on Android
 * (getWorkoutData is iOS-only) and no availability/granted-permission
 * check, and its requestHealthPermissions() errored on a Galaxy A55.
 * So availability, the permission request, and workout/distance reads
 * live here; daily steps still come from the plugin's getData().
 * Only three read permissions are ever requested: steps, distance and
 * exercise sessions. This still needs a physical-device test.
 */
@CapacitorPlugin(name = "RIVLHealthConnect")
class RIVLHealthConnectPlugin : Plugin() {

    // Guards against a double-tap launching two permission screens and
    // overwriting the single activity callback, which would strand the
    // first JS promise forever.
    private val permissionRequestInFlight = AtomicBoolean(false)

    private fun sdkStatus(): Int =
        HealthConnectClient.getSdkStatus(context, "com.google.android.apps.healthdata")

    private fun sdkStatusName(status: Int): String = when (status) {
        HealthConnectClient.SDK_AVAILABLE -> "available"
        HealthConnectClient.SDK_UNAVAILABLE_PROVIDER_UPDATE_REQUIRED -> "provider_update_required"
        else -> "unavailable"
    }

    private fun grantedObject(granted: Set<String>): JSObject = JSObject()
        .put("steps", HealthPermission.getReadPermission(StepsRecord::class) in granted)
        .put("distance", HealthPermission.getReadPermission(DistanceRecord::class) in granted)
        .put("exercise", HealthPermission.getReadPermission(ExerciseSessionRecord::class) in granted)

    @PluginMethod
    fun getStatus(call: PluginCall) {
        val status = sdkStatus()
        if (status != HealthConnectClient.SDK_AVAILABLE) {
            call.resolve(
                JSObject()
                    .put("available", false)
                    .put("sdkStatus", sdkStatusName(status))
                    .put("granted", grantedObject(emptySet()))
            )
            return
        }
        CoroutineScope(Dispatchers.IO).launch {
            try {
                val granted = HealthConnectClient.getOrCreate(context)
                    .permissionController.getGrantedPermissions()
                withContext(Dispatchers.Main) {
                    call.resolve(
                        JSObject()
                            .put("available", true)
                            .put("sdkStatus", "available")
                            .put("granted", grantedObject(granted))
                    )
                }
            } catch (error: Exception) {
                withContext(Dispatchers.Main) {
                    call.reject(
                        error.message ?: "Could not check Health Connect permissions.",
                        "HC_STATUS_ERROR"
                    )
                }
            }
        }
    }

    // Deliberately NOT named requestPermissions: that is Capacitor's own
    // permission-alias contract on the Plugin base class. Overriding it
    // for a custom Health Connect flow risks dispatch confusion; the JS
    // side calls this name, and the override below only keeps older web
    // bundles working.
    @PluginMethod
    fun requestHealthPermissions(call: PluginCall) {
        val status = sdkStatus()
        if (status != HealthConnectClient.SDK_AVAILABLE) {
            call.reject(
                "Health Connect is not available on this device. Install or update Health Connect and try again.",
                "HC_UNAVAILABLE"
            )
            return
        }
        val host = activity as? MainActivity
        if (host == null) {
            call.reject("RIVL could not open the Health Connect permission screen.", "HC_UNAVAILABLE")
            return
        }
        if (!permissionRequestInFlight.compareAndSet(false, true)) {
            call.reject(
                "A Health Connect permission request is already open. Finish it, then try again.",
                "HC_REQUEST_IN_FLIGHT"
            )
            return
        }
        // Retain the call across the activity-result round trip, and launch
        // on the main thread: plugin methods run on Capacitor's task
        // thread, and ActivityResultLauncher.launch is a UI operation.
        // Without this, a lost result left the JS promise unsettled and
        // the UI stuck on "Waiting for the health permission screen" even
        // after the user granted access in Health Connect.
        bridge.saveCall(call)
        host.runOnUiThread {
            try {
                host.requestHealthReadPermissions { granted ->
                    permissionRequestInFlight.set(false)
                    bridge.releaseCall(call)
                    call.resolve(JSObject().put("granted", grantedObject(granted)))
                }
            } catch (error: Exception) {
                permissionRequestInFlight.set(false)
                bridge.releaseCall(call)
                call.reject(
                    error.message ?: "RIVL could not open the Health Connect permission screen.",
                    "HC_UNAVAILABLE"
                )
            }
        }
    }

    @PluginMethod
    override fun requestPermissions(call: PluginCall) {
        requestHealthPermissions(call)
    }

    // Kept for older web bundles that still call the exercise-only flow.
    @PluginMethod
    fun requestWorkoutReadPermission(call: PluginCall) {
        val host = activity as? MainActivity
        if (host == null) {
            call.reject("RIVL could not open the Health Connect permission screen.", "HC_UNAVAILABLE")
            return
        }
        bridge.saveCall(call)
        host.runOnUiThread {
            try {
                host.requestExerciseReadPermission { granted ->
                    bridge.releaseCall(call)
                    call.resolve(JSObject().put("granted", granted))
                }
            } catch (error: Exception) {
                bridge.releaseCall(call)
                call.reject(
                    error.message ?: "RIVL could not open the Health Connect permission screen.",
                    "HC_UNAVAILABLE"
                )
            }
        }
    }

    @PluginMethod
    fun readWorkouts(call: PluginCall) {
        val days = (call.getInt("days") ?: 30).coerceIn(1, 90)
        CoroutineScope(Dispatchers.IO).launch {
            try {
                if (sdkStatus() != HealthConnectClient.SDK_AVAILABLE) {
                    withContext(Dispatchers.Main) {
                        call.reject(
                            "Health Connect is not available on this device. Install or update Health Connect and try again.",
                            "HC_UNAVAILABLE"
                        )
                    }
                    return@launch
                }
                val client = HealthConnectClient.getOrCreate(context)
                val exercisePermission = HealthPermission.getReadPermission(ExerciseSessionRecord::class)
                val distancePermission = HealthPermission.getReadPermission(DistanceRecord::class)
                val granted = client.permissionController.getGrantedPermissions()
                if (exercisePermission !in granted) {
                    withContext(Dispatchers.Main) {
                        call.reject(
                            "RIVL does not have permission to read workouts from Health Connect.",
                            "HC_PERMISSION_DENIED"
                        )
                    }
                    return@launch
                }

                val end = Instant.now()
                val start = end.minus(Duration.ofDays(days.toLong()))
                val records = mutableListOf<ExerciseSessionRecord>()
                var pageToken: String? = null
                do {
                    val page = client.readRecords(
                        ReadRecordsRequest<ExerciseSessionRecord>(
                            timeRangeFilter = TimeRangeFilter.between(start, end),
                            pageSize = 500,
                            pageToken = pageToken
                        )
                    )
                    records.addAll(page.records)
                    pageToken = page.pageToken
                } while (pageToken != null && records.size < 3000)

                val distanceRows = mutableListOf<DistanceRecord>()
                if (distancePermission in granted) {
                    var distanceToken: String? = null
                    do {
                        val page = client.readRecords(
                            ReadRecordsRequest<DistanceRecord>(
                                timeRangeFilter = TimeRangeFilter.between(start, end),
                                pageSize = 1000,
                                pageToken = distanceToken
                            )
                        )
                        distanceRows.addAll(page.records)
                        distanceToken = page.pageToken
                    } while (distanceToken != null && distanceRows.size < 10000)
                }

                val output = JSArray()
                for (record in records) {
                    val distanceKm = distanceRows
                        .filter { it.startTime >= record.startTime && it.endTime <= record.endTime }
                        .sumOf { it.distance.inMeters } / 1000.0
                    val duration = Duration.between(record.startTime, record.endTime).toMinutes().coerceAtLeast(1)
                    val sport = sportFor(record.exerciseType)
                    val item = JSObject()
                        .put("source_id", "health-connect:${record.metadata.id}")
                        .put("sport", sport)
                        .put("metric", if (distanceKm > 0.001) "distance_km" else "sessions")
                        .put("value", if (distanceKm > 0.001) distanceKm else 1)
                        .put("title", "${labelFor(sport)} · Health Connect")
                        .put("duration_min", duration)
                        .put("started_at", record.startTime.toString())
                        .put("source_name", record.metadata.dataOrigin.packageName)
                    output.put(item)
                }
                withContext(Dispatchers.Main) {
                    call.resolve(JSObject().put("activities", output))
                }
            } catch (error: Exception) {
                withContext(Dispatchers.Main) {
                    call.reject(error.message ?: "Could not read Health Connect workouts.", "HC_READ_ERROR")
                }
            }
        }
    }

    private fun labelFor(sport: String): String = when (sport) {
        "krav_maga" -> "Krav Maga"
        "gym" -> "Gym"
        "bodyweight" -> "Bodyweight"
        "other" -> "Workout"
        else -> sport.replaceFirstChar { it.uppercase() }
    }

    private fun sportFor(type: Int): String = when (type) {
        ExerciseSessionRecord.EXERCISE_TYPE_RUNNING,
        ExerciseSessionRecord.EXERCISE_TYPE_RUNNING_TREADMILL -> "running"
        ExerciseSessionRecord.EXERCISE_TYPE_WALKING,
        ExerciseSessionRecord.EXERCISE_TYPE_HIKING -> "walking"
        ExerciseSessionRecord.EXERCISE_TYPE_BIKING,
        ExerciseSessionRecord.EXERCISE_TYPE_BIKING_STATIONARY -> "cycling"
        ExerciseSessionRecord.EXERCISE_TYPE_SWIMMING_OPEN_WATER,
        ExerciseSessionRecord.EXERCISE_TYPE_SWIMMING_POOL -> "swimming"
        ExerciseSessionRecord.EXERCISE_TYPE_SOCCER -> "football"
        ExerciseSessionRecord.EXERCISE_TYPE_TENNIS -> "tennis"
        ExerciseSessionRecord.EXERCISE_TYPE_STRENGTH_TRAINING,
        ExerciseSessionRecord.EXERCISE_TYPE_WEIGHTLIFTING -> "gym"
        ExerciseSessionRecord.EXERCISE_TYPE_MARTIAL_ARTS,
        ExerciseSessionRecord.EXERCISE_TYPE_BOXING -> "krav_maga"
        ExerciseSessionRecord.EXERCISE_TYPE_CALISTHENICS -> "bodyweight"
        else -> "other"
    }
}
