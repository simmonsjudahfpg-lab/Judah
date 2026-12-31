package com.rivl.app

import androidx.health.connect.client.HealthConnectClient
import androidx.health.connect.client.permission.HealthPermission
import androidx.health.connect.client.records.DistanceRecord
import androidx.health.connect.client.records.ExerciseSessionRecord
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

@CapacitorPlugin(name = "RIVLHealthConnect")
class RIVLHealthConnectPlugin : Plugin() {
    @PluginMethod
    fun requestWorkoutReadPermission(call: PluginCall) {
        val host = activity as? MainActivity
        if (host == null) {
            call.reject("RIVL could not open the Health Connect permission screen.")
            return
        }
        host.requestExerciseReadPermission { granted ->
            val result = JSObject().put("granted", granted)
            call.resolve(result)
        }
    }

    @PluginMethod
    fun readWorkouts(call: PluginCall) {
        val days = (call.getInt("days") ?: 30).coerceIn(1, 90)
        CoroutineScope(Dispatchers.IO).launch {
            try {
                val context = context
                if (HealthConnectClient.getSdkStatus(context, "com.google.android.apps.healthdata") != HealthConnectClient.SDK_AVAILABLE) {
                    throw IllegalStateException("Health Connect is not available on this device. Install or update Health Connect and try again.")
                }
                val client = HealthConnectClient.getOrCreate(context)
                val exercisePermission = HealthPermission.getReadPermission(ExerciseSessionRecord::class)
                val distancePermission = HealthPermission.getReadPermission(DistanceRecord::class)
                val granted = client.permissionController.getGrantedPermissions()
                if (exercisePermission !in granted) {
                    throw SecurityException("RIVL does not have permission to read workouts from Health Connect.")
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

                val distanceRows = if (distancePermission in granted) {
                    client.readRecords(
                        ReadRecordsRequest<DistanceRecord>(
                            timeRangeFilter = TimeRangeFilter.between(start, end),
                            pageSize = 1000
                        )
                    ).records
                } else emptyList()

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
                        .put("title", "${sport.replaceFirstChar { it.uppercase() }} · Health Connect")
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
                    call.reject(error.message ?: "Could not read Health Connect workouts.")
                }
            }
        }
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
