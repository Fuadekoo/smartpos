package com.smartpos.tap

import android.app.Application
import com.smartpos.tap.data.AppSettings
import com.smartpos.tap.data.PosApi
import com.smartpos.tap.data.PrefsPaymentJournal
import com.smartpos.tap.data.SecureStore

/** Holds the app-wide objects (one API client, one journal). */
class TapApp : Application() {
    lateinit var settings: AppSettings
        private set
    lateinit var store: SecureStore
        private set
    lateinit var api: PosApi
        private set
    lateinit var coordinator: PaymentCoordinator
        private set

    override fun onCreate() {
        super.onCreate()
        settings = AppSettings(this)
        store = SecureStore(this)
        api = PosApi(store, settings)
        coordinator = PaymentCoordinator(api, PrefsPaymentJournal(this), settings.deviceId)
    }
}
