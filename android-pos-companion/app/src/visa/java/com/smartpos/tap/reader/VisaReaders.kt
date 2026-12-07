package com.smartpos.tap.reader

import android.app.Activity
import android.content.Context
import android.content.Intent
import com.smartpos.tap.data.DeviceConfig
import io.mpos.accessories.AccessoryFamily
import io.mpos.accessories.parameters.AccessoryParameters
import io.mpos.paybutton.MposUi
import io.mpos.provider.ProviderMode
import io.mpos.taptophone.EnrollResultIntent
import io.mpos.transactions.Currency
import io.mpos.transactions.parameters.TransactionParameters

/** "visa" build: the Visa Acceptance Devices Tap to Pay on Android SDK. */
object VisaReaders {
    fun create(context: Context, config: DeviceConfig): CardReader? {
        val merchantId = config.merchantId ?: return null
        val secret = config.merchantSecret ?: return null
        return VisaCardReader(context.applicationContext, config.providerMode, merchantId, secret)
    }
}

/**
 * Calls exactly as in Visa's integration guide (Tap to Pay on Android:
 * MposUi.create, enrollDevice / isDeviceEnrolled, TransactionParameters
 * .charge(...).customIdentifier(...), createTransactionIntent, and the
 * MposUi.RESULT_CODE_* / RESULT_EXTRA_TRANSACTION_IDENTIFIER result).
 */
class VisaCardReader(
    private val context: Context,
    providerMode: String,
    merchantId: String,
    merchantSecret: String,
) : CardReader {
    private val mposUi: MposUi = MposUi.create(
        if (providerMode == "LIVE") ProviderMode.LIVE else ProviderMode.TEST,
        merchantId,
        merchantSecret,
        AccessoryParameters.Builder(AccessoryFamily.TAP_TO_PHONE).integrated().build(),
    )

    override val name = if (providerMode == "LIVE") "Visa Tap to Pay" else "Visa Tap to Pay (TEST)"
    override val simulated = false
    override val chargeRequestCode = MposUi.REQUEST_CODE_PAYMENT

    override fun eligibility(context: Context): Eligibility {
        val problems = Compatibility.problems(context)
        if (problems.isNotEmpty()) return Eligibility.NotSupported(problems)
        return if (mposUi.tapToPhone.isDeviceEnrolled()) Eligibility.Ready else Eligibility.NeedsEnrollment
    }

    override fun startEnrollment(activity: Activity) {
        mposUi.tapToPhone.enrollDevice(activity, REQUEST_CODE_ENROLL)
    }

    override fun parseEnrollment(requestCode: Int, resultCode: Int, data: Intent?): Boolean? {
        if (requestCode != REQUEST_CODE_ENROLL) return null
        return resultCode == EnrollResultIntent.ENROLLMENT_RESULT_CODE &&
            data?.getStringExtra(EnrollResultIntent.ENROLLMENT_RESULT_EXTRA) ==
            EnrollResultIntent.ENROLLMENT_RESULT_EXTRA_ENROLLED
    }

    override fun chargeIntent(activity: Activity, request: ChargeRequest): Intent {
        val currency = try {
            Currency.valueOf(request.currency)
        } catch (_: IllegalArgumentException) {
            throw IllegalStateException("The card reader does not support ${request.currency}")
        }
        val parameters = TransactionParameters.Builder()
            .charge(request.amount, currency)
            // Our payment id: links the Business Center transaction to this order.
            .customIdentifier(request.paymentId)
            .build()
        return mposUi.createTransactionIntent(parameters)
    }

    override fun parseCharge(resultCode: Int, data: Intent?): ReaderResult = when (resultCode) {
        MposUi.RESULT_CODE_APPROVED -> {
            val id = data?.getStringExtra(MposUi.RESULT_EXTRA_TRANSACTION_IDENTIFIER)
            if (id.isNullOrBlank()) {
                // Approved but without an id we cannot prove it: treat as unknown.
                ReaderResult.Unknown("Approved without a transaction identifier")
            } else {
                // TODO(visa-docs): the guide gives the full transaction as
                //  mposUi.latestTransaction but documents none of its fields.
                //  Fill last4 / authCode / cardBrand once Visa confirms them.
                ReaderResult.Approved(transactionId = id)
            }
        }
        // Per the guide: "declined, aborted or failed". No money was taken.
        MposUi.RESULT_CODE_FAILED -> ReaderResult.Failed("SDK_FAILED", "Declined, aborted or failed on the phone")
        // Any other answer (e.g. the screen was closed): the card may have been
        // read. Never assume either way.
        else -> ReaderResult.Unknown("The card reader closed without a result (code $resultCode)")
    }

    private companion object {
        const val REQUEST_CODE_ENROLL = 7302
    }
}
