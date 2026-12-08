package com.smartpos.tap

import android.app.Activity
import android.app.Application
import android.content.Intent
import android.net.ConnectivityManager
import android.net.Network
import android.os.BatteryManager
import android.os.Build
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.smartpos.tap.data.ApiException
import com.smartpos.tap.data.DeviceConfig
import com.smartpos.tap.data.Heartbeat
import com.smartpos.tap.data.NetworkException
import com.smartpos.tap.data.PaymentStatus
import com.smartpos.tap.data.SignedInUser
import com.smartpos.tap.data.TapCharge
import com.smartpos.tap.reader.CardReader
import com.smartpos.tap.reader.Eligibility
import com.smartpos.tap.reader.MockCardReader
import com.smartpos.tap.reader.ReaderResult
import com.smartpos.tap.reader.VisaReaders
import kotlinx.coroutines.Job
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.receiveAsFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONObject

sealed interface Screen {
    data object Loading : Screen
    data class Login(val serverUrl: String, val error: String? = null, val busy: Boolean = false) : Screen
    /** Connect this phone with a code from Settings → Terminals (web app). */
    data class Pair(val suggestedName: String, val error: String? = null, val busy: Boolean = false) : Screen
    data class Setup(val problems: List<String>, val canEnroll: Boolean, val message: String? = null) : Screen
    data class Pending(val payments: List<TapCharge>, val offline: Boolean = false, val error: String? = null) : Screen
    data class Working(val text: String) : Screen
    data class Ready(val charge: TapCharge) : Screen
    data class Done(val status: PaymentStatus) : Screen
    data class Queued(val paymentId: String) : Screen
    data class Unknown(val paymentId: String, val reason: String) : Screen
    data class Problem(val message: String) : Screen
}

/** Asks the Activity to start the card reader (or the Visa enrollment). */
data class LaunchRequest(val intent: Intent, val requestCode: Int)

class TapViewModel(app: Application) : AndroidViewModel(app) {
    private val tapApp = app as TapApp
    private val api = tapApp.api
    private val coordinator = tapApp.coordinator
    private val deviceId = tapApp.settings.deviceId

    private val _screen = MutableStateFlow<Screen>(Screen.Loading)
    val screen: StateFlow<Screen> = _screen
    private val _user = MutableStateFlow<SignedInUser?>(null)
    val user: StateFlow<SignedInUser?> = _user
    private val _config = MutableStateFlow<DeviceConfig?>(null)
    val config: StateFlow<DeviceConfig?> = _config

    private val launches = Channel<LaunchRequest>(Channel.BUFFERED)
    val launchRequests = launches.receiveAsFlow()

    var reader: CardReader? = null
        private set
    private var poller: Job? = null
    /** Last eligibility check passed: the reader can take a tap. */
    private var readerReady = false
    /** Wakes the heartbeat loop early (the status changed). */
    private val beatNow = Channel<Unit>(Channel.CONFLATED)

    private val connectivity = app.getSystemService(ConnectivityManager::class.java)
    private val networkCallback = object : ConnectivityManager.NetworkCallback() {
        override fun onAvailable(network: Network) {
            // Back online: send any saved result, refresh the list.
            viewModelScope.launch {
                when (_screen.value) {
                    is Screen.Queued -> resume()
                    is Screen.Pending -> refreshPending()
                    else -> Unit
                }
            }
        }
    }

    init {
        connectivity?.registerDefaultNetworkCallback(networkCallback)
        viewModelScope.launch { start() }
        startHeartbeat()
    }

    override fun onCleared() {
        connectivity?.unregisterNetworkCallback(networkCallback)
    }

    private suspend fun start() {
        if (!api.isSignedIn) {
            _screen.value = Screen.Login(tapApp.settings.serverUrl)
            return
        }
        try {
            _user.value = api.me()
        } catch (e: ApiException) {
            if (e.status == 401) {
                _screen.value = Screen.Login(tapApp.settings.serverUrl, e.message)
                return
            }
        } catch (_: NetworkException) {
            // Offline: carry on; a saved result is kept until the server is back.
        }
        // A payment interrupted by a crash or restart comes first.
        if (!showFlow(coordinator.recover())) loadConfigAndList()
    }

    fun signIn(serverUrl: String, identifier: String, password: String) {
        _screen.value = Screen.Login(serverUrl, busy = true)
        viewModelScope.launch {
            try {
                _user.value = api.login(serverUrl, identifier, password)
                if (!showFlow(coordinator.recover())) loadConfigAndList()
            } catch (e: Exception) {
                _screen.value = Screen.Login(serverUrl, friendly(e))
            }
        }
    }

    // --- Connecting this phone (Settings → Terminals) ------------------------------

    private fun pairScreen(error: String? = null): Screen.Pair {
        poller?.cancel()
        reader = null
        readerReady = false
        _config.value = null
        return Screen.Pair(defaultTerminalName(), error)
    }

    /** Uses the one-time code from Settings → Terminals → Connect a terminal. */
    fun pair(code: String, name: String) {
        val current = _screen.value as? Screen.Pair ?: return
        _screen.value = current.copy(busy = true, error = null)
        viewModelScope.launch {
            try {
                api.pair(code.trim(), deviceId, name, phoneModel(), Build.VERSION.RELEASE, BuildConfig.VERSION_NAME)
                loadConfigAndList()
            } catch (e: Exception) {
                _screen.value = current.copy(busy = false, error = friendly(e))
            }
        }
    }

    // --- Heartbeat: live status in Settings → Terminals -----------------------------

    private fun startHeartbeat() {
        viewModelScope.launch {
            _screen
                .map { terminalStatus(it, readerReady, coordinator.currentPaymentId()) }
                .distinctUntilChanged()
                .collect { beatNow.trySend(Unit) }
        }
        viewModelScope.launch {
            while (isActive) {
                withTimeoutOrNull(HEARTBEAT_MS) { beatNow.receive() }
                sendHeartbeat()
            }
        }
    }

    private suspend fun sendHeartbeat() {
        if (!api.isSignedIn) return
        val screen = _screen.value
        val status = terminalStatus(screen, readerReady, coordinator.currentPaymentId()) ?: return
        val battery = getApplication<Application>().getSystemService(BatteryManager::class.java)
        try {
            api.heartbeat(
                deviceId,
                Heartbeat(
                    state = status.state,
                    paymentId = status.paymentId,
                    readerReady = status.readerReady,
                    readerName = reader?.name,
                    problems = status.problems,
                    batteryPercent = battery?.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY)?.takeIf { it in 0..100 },
                    charging = battery?.isCharging,
                    appVersion = BuildConfig.VERSION_NAME,
                    model = phoneModel(),
                    osVersion = Build.VERSION.RELEASE,
                ),
            )
        } catch (e: ApiException) {
            onTerminalRefused(e)
        } catch (_: Exception) {
            // Offline: the web app shows this phone as offline; nothing to do here.
        }
    }

    /**
     * The phone was disconnected or turned off in Settings → Terminals. Never
     * interrupts a payment in progress: its result must still reach the server.
     */
    private fun onTerminalRefused(e: ApiException) {
        if (e.code !in TERMINAL_REFUSALS) return
        if (coordinator.currentPaymentId() != null) return
        val screen = _screen.value
        if (screen !is Screen.Pending && screen !is Screen.Setup && screen !is Screen.Done) return
        tapApp.store.put(CONFIG_KEY, null)
        _screen.value = if (e.code == "DEVICE_NOT_PAIRED") pairScreen() else {
            poller?.cancel()
            Screen.Problem(friendly(e))
        }
    }

    private fun phoneModel(): String {
        val maker = Build.MANUFACTURER.replaceFirstChar { it.uppercase() }
        return if (Build.MODEL.startsWith(Build.MANUFACTURER, ignoreCase = true)) Build.MODEL else "$maker ${Build.MODEL}"
    }

    private fun defaultTerminalName() = phoneModel()

    fun signOut() {
        viewModelScope.launch {
            poller?.cancel()
            api.logout()
            tapApp.store.put(CONFIG_KEY, null)
            reader = null
            _user.value = null
            _screen.value = Screen.Login(tapApp.settings.serverUrl)
        }
    }

    /** Settings from the server; in sdk mode they include the Visa key (kept encrypted). */
    private suspend fun loadConfigAndList() {
        val config = try {
            api.deviceConfig(deviceId).also { tapApp.store.put(CONFIG_KEY, encode(it)) }
        } catch (e: ApiException) {
            if (e.code in TERMINAL_REFUSALS) tapApp.store.put(CONFIG_KEY, null)
            _screen.value = if (e.code == "DEVICE_NOT_PAIRED") pairScreen() else Screen.Problem(friendly(e))
            return
        } catch (_: NetworkException) {
            tapApp.store.get(CONFIG_KEY)?.let(::decode) ?: run {
                _screen.value = Screen.Problem("No connection to the server. Check the Wi-Fi and try again.")
                return
            }
        }
        _config.value = config
        reader = when (config.mode) {
            "mock" -> MockCardReader()
            else -> VisaReaders.create(getApplication(), config)
        }
        if (reader == null) {
            _screen.value = Screen.Problem(
                if (BuildConfig.HAS_VISA_SDK) {
                    "The server did not send the card reader keys. Ask an administrator to set VA_TAP_SECRET_KEY."
                } else {
                    "This is the test build (simulated taps only) but the server is in real card mode. Install the \"visa\" build."
                },
            )
            return
        }
        checkDevice()
    }

    /** Runs the phone checks (and Visa enrollment) before taking real cards. */
    fun checkDevice() {
        val r = reader ?: return
        val e = r.eligibility(getApplication())
        readerReady = e == Eligibility.Ready
        when (e) {
            Eligibility.Ready -> showPending()
            Eligibility.NeedsEnrollment -> _screen.value = Screen.Setup(emptyList(), canEnroll = true)
            is Eligibility.NotSupported -> _screen.value = Screen.Setup(e.problems, canEnroll = false)
        }
    }

    fun enroll(activity: Activity) {
        reader?.startEnrollment(activity)
    }

    fun onEnrollmentResult(enrolled: Boolean) {
        if (enrolled) {
            showPending()
        } else {
            _screen.value = Screen.Setup(emptyList(), canEnroll = true, message = "Enrollment did not finish. Try again.")
        }
    }

    private fun showPending() {
        _screen.value = Screen.Pending(emptyList())
        poller?.cancel()
        poller = viewModelScope.launch {
            while (isActive && _screen.value is Screen.Pending) {
                refreshPending()
                delay(3_000)
            }
        }
    }

    fun refreshPending() {
        viewModelScope.launch {
            val current = _screen.value as? Screen.Pending ?: return@launch
            _screen.value = try {
                Screen.Pending(api.pending(deviceId))
            } catch (_: NetworkException) {
                current.copy(offline = true)
            } catch (e: ApiException) {
                when {
                    e.status == 401 -> Screen.Login(tapApp.settings.serverUrl, e.message)
                    e.code == "DEVICE_NOT_PAIRED" -> pairScreen()
                    e.code in TERMINAL_REFUSALS -> Screen.Problem(friendly(e))
                    else -> current.copy(error = friendly(e))
                }
            }
        }
    }

    fun take(payment: TapCharge) {
        poller?.cancel()
        _screen.value = Screen.Working("Taking the payment…")
        viewModelScope.launch {
            if (!showFlow(coordinator.claim(payment.paymentId))) showPending()
        }
    }

    /** The cashier pressed "Charge": start the card reader once. */
    fun charge(activity: Activity, charge: TapCharge) {
        val r = reader ?: return
        val request = try {
            coordinator.chargeRequest(charge)
        } catch (e: IllegalStateException) {
            _screen.value = Screen.Problem(e.message ?: "This payment was already started")
            return
        }
        try {
            _screen.value = Screen.Working("Waiting for the card…")
            launches.trySend(LaunchRequest(r.chargeIntent(activity, request), r.chargeRequestCode))
        } catch (e: Exception) {
            // The reader could not even start: nothing was charged.
            viewModelScope.launch {
                showFlow(coordinator.onReaderResult(ReaderResult.Failed("READER_NOT_STARTED", e.message ?: "Reader error")))
            }
        }
    }

    fun onChargeResult(resultCode: Int, data: Intent?) {
        val r = reader
        val result = r?.parseCharge(resultCode, data)
            ?: ReaderResult.Unknown("The app restarted while the card was being read")
        _screen.value = Screen.Working("Sending the result…")
        viewModelScope.launch { showFlow(coordinator.onReaderResult(result)) }
    }

    /** Retries a saved result, or re-checks an unknown one with the server. */
    fun resume() {
        _screen.value = Screen.Working("Checking…")
        viewModelScope.launch { if (!showFlow(coordinator.recover())) showPending() }
    }

    /** Supervisor confirmed in the Business Center that nothing was charged. */
    fun confirmNotCharged() {
        _screen.value = Screen.Working("Sending…")
        viewModelScope.launch { showFlow(coordinator.confirmNotCharged()) }
    }

    fun backToList() {
        try {
            coordinator.forget()
        } catch (_: IllegalStateException) {
            return // a result still has to reach the server
        }
        if (reader == null) viewModelScope.launch { loadConfigAndList() } else showPending()
    }

    /** Returns false when there is nothing to show (go to the list). */
    private fun showFlow(state: FlowState): Boolean {
        _screen.value = when (state) {
            FlowState.Idle -> return false
            is FlowState.ReadyToCharge -> {
                if (reader == null) {
                    viewModelScope.launch { loadConfigAndList() }
                    return true
                }
                Screen.Ready(state.charge)
            }
            is FlowState.Finished -> Screen.Done(state.status)
            is FlowState.ResultQueued -> Screen.Queued(state.paymentId)
            is FlowState.Unknown -> Screen.Unknown(state.paymentId, state.reason)
            is FlowState.Refused -> Screen.Problem(state.message)
        }
        return true
    }

    private fun friendly(e: Exception): String = when (e) {
        is NetworkException -> "No connection to the server. Check the Wi-Fi and the server address."
        is ApiException -> e.message ?: "The server refused the request"
        else -> e.message ?: "Something went wrong"
    }

    private fun encode(c: DeviceConfig) = JSONObject()
        .put("mode", c.mode).put("testMode", c.testMode).put("providerMode", c.providerMode)
        .putOpt("merchantId", c.merchantId).putOpt("merchantSecret", c.merchantSecret)
        .put("currency", c.currency).put("claimMinutes", c.claimMinutes).put("resultMinutes", c.resultMinutes)
        .putOpt("terminalName", c.terminalName).putOpt("terminalBranch", c.terminalBranch)
        .toString()

    private fun decode(s: String): DeviceConfig? = try {
        val o = JSONObject(s)
        DeviceConfig(
            mode = o.getString("mode"),
            testMode = o.getBoolean("testMode"),
            providerMode = o.getString("providerMode"),
            merchantId = o.optString("merchantId").ifEmpty { null },
            merchantSecret = o.optString("merchantSecret").ifEmpty { null },
            currency = o.getString("currency"),
            claimMinutes = o.getInt("claimMinutes"),
            resultMinutes = o.getInt("resultMinutes"),
            terminalName = o.optString("terminalName").ifEmpty { null },
            terminalBranch = o.optString("terminalBranch").ifEmpty { null },
        )
    } catch (_: Exception) {
        null
    }

    private companion object {
        /** Device settings incl. the Visa secret key: encrypted with the Keystore. */
        const val CONFIG_KEY = "device_config"
        const val HEARTBEAT_MS = 20_000L
        /** The server refuses this phone as a terminal (see device.service.ts). */
        val TERMINAL_REFUSALS = setOf("DEVICE_NOT_PAIRED", "DEVICE_DISABLED", "BRANCH_ACCESS_DENIED")
    }
}
