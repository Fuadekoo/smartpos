package com.smartpos.tap.reader

import android.app.Activity
import android.content.Context
import android.content.Intent
import java.math.BigDecimal

/** What to charge. The amount and currency always come from the server's claim. */
data class ChargeRequest(
    val paymentId: String,
    val amount: BigDecimal,
    val currency: String,
)

/** What the card reader said. Card numbers are never part of it: last four digits at most. */
sealed interface ReaderResult {
    data class Approved(
        val transactionId: String,
        val last4: String? = null,
        val authCode: String? = null,
        val cardBrand: String? = null,
    ) : ReaderResult

    data class Declined(val message: String? = null) : ReaderResult

    /** Stopped on the phone before any card was read. */
    data object Cancelled : ReaderResult

    /** No money was taken (declined, aborted or failed, as the reader reports it). */
    data class Failed(val code: String, val message: String) : ReaderResult

    /**
     * The reader gave no clear answer: the card MAY have been charged. Never
     * charge again; the server and a supervisor sort it out.
     */
    data class Unknown(val reason: String) : ReaderResult
}

sealed interface Eligibility {
    data object Ready : Eligibility
    /** The phone must be enrolled with Visa once (needs the Tap to Pay Ready app). */
    data object NeedsEnrollment : Eligibility
    data class NotSupported(val problems: List<String>) : Eligibility
}

/** A way to charge a card on this phone: simulated (mock) or the Visa SDK. */
interface CardReader {
    val name: String
    val simulated: Boolean

    fun eligibility(context: Context): Eligibility

    /** Starts device enrollment; the result comes back in onActivityResult. */
    fun startEnrollment(activity: Activity) {}

    /** True = enrolled, false = failed, null = not an enrollment result. */
    fun parseEnrollment(requestCode: Int, resultCode: Int, data: Intent?): Boolean? = null

    val chargeRequestCode: Int

    fun chargeIntent(activity: Activity, request: ChargeRequest): Intent

    fun parseCharge(resultCode: Int, data: Intent?): ReaderResult
}
