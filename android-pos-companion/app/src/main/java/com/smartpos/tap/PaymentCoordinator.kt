package com.smartpos.tap

import com.smartpos.tap.data.ApiException
import com.smartpos.tap.data.NetworkException
import com.smartpos.tap.data.PaymentBackend
import com.smartpos.tap.data.PaymentStatus
import com.smartpos.tap.data.ResultReport
import com.smartpos.tap.data.TapCharge
import com.smartpos.tap.reader.ChargeRequest
import com.smartpos.tap.reader.ReaderResult

/**
 * Where the one payment this phone is working on stands. Written to storage
 * BEFORE each step, so that after a crash or restart the app knows whether a
 * card may already have been charged.
 */
data class JournalEntry(
    val paymentId: String,
    val amount: String,
    val currency: String,
    val stage: Stage,
    /** Set once the reader answered (stage RESULT_READY / UNKNOWN). */
    val report: ResultReport? = null,
) {
    enum class Stage {
        /** Claimed; the card reader has not been started. Safe to charge. */
        CLAIMED,
        /** The card reader was started. The card may have been charged: never start it again. */
        CHARGING,
        /** The reader answered; the answer must reach the server (resend is harmless). */
        RESULT_READY,
        /** The reader gave no clear answer. Never charge again. */
        UNKNOWN,
    }
}

interface PaymentJournal {
    fun read(): JournalEntry?
    fun write(entry: JournalEntry)
    fun clear()
}

/** What the screen should show next. */
sealed interface FlowState {
    data class ReadyToCharge(val charge: TapCharge) : FlowState
    /** The server has the result: show it. */
    data class Finished(val status: PaymentStatus) : FlowState
    /** The result is saved on the phone and will be sent when the server is reachable. */
    data class ResultQueued(val paymentId: String, val report: ResultReport) : FlowState
    /** The card may have been charged and nobody knows the result. Never charge again. */
    data class Unknown(val paymentId: String, val reason: String) : FlowState
    data class Refused(val message: String) : FlowState
    data object Idle : FlowState
}

/**
 * The payment flow, independent of Android so it can be unit-tested:
 *  - claim → charge → report, recorded in the [PaymentJournal] at every step;
 *  - a result is reported until the server confirms it (reporting is idempotent);
 *  - after a restart in the middle of a charge, the card is NEVER charged again:
 *    the server is asked for the payment's status instead.
 */
class PaymentCoordinator(
    private val backend: PaymentBackend,
    private val journal: PaymentJournal,
    private val deviceId: String,
) {
    suspend fun claim(paymentId: String): FlowState {
        journal.read()?.let { busy ->
            if (busy.paymentId != paymentId) {
                return FlowState.Refused("Finish payment ${busy.paymentId.take(8)} first.")
            }
            if (busy.stage != JournalEntry.Stage.CLAIMED) return recover()
        }
        return try {
            val charge = backend.claim(paymentId, deviceId)
            journal.write(
                JournalEntry(charge.paymentId, charge.amount.toPlainString(), charge.currency, JournalEntry.Stage.CLAIMED),
            )
            FlowState.ReadyToCharge(charge)
        } catch (e: ApiException) {
            FlowState.Refused(e.message ?: "The payment could not be taken")
        }
    }

    /** Call right before starting the card reader. */
    fun chargeRequest(charge: TapCharge): ChargeRequest {
        val entry = journal.read()
        check(entry != null && entry.paymentId == charge.paymentId && entry.stage == JournalEntry.Stage.CLAIMED) {
            "Never start the card reader twice for one payment"
        }
        journal.write(entry.copy(stage = JournalEntry.Stage.CHARGING))
        return ChargeRequest(charge.paymentId, charge.amount, charge.currency)
    }

    /** The card reader answered. */
    suspend fun onReaderResult(result: ReaderResult): FlowState {
        val entry = journal.read() ?: return FlowState.Idle
        if (result is ReaderResult.Unknown) {
            journal.write(entry.copy(stage = JournalEntry.Stage.UNKNOWN))
            return FlowState.Unknown(entry.paymentId, result.reason)
        }
        val report = toReport(result, entry)
        journal.write(entry.copy(stage = JournalEntry.Stage.RESULT_READY, report = report))
        return send(entry.paymentId, report)
    }

    /**
     * On start-up, and when the connection returns: finishes whatever the
     * journal says was in progress.
     */
    suspend fun recover(): FlowState {
        val entry = journal.read() ?: return FlowState.Idle
        return when (entry.stage) {
            JournalEntry.Stage.CLAIMED -> {
                // The reader never started: nothing was charged. Re-claiming is
                // allowed for the same device, and returns the server's amount.
                try {
                    FlowState.ReadyToCharge(backend.claim(entry.paymentId, deviceId))
                } catch (e: ApiException) {
                    journal.clear()
                    FlowState.Refused(e.message ?: "The payment is no longer waiting")
                } catch (_: NetworkException) {
                    FlowState.Refused("No connection. Try again when the phone is online.")
                }
            }
            JournalEntry.Stage.RESULT_READY -> send(entry.paymentId, entry.report!!)
            JournalEntry.Stage.CHARGING, JournalEntry.Stage.UNKNOWN -> {
                // The app stopped while the reader was running. Do NOT charge
                // again: ask the server what it knows.
                try {
                    val status = backend.status(entry.paymentId)
                    if (status.status != "PENDING") {
                        journal.clear()
                        FlowState.Finished(status)
                    } else {
                        journal.write(entry.copy(stage = JournalEntry.Stage.UNKNOWN))
                        FlowState.Unknown(
                            entry.paymentId,
                            "The app stopped while the card was being read.",
                        )
                    }
                } catch (_: Exception) {
                    FlowState.Unknown(entry.paymentId, "The app stopped while the card was being read.")
                }
            }
        }
    }

    /**
     * A supervisor checked the Business Center and found no charge: tell the
     * server nothing was taken, so the cashier can try again.
     */
    suspend fun confirmNotCharged(): FlowState {
        val entry = journal.read() ?: return FlowState.Idle
        val report = ResultReport(
            result = "FAILED",
            errorCode = "NOT_CHARGED_CONFIRMED",
            message = "Result unknown on the phone; checked: not charged",
        )
        journal.write(entry.copy(stage = JournalEntry.Stage.RESULT_READY, report = report))
        return send(entry.paymentId, report)
    }

    /** Drops a finished or abandoned payment from the journal (never one awaiting a report). */
    /** The payment this phone is in the middle of, if any (for the heartbeat). */
    fun currentPaymentId(): String? = journal.read()?.paymentId

    fun forget() {
        val entry = journal.read() ?: return
        check(entry.stage != JournalEntry.Stage.RESULT_READY) { "This result has not reached the server yet" }
        journal.clear()
    }

    private suspend fun send(paymentId: String, report: ResultReport): FlowState = try {
        val status = backend.report(paymentId, deviceId, report)
        journal.clear()
        FlowState.Finished(status)
    } catch (_: NetworkException) {
        FlowState.ResultQueued(paymentId, report) // kept; sent again later
    } catch (e: ApiException) {
        if (e.status >= 500) {
            FlowState.ResultQueued(paymentId, report)
        } else {
            // Refused (e.g. a different result was already recorded): the
            // server's answer wins; show it and let a supervisor look.
            journal.clear()
            try {
                FlowState.Finished(backend.status(paymentId))
            } catch (_: Exception) {
                FlowState.Refused(e.message ?: "The server refused the result")
            }
        }
    }

    companion object {
        fun toReport(result: ReaderResult, entry: JournalEntry): ResultReport = when (result) {
            is ReaderResult.Approved -> ResultReport(
                result = "APPROVED",
                transactionId = result.transactionId,
                authCode = result.authCode,
                last4 = result.last4?.takeIf { Regex("^\\d{4}$").matches(it) },
                cardBrand = result.cardBrand,
                amount = entry.amount,
                currency = entry.currency,
            )
            is ReaderResult.Declined -> ResultReport(result = "DECLINED", errorCode = "DECLINED", message = result.message)
            ReaderResult.Cancelled -> ResultReport(result = "CANCELLED", message = "Cancelled on the phone")
            is ReaderResult.Failed -> ResultReport(result = "FAILED", errorCode = result.code, message = result.message)
            is ReaderResult.Unknown -> error("An unknown result is never reported")
        }
    }
}
