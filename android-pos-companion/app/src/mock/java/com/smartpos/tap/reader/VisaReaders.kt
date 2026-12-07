package com.smartpos.tap.reader

import android.content.Context
import com.smartpos.tap.data.DeviceConfig

/** "mock" build: the Visa SDK is not included, so only simulated taps work. */
object VisaReaders {
    @Suppress("UNUSED_PARAMETER")
    fun create(context: Context, config: DeviceConfig): CardReader? = null
}
