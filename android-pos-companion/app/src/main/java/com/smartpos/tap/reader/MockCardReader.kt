package com.smartpos.tap.reader

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import java.util.UUID

/**
 * Simulated card reader (TAP_TO_PHONE_MODE=mock): a screen with buttons for
 * each outcome. No card is read and no money moves. Lets the whole flow be
 * tested on any phone or emulator.
 */
class MockCardReader : CardReader {
    override val name = "Simulated reader (test mode)"
    override val simulated = true
    override val chargeRequestCode = REQUEST_CODE

    override fun eligibility(context: Context) = Eligibility.Ready

    override fun chargeIntent(activity: Activity, request: ChargeRequest): Intent =
        Intent(activity, MockTapActivity::class.java)
            .putExtra(MockTapActivity.EXTRA_AMOUNT, request.amount.toPlainString())
            .putExtra(MockTapActivity.EXTRA_CURRENCY, request.currency)

    override fun parseCharge(resultCode: Int, data: Intent?): ReaderResult =
        when (resultCode) {
            MockTapActivity.RESULT_APPROVED -> ReaderResult.Approved(
                transactionId = data?.getStringExtra(MockTapActivity.EXTRA_TXN) ?: "MOCK-${UUID.randomUUID()}",
                last4 = data?.getStringExtra(MockTapActivity.EXTRA_LAST4),
                authCode = "MOCK01",
                cardBrand = "VISA",
            )
            MockTapActivity.RESULT_DECLINED -> ReaderResult.Declined("Simulated decline")
            MockTapActivity.RESULT_FAILED -> ReaderResult.Failed("MOCK_FAILURE", "Simulated reader error")
            Activity.RESULT_CANCELED -> ReaderResult.Cancelled
            else -> ReaderResult.Unknown("The simulated reader gave no answer")
        }

    companion object {
        const val REQUEST_CODE = 7301
    }
}

class MockTapActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val amount = intent.getStringExtra(EXTRA_AMOUNT) ?: "?"
        val currency = intent.getStringExtra(EXTRA_CURRENCY) ?: ""
        setContent {
            MaterialTheme {
                Surface(Modifier.fillMaxSize()) {
                    Column(
                        Modifier.padding(24.dp),
                        verticalArrangement = Arrangement.spacedBy(12.dp),
                        horizontalAlignment = Alignment.CenterHorizontally,
                    ) {
                        Text("TEST MODE: simulated card reader", color = MaterialTheme.colorScheme.error)
                        Text("$amount $currency", style = MaterialTheme.typography.displaySmall, fontWeight = FontWeight.Bold)
                        Text("No real card is read and no money moves. Choose what the card does:")
                        Button(
                            onClick = {
                                finishWith(
                                    RESULT_APPROVED,
                                    Intent().putExtra(EXTRA_TXN, "MOCK-${UUID.randomUUID()}").putExtra(EXTRA_LAST4, "4242"),
                                )
                            },
                            modifier = Modifier.fillMaxWidth(),
                        ) { Text("Tap card: approved") }
                        Button(
                            onClick = { finishWith(RESULT_DECLINED) },
                            colors = ButtonDefaults.buttonColors(containerColor = MaterialTheme.colorScheme.error),
                            modifier = Modifier.fillMaxWidth(),
                        ) { Text("Tap card: declined") }
                        OutlinedButton(onClick = { finishWith(RESULT_FAILED) }, modifier = Modifier.fillMaxWidth()) {
                            Text("Reader error")
                        }
                        OutlinedButton(onClick = { finishWith(RESULT_UNKNOWN) }, modifier = Modifier.fillMaxWidth()) {
                            Text("No answer (simulate a crash mid-payment)")
                        }
                        OutlinedButton(onClick = { finishWith(Activity.RESULT_CANCELED) }, modifier = Modifier.fillMaxWidth()) {
                            Text("Cancel")
                        }
                    }
                }
            }
        }
    }

    private fun finishWith(code: Int, data: Intent? = null) {
        setResult(code, data)
        finish()
    }

    companion object {
        const val EXTRA_AMOUNT = "amount"
        const val EXTRA_CURRENCY = "currency"
        const val EXTRA_TXN = "txn"
        const val EXTRA_LAST4 = "last4"
        const val RESULT_APPROVED = Activity.RESULT_FIRST_USER + 1
        const val RESULT_DECLINED = Activity.RESULT_FIRST_USER + 2
        const val RESULT_FAILED = Activity.RESULT_FIRST_USER + 3
        const val RESULT_UNKNOWN = Activity.RESULT_FIRST_USER + 4
    }
}
