package com.rivl.app

import android.content.Context
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin

/**
 * Durable sign-in storage backed by app-private SharedPreferences.
 *
 * The session token used to live only in WebView localStorage, which
 * Android may evict under storage pressure and which is not a reliable
 * place for a credential that must survive restarts and app updates.
 * SharedPreferences in MODE_PRIVATE survives both; it is removed on
 * uninstall or clear-data, as expected. No new dependency is needed
 * (this mirrors what @capacitor/preferences does on Android).
 *
 * Only the two known keys are accepted, so this bridge can never become
 * a general-purpose storage backdoor for arbitrary web content.
 */
@CapacitorPlugin(name = "RIVLSessionStorage")
class RIVLSessionStoragePlugin : Plugin() {

    private val allowedKeys = setOf("rivl_token", "rivl_identity")

    private fun prefs() =
        context.getSharedPreferences("rivl_session", Context.MODE_PRIVATE)

    private fun checkedKey(call: PluginCall): String? {
        val key = call.getString("key")?.trim().orEmpty()
        if (key !in allowedKeys) {
            call.reject("Unsupported session storage key.", "SESSION_STORAGE_KEY")
            return null
        }
        return key
    }

    @PluginMethod
    fun get(call: PluginCall) {
        val key = checkedKey(call) ?: return
        val value = prefs().getString(key, null)
        val result = JSObject()
        if (value.isNullOrEmpty()) result.put("value", JSObject.NULL)
        else result.put("value", value)
        call.resolve(result)
    }

    @PluginMethod
    fun set(call: PluginCall) {
        val key = checkedKey(call) ?: return
        val value = call.getString("value")?.trim().orEmpty()
        if (value.isEmpty() || value.length > 512) {
            call.reject("Invalid session storage value.", "SESSION_STORAGE_VALUE")
            return
        }
        // commit(), not apply(): a sign-in must be on disk before we tell
        // JS it is saved, even if Android kills the process right after.
        val saved = prefs().edit().putString(key, value).commit()
        if (!saved) {
            call.reject("Could not save the session on this device.", "SESSION_STORAGE_WRITE")
            return
        }
        call.resolve()
    }

    @PluginMethod
    fun remove(call: PluginCall) {
        val key = checkedKey(call) ?: return
        val removed = prefs().edit().remove(key).commit()
        if (!removed) {
            call.reject("Could not clear the session on this device.", "SESSION_STORAGE_WRITE")
            return
        }
        call.resolve()
    }
}
