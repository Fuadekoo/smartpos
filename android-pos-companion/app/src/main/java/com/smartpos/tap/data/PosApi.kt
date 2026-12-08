package com.smartpos.tap.data

import java.io.IOException
import java.math.BigDecimal
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject

/** What the payment flow needs from the server (faked in unit tests). */
interface PaymentBackend {
    suspend fun claim(paymentId: String, deviceId: String): TapCharge
    suspend fun report(paymentId: String, deviceId: String, report: ResultReport): PaymentStatus
    suspend fun status(paymentId: String): PaymentStatus
}

/**
 * The SmartPOS API. The access token stays in memory; the refresh token is
 * kept in [SecureStore] and used once when the access token expires.
 */
class PosApi(
    private val store: SecureStore,
    private val settings: AppSettings,
) : PaymentBackend {
    private val http = OkHttpClient.Builder()
        .connectTimeout(10, TimeUnit.SECONDS)
        .readTimeout(20, TimeUnit.SECONDS)
        .writeTimeout(20, TimeUnit.SECONDS)
        .build()
    private val json = "application/json; charset=utf-8".toMediaType()
    private val refreshLock = Mutex()

    @Volatile private var accessToken: String? = null

    val isSignedIn: Boolean get() = store.get(REFRESH_TOKEN) != null

    // --- Auth ---------------------------------------------------------------

    suspend fun login(serverUrl: String, identifier: String, password: String): SignedInUser {
        settings.serverUrl = serverUrl.trimEnd('/')
        val data = call(
            "POST",
            "/auth/login",
            JSONObject().put("identifier", identifier).put("password", password),
            auth = false,
        ) as JSONObject
        saveTokens(data)
        return user(data.getJSONObject("user"))
    }

    suspend fun me(): SignedInUser = user(call("GET", "/auth/me") as JSONObject)

    suspend fun logout() {
        val refresh = store.get(REFRESH_TOKEN)
        try {
            if (refresh != null) {
                call("POST", "/auth/logout", JSONObject().put("refreshToken", refresh), auth = false)
            }
        } catch (_: Exception) {
            // Signing out locally still works offline.
        } finally {
            accessToken = null
            store.put(REFRESH_TOKEN, null)
        }
    }

    // --- Tap to phone -------------------------------------------------------

    suspend fun deviceConfig(deviceId: String): DeviceConfig {
        val d = call("GET", "/payments/device-config?deviceId=${enc(deviceId)}") as JSONObject
        return DeviceConfig(
            mode = d.getString("mode"),
            testMode = d.getBoolean("testMode"),
            providerMode = d.getString("providerMode"),
            merchantId = d.optStringOrNull("merchantId"),
            merchantSecret = d.optStringOrNull("merchantSecret"),
            currency = d.getString("currency"),
            claimMinutes = d.getInt("claimMinutes"),
            resultMinutes = d.getInt("resultMinutes"),
            terminalName = d.optJSONObject("terminal")?.optStringOrNull("name"),
            terminalBranch = d.optJSONObject("terminal")?.optJSONObject("branch")?.optStringOrNull("name"),
        )
    }

    // --- Terminal (Settings → Terminals) --------------------------------------

    /** Connects this phone with the one-time code shown in Settings → Terminals. */
    suspend fun pair(code: String, deviceId: String, name: String?, model: String, osVersion: String, appVersion: String): PairedTerminal {
        val body = JSONObject()
            .put("code", code)
            .put("deviceId", deviceId)
            .put("model", model.take(100))
            .put("osVersion", osVersion.take(40))
            .put("appVersion", appVersion.take(40))
        name?.takeIf { it.isNotBlank() }?.let { body.put("name", it.trim().take(80)) }
        val d = call("POST", "/devices/pair", body) as JSONObject
        return PairedTerminal(
            id = d.getString("id"),
            name = d.getString("name"),
            branchName = d.optJSONObject("branch")?.optStringOrNull("name"),
        )
    }

    /** "I am alive": shown live in Settings → Terminals. */
    suspend fun heartbeat(deviceId: String, beat: Heartbeat) {
        val body = JSONObject()
            .put("deviceId", deviceId)
            .put("state", beat.state)
            .put("readerReady", beat.readerReady)
            .put("problems", JSONArray(beat.problems.map { it.take(160) }.take(10)))
            .put("appVersion", beat.appVersion.take(40))
            .put("model", beat.model.take(100))
            .put("osVersion", beat.osVersion.take(40))
        beat.paymentId?.let { body.put("paymentId", it) }
        beat.readerName?.let { body.put("readerName", it.take(60)) }
        beat.batteryPercent?.let { body.put("batteryPercent", it) }
        beat.charging?.let { body.put("charging", it) }
        call("POST", "/devices/heartbeat", body)
    }

    suspend fun pending(deviceId: String): List<TapCharge> {
        val rows = call("GET", "/payments/pending?deviceId=${enc(deviceId)}") as JSONArray
        return (0 until rows.length()).map { charge(rows.getJSONObject(it)) }
    }

    override suspend fun claim(paymentId: String, deviceId: String): TapCharge =
        charge(call("POST", "/payments/$paymentId/claim", JSONObject().put("deviceId", deviceId)) as JSONObject)

    override suspend fun report(paymentId: String, deviceId: String, report: ResultReport): PaymentStatus {
        val body = JSONObject().put("deviceId", deviceId).put("result", report.result)
        report.transactionId?.let { body.put("transactionId", it) }
        report.authCode?.let { body.put("authCode", it) }
        report.last4?.let { body.put("last4", it) }
        report.cardBrand?.let { body.put("cardBrand", it) }
        report.amount?.let { body.put("amount", it) }
        report.currency?.let { body.put("currency", it) }
        report.errorCode?.let { body.put("errorCode", it) }
        report.message?.let { body.put("message", it) }
        return status(call("POST", "/payments/$paymentId/result", body) as JSONObject)
    }

    override suspend fun status(paymentId: String): PaymentStatus =
        status(call("GET", "/payments/$paymentId") as JSONObject)

    // --- Plumbing -----------------------------------------------------------

    private suspend fun call(method: String, path: String, body: JSONObject? = null, auth: Boolean = true): Any {
        if (auth && accessToken == null) refresh()
        val first = send(method, path, body, auth)
        if (first.first != 401 || !auth) return unwrap(first)
        refresh(force = true)
        return unwrap(send(method, path, body, auth))
    }

    private suspend fun send(method: String, path: String, body: JSONObject?, auth: Boolean): Pair<Int, String> =
        withContext(Dispatchers.IO) {
            val request = Request.Builder()
                .url(settings.serverUrl + path)
                .header("Accept", "application/json")
                .header("Cache-Control", "no-store")
                .apply {
                    if (auth) accessToken?.let { header("Authorization", "Bearer $it") }
                    when (method) {
                        "GET" -> get()
                        else -> method(method, (body ?: JSONObject()).toString().toRequestBody(json))
                    }
                }
                .build()
            try {
                http.newCall(request).execute().use { res -> res.code to (res.body?.string() ?: "") }
            } catch (e: IOException) {
                throw NetworkException(e)
            }
        }

    private fun unwrap(response: Pair<Int, String>): Any {
        val (code, text) = response
        val parsed = try {
            JSONObject(text)
        } catch (_: Exception) {
            throw ApiException(code, "BAD_RESPONSE", "Unexpected answer from the server ($code)")
        }
        if (code in 200..299) return parsed.opt("data") ?: JSONObject.NULL
        val error = parsed.optJSONObject("error")
        throw ApiException(
            code,
            error?.optString("code")?.ifEmpty { null } ?: "HTTP_$code",
            error?.optString("message")?.ifEmpty { null } ?: "Request failed ($code)",
        )
    }

    private suspend fun refresh(force: Boolean = false) = refreshLock.withLock {
        if (!force && accessToken != null) return@withLock
        val token = store.get(REFRESH_TOKEN)
            ?: throw ApiException(401, "SIGNED_OUT", "Please sign in")
        val result = send("POST", "/auth/refresh", JSONObject().put("refreshToken", token), auth = false)
        if (result.first == 401) {
            store.put(REFRESH_TOKEN, null)
            throw ApiException(401, "SIGNED_OUT", "Your session ended. Please sign in again.")
        }
        saveTokens(unwrap(result) as JSONObject)
    }

    private fun saveTokens(data: JSONObject) {
        accessToken = data.getString("accessToken")
        store.put(REFRESH_TOKEN, data.getString("refreshToken"))
    }

    private fun user(u: JSONObject) = SignedInUser(
        id = u.getString("id"),
        name = "${u.optString("firstName")} ${u.optString("lastName")}".trim(),
    )

    private fun charge(c: JSONObject) = TapCharge(
        paymentId = c.getString("paymentId"),
        amount = BigDecimal(c.getString("amount")),
        currency = c.getString("currency"),
        invoiceNumber = c.optStringOrNull("invoiceNumber"),
        cashier = c.optString("cashier"),
        claimedByThisDevice = c.optBoolean("claimedByThisDevice", false),
    )

    private fun status(p: JSONObject) = PaymentStatus(
        id = p.getString("id"),
        status = p.getString("status"),
        outcome = p.getString("outcome"),
        amount = p.getString("amount"),
        currency = p.getString("currency"),
        errorCode = p.optStringOrNull("errorCode"),
        errorMessage = p.optStringOrNull("errorMessage"),
    )

    private fun enc(value: String) = java.net.URLEncoder.encode(value, "UTF-8")

    private companion object {
        const val REFRESH_TOKEN = "refresh_token"
    }
}

internal fun JSONObject.optStringOrNull(name: String): String? =
    if (isNull(name)) null else optString(name).ifEmpty { null }
