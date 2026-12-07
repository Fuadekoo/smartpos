package com.smartpos.tap

import com.smartpos.tap.data.ApiException
import com.smartpos.tap.data.NetworkException
import com.smartpos.tap.data.PaymentBackend
import com.smartpos.tap.data.PaymentStatus
import com.smartpos.tap.data.ResultReport
import com.smartpos.tap.data.TapCharge
import com.smartpos.tap.reader.ReaderResult
import java.io.IOException
import java.math.BigDecimal
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

private class MemoryJournal : PaymentJournal {
    var entry: JournalEntry? = null
    override fun read() = entry
    override fun write(entry: JournalEntry) { this.entry = entry }
    override fun clear() { entry = null }
}

private class FakeBackend : PaymentBackend {
    val claims = mutableListOf<String>()
    val reports = mutableListOf<ResultReport>()
    var serverStatus = "PENDING"
    var offline = false
    var refuseReport: ApiException? = null

    private fun status(s: String, outcome: String) = PaymentStatus("pay-1", s, outcome, "25.00", "USD", null, null)

    override suspend fun claim(paymentId: String, deviceId: String): TapCharge {
        if (offline) throw NetworkException(IOException("offline"))
        claims += deviceId
        return TapCharge(paymentId, BigDecimal("25.00"), "USD", null, "Web Cashier")
    }

    override suspend fun report(paymentId: String, deviceId: String, report: ResultReport): PaymentStatus {
        if (offline) throw NetworkException(IOException("offline"))
        refuseReport?.let { throw it }
        reports += report
        serverStatus = report.result
        return status(report.result, if (report.result == "APPROVED") "paid" else report.result.lowercase())
    }

    override suspend fun status(paymentId: String): PaymentStatus {
        if (offline) throw NetworkException(IOException("offline"))
        return status(serverStatus, if (serverStatus == "PENDING") "processing" else serverStatus.lowercase())
    }
}

class PaymentCoordinatorTest {
    private val journal = MemoryJournal()
    private val backend = FakeBackend()
    private val flow = PaymentCoordinator(backend, journal, "phone-1")

    private suspend fun claimed(): TapCharge =
        (flow.claim("pay-1") as FlowState.ReadyToCharge).charge

    @Test
    fun approvedPaymentIsReportedWithTheServerAmountAndOnlyLastFour() = runTest {
        val charge = claimed()
        val request = flow.chargeRequest(charge)
        assertEquals(BigDecimal("25.00"), request.amount)
        val state = flow.onReaderResult(ReaderResult.Approved("TXN-1", last4 = "4111111111111111"))
        assertTrue(state is FlowState.Finished)
        val sent = backend.reports.single()
        assertEquals("APPROVED", sent.result)
        assertEquals("TXN-1", sent.transactionId)
        assertEquals("25.00", sent.amount)
        assertNull("never more than four digits", sent.last4)
        assertNull(journal.entry)
    }

    @Test
    fun theReaderCannotBeStartedTwiceForOnePayment() = runTest {
        val charge = claimed()
        flow.chargeRequest(charge)
        try {
            flow.chargeRequest(charge)
            fail("second charge must be refused")
        } catch (_: IllegalStateException) {
        }
    }

    @Test
    fun restartWhileChargingNeverChargesAgainAndAsksTheServer() = runTest {
        flow.chargeRequest(claimed())
        // App killed here. On restart:
        val state = flow.recover()
        assertTrue(state is FlowState.Unknown)
        assertEquals(JournalEntry.Stage.UNKNOWN, journal.entry!!.stage)
        assertEquals(1, backend.claims.size)
        // Claiming the same payment again does not offer to charge it.
        assertTrue(flow.claim("pay-1") is FlowState.Unknown)
    }

    @Test
    fun restartWhileChargingShowsTheServerResultIfItHasOne() = runTest {
        flow.chargeRequest(claimed())
        backend.serverStatus = "APPROVED"
        val state = flow.recover()
        assertTrue(state is FlowState.Finished)
        assertNull(journal.entry)
    }

    @Test
    fun aResultIsKeptWhileOfflineAndSentOnceBackOnline() = runTest {
        flow.chargeRequest(claimed())
        backend.offline = true
        val queued = flow.onReaderResult(ReaderResult.Declined("Do not honor"))
        assertTrue(queued is FlowState.ResultQueued)
        assertEquals(JournalEntry.Stage.RESULT_READY, journal.entry!!.stage)
        // Restart while offline: still queued, never re-charged.
        assertTrue(flow.recover() is FlowState.ResultQueued)
        backend.offline = false
        val done = flow.recover()
        assertTrue(done is FlowState.Finished)
        assertEquals("DECLINED", backend.reports.single().result)
        assertNull(journal.entry)
    }

    @Test
    fun anUnclearReaderAnswerIsNeverReported() = runTest {
        flow.chargeRequest(claimed())
        val state = flow.onReaderResult(ReaderResult.Unknown("closed"))
        assertTrue(state is FlowState.Unknown)
        assertTrue(backend.reports.isEmpty())
    }

    @Test
    fun aRefusedReportShowsTheServersAnswer() = runTest {
        flow.chargeRequest(claimed())
        backend.refuseReport = ApiException(409, "RESULT_CONFLICT", "already has a different result")
        backend.serverStatus = "CANCELLED"
        val state = flow.onReaderResult(ReaderResult.Approved("TXN-2"))
        assertEquals("CANCELLED", (state as FlowState.Finished).status.status)
        assertNull(journal.entry)
    }

    @Test
    fun aClaimedButNotStartedPaymentCanBeChargedAfterRestart() = runTest {
        claimed()
        val state = flow.recover()
        assertTrue(state is FlowState.ReadyToCharge)
    }

    @Test
    fun oneOtherPaymentAtATime() = runTest {
        flow.chargeRequest(claimed())
        assertTrue(flow.claim("pay-2") is FlowState.Refused)
    }
}
