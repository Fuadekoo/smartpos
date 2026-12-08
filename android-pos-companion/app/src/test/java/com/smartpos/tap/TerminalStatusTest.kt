package com.smartpos.tap

import com.smartpos.tap.data.TapCharge
import java.math.BigDecimal
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class TerminalStatusTest {
    private val charge = TapCharge("pay-1", BigDecimal("9.50"), "USD", null, "Web Cashier")

    @Test
    fun nothingIsReportedWhileSignedOutOrNotConnected() {
        assertNull(terminalStatus(Screen.Login("http://x"), readerReady = true, journalPaymentId = null))
        assertNull(terminalStatus(Screen.Pair("Pixel 9"), readerReady = true, journalPaymentId = null))
    }

    @Test
    fun waitingWithAReadyReaderIsIdle() {
        val s = terminalStatus(Screen.Pending(emptyList()), readerReady = true, journalPaymentId = null)!!
        assertEquals("idle", s.state)
        assertTrue(s.readerReady)
        assertTrue(s.problems.isEmpty())
    }

    @Test
    fun aPaymentInProgressIsBusyWithItsId() {
        val s = terminalStatus(Screen.Ready(charge), readerReady = true, journalPaymentId = null)!!
        assertEquals("busy", s.state)
        assertEquals("pay-1", s.paymentId)
        val working = terminalStatus(Screen.Working("Waiting for the card…"), true, "pay-2")!!
        assertEquals("pay-2", working.paymentId)
    }

    @Test
    fun setupAndUnknownResultsAskForAttention() {
        val setup = terminalStatus(Screen.Setup(listOf("NFC is off"), canEnroll = false), true, null)!!
        assertEquals("setup", setup.state)
        assertEquals(listOf("NFC is off"), setup.problems)
        assertEquals(false, setup.readerReady)

        val unknown = terminalStatus(Screen.Unknown("pay-123456789", "Closed"), true, "pay-123456789")!!
        assertEquals("attention", unknown.state)
        assertTrue(unknown.problems.single().contains("pay-1234"))
    }

    @Test
    fun aReaderThatIsNotReadyIsAProblemEvenWhenWaiting() {
        val s = terminalStatus(Screen.Pending(emptyList()), readerReady = false, journalPaymentId = null)!!
        assertEquals("attention", s.state)
        assertEquals(listOf("The card reader is not ready"), s.problems)
    }
}
