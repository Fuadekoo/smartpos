package com.smartpos.tap.data

import android.content.Context
import com.smartpos.tap.JournalEntry
import com.smartpos.tap.PaymentJournal
import org.json.JSONObject

/**
 * The payment journal in SharedPreferences, written synchronously (commit) so
 * it is on disk before the card reader starts. Holds ids and amounts only.
 */
class PrefsPaymentJournal(context: Context) : PaymentJournal {
    private val prefs = context.getSharedPreferences("payment_journal", Context.MODE_PRIVATE)

    override fun read(): JournalEntry? {
        val raw = prefs.getString(KEY, null) ?: return null
        return try {
            val o = JSONObject(raw)
            JournalEntry(
                paymentId = o.getString("paymentId"),
                amount = o.getString("amount"),
                currency = o.getString("currency"),
                stage = JournalEntry.Stage.valueOf(o.getString("stage")),
                report = o.optJSONObject("report")?.let { r ->
                    ResultReport(
                        result = r.getString("result"),
                        transactionId = r.optStringOrNull("transactionId"),
                        authCode = r.optStringOrNull("authCode"),
                        last4 = r.optStringOrNull("last4"),
                        cardBrand = r.optStringOrNull("cardBrand"),
                        amount = r.optStringOrNull("amount"),
                        currency = r.optStringOrNull("currency"),
                        errorCode = r.optStringOrNull("errorCode"),
                        message = r.optStringOrNull("message"),
                    )
                },
            )
        } catch (_: Exception) {
            null
        }
    }

    override fun write(entry: JournalEntry) {
        val o = JSONObject()
            .put("paymentId", entry.paymentId)
            .put("amount", entry.amount)
            .put("currency", entry.currency)
            .put("stage", entry.stage.name)
        entry.report?.let { r ->
            o.put(
                "report",
                JSONObject()
                    .put("result", r.result)
                    .putOpt("transactionId", r.transactionId)
                    .putOpt("authCode", r.authCode)
                    .putOpt("last4", r.last4)
                    .putOpt("cardBrand", r.cardBrand)
                    .putOpt("amount", r.amount)
                    .putOpt("currency", r.currency)
                    .putOpt("errorCode", r.errorCode)
                    .putOpt("message", r.message),
            )
        }
        check(prefs.edit().putString(KEY, o.toString()).commit()) { "Could not save the payment journal" }
    }

    override fun clear() {
        prefs.edit().remove(KEY).commit()
    }

    private companion object {
        const val KEY = "current"
    }
}
