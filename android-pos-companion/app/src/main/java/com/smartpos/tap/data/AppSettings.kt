package com.smartpos.tap.data

import android.content.Context
import com.smartpos.tap.BuildConfig
import java.util.UUID

/** Non-secret settings: server address and this install's device id. */
class AppSettings(context: Context) {
    private val prefs = context.getSharedPreferences("settings", Context.MODE_PRIVATE)

    var serverUrl: String
        get() = prefs.getString("server_url", null) ?: BuildConfig.DEFAULT_SERVER
        set(value) = prefs.edit().putString("server_url", value).apply()

    /**
     * A random id made once per install (not a hardware id). The server lets
     * only the device that claimed a payment report its result.
     */
    val deviceId: String
        get() = prefs.getString("device_id", null)
            ?: "android-${UUID.randomUUID()}".also { prefs.edit().putString("device_id", it).apply() }
}
