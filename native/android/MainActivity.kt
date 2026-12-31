package com.rivl.app

import android.content.Intent
import android.net.Uri
import android.os.Bundle
import androidx.health.connect.client.permission.HealthPermission
import androidx.health.connect.client.permission.PermissionController
import androidx.health.connect.client.records.ExerciseSessionRecord
import com.getcapacitor.BridgeActivity

class MainActivity : BridgeActivity() {
    private var permissionCallback: ((Boolean) -> Unit)? = null

    private val healthPermissionLauncher = registerForActivityResult(
        PermissionController.createRequestPermissionResultContract()
    ) { grantedPermissions ->
        val required = HealthPermission.getReadPermission(ExerciseSessionRecord::class)
        permissionCallback?.invoke(required in grantedPermissions)
        permissionCallback = null
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        registerPlugin(RIVLHealthConnectPlugin::class.java)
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

    fun requestExerciseReadPermission(callback: (Boolean) -> Unit) {
        permissionCallback = callback
        healthPermissionLauncher.launch(
            setOf(HealthPermission.getReadPermission(ExerciseSessionRecord::class))
        )
    }
}
