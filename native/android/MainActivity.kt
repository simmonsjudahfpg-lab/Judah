package com.rivl.app

import android.content.Intent
import android.net.Uri
import android.os.Bundle
import androidx.health.connect.client.permission.HealthPermission
import androidx.health.connect.client.PermissionController
import androidx.health.connect.client.records.DistanceRecord
import androidx.health.connect.client.records.ExerciseSessionRecord
import androidx.health.connect.client.records.StepsRecord
import com.getcapacitor.BridgeActivity

class MainActivity : BridgeActivity() {
    private var permissionCallback: ((Set<String>) -> Unit)? = null

    // One Health Connect permission screen for exactly the three read
    // permissions declared in the manifest (READ_STEPS, READ_DISTANCE,
    // READ_EXERCISE). Requesting them together avoids the separate
    // variable-permission flow that errored on the Galaxy A55.
    private val healthPermissionLauncher = registerForActivityResult(
        PermissionController.createRequestPermissionResultContract()
    ) { grantedPermissions ->
        // Clear before invoking so a re-entrant request cannot be wiped
        // out by this result. Note: if Android recreates this activity
        // while the Health Connect screen is open, this callback field is
        // lost with the old instance and the result is dropped here; the
        // JS side polls granted status to complete the flow in that case.
        val callback = permissionCallback
        permissionCallback = null
        callback?.invoke(grantedPermissions)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        registerPlugin(RIVLHealthConnectPlugin::class.java)
        registerPlugin(RIVLSessionStoragePlugin::class.java)
        super.onCreate(savedInstanceState)
        openHealthPrivacyPolicy(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        openHealthPrivacyPolicy(intent)
    }

    private fun openHealthPrivacyPolicy(intent: Intent?) {
        val action = intent?.action ?: return
        if (action == "androidx.health.ACTION_SHOW_PERMISSIONS_RATIONALE" ||
            action == "android.intent.action.VIEW_PERMISSION_USAGE") {
            val url = try { getString(R.string.rivl_privacy_policy_url) } catch (_: Exception) { "" }
            if (url.startsWith("https://")) {
                startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
            }
        }
    }

    fun requestHealthReadPermissions(callback: (Set<String>) -> Unit) {
        permissionCallback = callback
        healthPermissionLauncher.launch(
            setOf(
                HealthPermission.getReadPermission(StepsRecord::class),
                HealthPermission.getReadPermission(DistanceRecord::class),
                HealthPermission.getReadPermission(ExerciseSessionRecord::class)
            )
        )
    }

    // Kept for older web bundles that still call the exercise-only flow.
    fun requestExerciseReadPermission(callback: (Boolean) -> Unit) {
        requestHealthReadPermissions { granted ->
            callback(HealthPermission.getReadPermission(ExerciseSessionRecord::class) in granted)
        }
    }
}
