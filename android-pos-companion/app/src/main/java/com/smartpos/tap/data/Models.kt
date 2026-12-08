package com.smartpos.tap.data

import java.math.BigDecimal

/** GET /payments/device-config */
data class DeviceConfig(
    /** "mock" (simulated taps) or "sdk" (Visa Tap to Pay SDK). */
    val mode: String,
    val testMode: Boolean,
    /** The SDK's ProviderMode: "TEST" or "LIVE". */
    val providerMode: String,
    val merchantId: String?,
    /** Acceptance Devices secret key (sdk mode). Kept only in [SecureStore]. */
    val merchantSecret: String?,
    val currency: String,
    val claimMinutes: Int,
    val resultMinutes: Int,
    /** This phone's name in Settings → Terminals, and its branch (if set). */
    val terminalName: String? = null,
    val terminalBranch: String? = null,
)

/** POST /devices/pair: this phone, as the server knows it. */
data class PairedTerminal(val id: String, val name: String, val branchName: String?)

/** Body of POST /devices/heartbeat: what the phone is doing and what is wrong. */
data class Heartbeat(
    /** idle | busy | setup | attention | error */
    val state: String,
    val paymentId: String?,
    val readerReady: Boolean,
    val readerName: String?,
    val problems: List<String>,
    val batteryPercent: Int?,
    val charging: Boolean?,
    val appVersion: String,
    val model: String,
    val osVersion: String,
)

/** GET /payments/pending (one row) and POST /payments/:id/claim. */
data class TapCharge(
    val paymentId: String,
    /** Always from the server: the phone never decides the amount. */
    val amount: BigDecimal,
    val currency: String,
    val invoiceNumber: String?,
    val cashier: String,
    val claimedByThisDevice: Boolean = false,
)

/** GET /payments/:id (the fields the phone needs). */
data class PaymentStatus(
    val id: String,
    /** PENDING | APPROVED | DECLINED | FAILED | CANCELLED | VOIDED | ... */
    val status: String,
    /** processing | paid | declined | cancelled | failed | voided | refunded | attention */
    val outcome: String,
    val amount: String,
    val currency: String,
    val errorCode: String?,
    val errorMessage: String?,
) {
    val isFinal: Boolean get() = outcome != "processing"
}

/** Body of POST /payments/:id/result. Never a card number: last four digits only. */
data class ResultReport(
    val result: String,
    val transactionId: String? = null,
    val authCode: String? = null,
    val last4: String? = null,
    val cardBrand: String? = null,
    val amount: String? = null,
    val currency: String? = null,
    val errorCode: String? = null,
    val message: String? = null,
)

data class SignedInUser(val id: String, val name: String)

/** The server refused the request (4xx/5xx with an error code). */
class ApiException(val status: Int, val code: String, message: String) : Exception(message)

/** The server could not be reached (no network, timeout). The request may or may not have arrived. */
class NetworkException(cause: Throwable) : Exception("No connection to the server", cause)
