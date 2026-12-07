package com.smartpos.tap.reader

import android.content.Context
import android.content.pm.PackageManager
import android.nfc.NfcAdapter
import android.os.Build
import android.provider.Settings

/**
 * The phone checks from Visa's "Compatibility Requirements for Android
 * Devices" that an app can see. The SDK and the Tap to Pay Ready app run
 * their own (Play Integrity, hardware keystore, rooting), so passing these
 * does not guarantee the phone is accepted.
 */
object Compatibility {
    const val TAP_TO_PAY_READY_APP = "com.visa.kic.app.kernel"

    fun problems(context: Context): List<String> = buildList {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) {
            add("Android 12 or later is required (this phone has Android ${Build.VERSION.RELEASE}).")
        }
        val nfc = NfcAdapter.getDefaultAdapter(context)
        when {
            nfc == null -> add("This phone has no NFC chip.")
            !nfc.isEnabled -> add("Turn on NFC in the phone settings.")
        }
        if (!installed(context, TAP_TO_PAY_READY_APP)) {
            add("Install Visa's \"Tap to Pay Ready\" app from Google Play.")
        }
        if (Settings.Global.getInt(context.contentResolver, Settings.Global.DEVELOPMENT_SETTINGS_ENABLED, 0) != 0) {
            add("Turn off Developer options.")
        }
        if (Settings.Global.getInt(context.contentResolver, Settings.Global.AUTO_TIME, 1) == 0) {
            add("Turn on automatic date and time.")
        }
    }

    private fun installed(context: Context, pkg: String): Boolean = try {
        context.packageManager.getPackageInfo(pkg, 0)
        true
    } catch (_: PackageManager.NameNotFoundException) {
        false
    }
}
