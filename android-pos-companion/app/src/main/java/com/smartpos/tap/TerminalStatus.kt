package com.smartpos.tap

/**
 * What the heartbeat reports for each screen (shown live in the web app's
 * Settings → Terminals). Null: nothing to report (signed out or not paired).
 */
data class TerminalStatus(
    /** idle | busy | setup | attention | error */
    val state: String,
    val paymentId: String?,
    val readerReady: Boolean,
    val problems: List<String>,
)

fun terminalStatus(screen: Screen, readerReady: Boolean, journalPaymentId: String?): TerminalStatus? {
    val ready = readerReady && screen !is Screen.Setup
    return when (screen) {
        is Screen.Login, is Screen.Pair, Screen.Loading -> null
        is Screen.Pending -> TerminalStatus(
            state = if (journalPaymentId != null) "busy" else if (ready) "idle" else "attention",
            paymentId = journalPaymentId,
            readerReady = ready,
            problems = buildList {
                if (!readerReady) add("The card reader is not ready")
                if (screen.error != null) add(screen.error)
            },
        )
        is Screen.Setup -> TerminalStatus(
            state = "setup",
            paymentId = null,
            readerReady = false,
            problems = screen.problems.ifEmpty {
                if (screen.canEnroll) listOf("The phone must be enrolled for Tap to Pay") else emptyList()
            },
        )
        is Screen.Working, is Screen.Ready ->
            TerminalStatus("busy", journalPaymentId ?: (screen as? Screen.Ready)?.charge?.paymentId, ready, emptyList())
        is Screen.Done -> TerminalStatus("idle", null, ready, emptyList())
        is Screen.Queued -> TerminalStatus(
            "attention",
            screen.paymentId,
            ready,
            listOf("A payment result is waiting to be sent"),
        )
        is Screen.Unknown -> TerminalStatus(
            "attention",
            screen.paymentId,
            ready,
            listOf("Result unknown for payment ${screen.paymentId.take(8)}: a supervisor must check it"),
        )
        is Screen.Problem -> TerminalStatus("error", journalPaymentId, ready, listOf(screen.message.take(160)))
    }
}
