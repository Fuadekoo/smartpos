package com.smartpos.tap.ui

import android.app.Activity
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.CloudOff
import androidx.compose.material.icons.filled.Contactless
import androidx.compose.material.icons.filled.ErrorOutline
import androidx.compose.material.icons.filled.HelpOutline
import androidx.compose.material.icons.filled.Logout
import androidx.compose.material.icons.filled.PhonelinkSetup
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.smartpos.tap.Screen
import com.smartpos.tap.TapViewModel
import com.smartpos.tap.data.PaymentStatus
import com.smartpos.tap.data.TapCharge

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun TapScreens(vm: TapViewModel, activity: Activity) {
    val screen by vm.screen.collectAsState()
    val user by vm.user.collectAsState()
    val config by vm.config.collectAsState()

    MaterialTheme {
        Scaffold(
            topBar = {
                Column {
                    TopAppBar(
                        title = { Text("SmartPOS Tap") },
                        actions = {
                            if (user != null) {
                                IconButton(onClick = vm::signOut) { Icon(Icons.Filled.Logout, "Sign out") }
                            }
                        },
                    )
                    if (config?.testMode == true) {
                        Text(
                            if (config?.mode == "mock") {
                                "TEST MODE: simulated taps. No real money moves."
                            } else {
                                "TEST MODE: Visa test environment. No real money moves."
                            },
                            modifier = Modifier.fillMaxWidth().background(Color(0xFFFBBF24)).padding(6.dp),
                            textAlign = TextAlign.Center,
                            fontWeight = FontWeight.SemiBold,
                            color = Color(0xFF451A03),
                        )
                    }
                }
            },
        ) { padding ->
            Box(Modifier.padding(padding).fillMaxSize().padding(16.dp)) {
                when (val s = screen) {
                    Screen.Loading -> Centered { CircularProgressIndicator() }
                    is Screen.Login -> LoginScreen(s, vm)
                    is Screen.Pair -> PairScreen(s, vm)
                    is Screen.Setup -> SetupScreen(s, onEnroll = { vm.enroll(activity) }, onRecheck = vm::checkDevice)
                    is Screen.Pending -> PendingScreen(
                        s,
                        user?.name,
                        terminal = config?.terminalName?.let { name -> listOfNotNull(name, config?.terminalBranch).joinToString(" · ") },
                        onTake = vm::take,
                        onRefresh = vm::refreshPending,
                    )
                    is Screen.Working -> Centered {
                        CircularProgressIndicator()
                        Spacer(Modifier.height(16.dp))
                        Text(s.text, style = MaterialTheme.typography.titleMedium)
                    }
                    is Screen.Ready -> ReadyScreen(s.charge, vm.reader?.name ?: "") { vm.charge(activity, s.charge) }
                    is Screen.Done -> DoneScreen(s.status, onNext = vm::backToList)
                    is Screen.Queued -> Message(
                        Icons.Filled.CloudOff,
                        "Result saved on this phone",
                        "The server can't be reached. The result is sent automatically when the connection returns. " +
                            "Do not charge the card again.",
                        primary = "Send now" to vm::resume,
                    )
                    is Screen.Unknown -> Message(
                        Icons.Filled.HelpOutline,
                        "Result unknown: do NOT charge again",
                        "${s.reason} The card may or may not have been charged. Ask a supervisor to look in the " +
                            "Business Center for reference ${s.paymentId.take(8)}.",
                        primary = "Check again" to vm::resume,
                        secondary = "Supervisor: not charged" to vm::confirmNotCharged,
                    )
                    is Screen.Problem -> Message(
                        Icons.Filled.ErrorOutline,
                        "Something needs attention",
                        s.message,
                        primary = "Back" to vm::backToList,
                    )
                }
            }
        }
    }
}

@Composable
private fun LoginScreen(s: Screen.Login, vm: TapViewModel) {
    var server by remember { mutableStateOf(s.serverUrl) }
    var identifier by remember { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text("Sign in", style = MaterialTheme.typography.headlineSmall)
        Text("Use a SmartPOS account that can sell (pos:sell).", style = MaterialTheme.typography.bodyMedium)
        OutlinedTextField(server, { server = it }, label = { Text("Server address") }, singleLine = true,
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri), modifier = Modifier.fillMaxWidth())
        OutlinedTextField(identifier, { identifier = it }, label = { Text("Username or email") }, singleLine = true,
            modifier = Modifier.fillMaxWidth())
        OutlinedTextField(password, { password = it }, label = { Text("Password") }, singleLine = true,
            visualTransformation = PasswordVisualTransformation(),
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password), modifier = Modifier.fillMaxWidth())
        s.error?.let { Text(it, color = MaterialTheme.colorScheme.error) }
        Button(
            onClick = { vm.signIn(server.trim(), identifier.trim(), password) },
            enabled = !s.busy && identifier.isNotBlank() && password.isNotBlank(),
            modifier = Modifier.fillMaxWidth(),
        ) { Text(if (s.busy) "Signing in…" else "Sign in") }
    }
}

@Composable
private fun PairScreen(s: Screen.Pair, vm: TapViewModel) {
    var code by remember { mutableStateOf("") }
    var name by remember { mutableStateOf(s.suggestedName) }
    val cleaned = code.uppercase().filter { it.isLetterOrDigit() }
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Icon(Icons.Filled.PhonelinkSetup, contentDescription = null, modifier = Modifier.size(48.dp))
        Text("Connect this phone", style = MaterialTheme.typography.headlineSmall)
        Text(
            "On the computer, open SmartPOS → Settings → Terminals → Connect a terminal, " +
                "then type the code shown there.",
            style = MaterialTheme.typography.bodyMedium,
        )
        OutlinedTextField(
            code,
            { v -> code = v.uppercase().filter { it.isLetterOrDigit() || it == '-' }.take(9) },
            label = { Text("Code (e.g. ABCD-2345)") },
            singleLine = true,
            textStyle = MaterialTheme.typography.headlineSmall.copy(fontWeight = FontWeight.Bold),
            keyboardOptions = KeyboardOptions(
                keyboardType = KeyboardType.Ascii,
                capitalization = KeyboardCapitalization.Characters,
                autoCorrectEnabled = false,
            ),
            modifier = Modifier.fillMaxWidth(),
        )
        OutlinedTextField(
            name,
            { name = it.take(80) },
            label = { Text("Name for this phone (if the code has none)") },
            singleLine = true,
            modifier = Modifier.fillMaxWidth(),
        )
        s.error?.let { Text(it, color = MaterialTheme.colorScheme.error) }
        Button(
            onClick = { vm.pair(cleaned, name) },
            enabled = !s.busy && cleaned.length == 8,
            modifier = Modifier.fillMaxWidth().height(52.dp),
        ) { Text(if (s.busy) "Connecting…" else "Connect") }
        Text(
            "The code works once, for 10 minutes. You only do this once per phone.",
            style = MaterialTheme.typography.bodySmall,
        )
    }
}

@Composable
private fun SetupScreen(s: Screen.Setup, onEnroll: () -> Unit, onRecheck: () -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text("Set up this phone", style = MaterialTheme.typography.headlineSmall)
        if (s.problems.isNotEmpty()) {
            Text("This phone can't take cards yet:")
            s.problems.forEach { Text("• $it") }
            Button(onClick = onRecheck, modifier = Modifier.fillMaxWidth()) { Text("Check again") }
        }
        if (s.canEnroll) {
            Text("Register this phone with Visa once (it needs the Tap to Pay Ready app).")
            s.message?.let { Text(it, color = MaterialTheme.colorScheme.error) }
            Button(onClick = onEnroll, modifier = Modifier.fillMaxWidth()) { Text("Enroll this phone") }
        }
    }
}

@Composable
private fun PendingScreen(
    s: Screen.Pending,
    userName: String?,
    terminal: String?,
    onTake: (TapCharge) -> Unit,
    onRefresh: () -> Unit,
) {
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text("Payments waiting", style = MaterialTheme.typography.headlineSmall)
        terminal?.let { Text("Terminal: $it", style = MaterialTheme.typography.bodySmall) }
        userName?.let { Text("Signed in as $it", style = MaterialTheme.typography.bodySmall) }
        if (s.offline) {
            Text("No connection: the list will refresh when the phone is back online.", color = MaterialTheme.colorScheme.error)
        }
        s.error?.let { Text(it, color = MaterialTheme.colorScheme.error) }
        if (s.payments.isEmpty()) {
            Text("Nothing to charge. On the till, choose Card → Phone tap.", style = MaterialTheme.typography.bodyMedium)
            OutlinedButton(onClick = onRefresh) { Text("Refresh") }
        }
        LazyColumn(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            items(s.payments, key = { it.paymentId }) { p ->
                Card(Modifier.fillMaxWidth().clickable { onTake(p) }) {
                    Row(Modifier.padding(16.dp), verticalAlignment = Alignment.CenterVertically) {
                        Column(Modifier.weight(1f)) {
                            Text("${p.amount.toPlainString()} ${p.currency}", style = MaterialTheme.typography.titleLarge,
                                fontWeight = FontWeight.Bold)
                            Text("Cashier: ${p.cashier}", style = MaterialTheme.typography.bodySmall)
                            if (p.claimedByThisDevice) Text("Already taken by this phone", style = MaterialTheme.typography.bodySmall)
                        }
                        Icon(Icons.Filled.Contactless, contentDescription = "Charge", modifier = Modifier.size(32.dp))
                    }
                }
            }
        }
    }
}

@Composable
private fun ReadyScreen(charge: TapCharge, readerName: String, onCharge: () -> Unit) {
    Centered {
        Icon(Icons.Filled.Contactless, contentDescription = null, modifier = Modifier.size(72.dp))
        Spacer(Modifier.height(16.dp))
        Text("${charge.amount.toPlainString()} ${charge.currency}", style = MaterialTheme.typography.displaySmall,
            fontWeight = FontWeight.Bold)
        Text("Cashier: ${charge.cashier}")
        Spacer(Modifier.height(24.dp))
        Button(onClick = onCharge, modifier = Modifier.fillMaxWidth().height(56.dp)) { Text("Charge: ask for the card") }
        Spacer(Modifier.height(8.dp))
        Text(readerName, style = MaterialTheme.typography.bodySmall)
    }
}

@Composable
private fun DoneScreen(status: PaymentStatus, onNext: () -> Unit) {
    val (icon, title, color) = when (status.outcome) {
        "paid" -> Triple(Icons.Filled.CheckCircle, "Approved", Color(0xFF15803D))
        "declined" -> Triple(Icons.Filled.ErrorOutline, "Declined", MaterialTheme.colorScheme.error)
        "cancelled" -> Triple(Icons.Filled.ErrorOutline, "Cancelled", MaterialTheme.colorScheme.error)
        "attention" -> Triple(Icons.Filled.HelpOutline, "Supervisor needed", Color(0xFFB45309))
        else -> Triple(Icons.Filled.ErrorOutline, "Not paid", MaterialTheme.colorScheme.error)
    }
    val detail = when (status.outcome) {
        "paid" -> "${status.amount} ${status.currency} paid. The till prints the receipt."
        "declined", "cancelled", "failed" ->
            "Nothing was taken from the card. ${status.errorMessage ?: ""}\nTo try again, the cashier sends the payment again from the till."
        "attention" -> status.errorMessage ?: "A supervisor must check this payment in the Business Center."
        else -> status.errorMessage ?: status.status
    }
    Centered {
        Icon(icon, contentDescription = null, tint = color, modifier = Modifier.size(80.dp))
        Spacer(Modifier.height(12.dp))
        Text(title, style = MaterialTheme.typography.headlineMedium, color = color, fontWeight = FontWeight.Bold)
        Spacer(Modifier.height(8.dp))
        Text(detail, textAlign = TextAlign.Center)
        Spacer(Modifier.height(24.dp))
        Button(onClick = onNext, modifier = Modifier.fillMaxWidth()) { Text("Next payment") }
    }
}

@Composable
private fun Message(
    icon: ImageVector,
    title: String,
    text: String,
    primary: Pair<String, () -> Unit>,
    secondary: Pair<String, () -> Unit>? = null,
) {
    Centered {
        Icon(icon, contentDescription = null, modifier = Modifier.size(64.dp))
        Spacer(Modifier.height(12.dp))
        Text(title, style = MaterialTheme.typography.headlineSmall, textAlign = TextAlign.Center)
        Spacer(Modifier.height(8.dp))
        Text(text, textAlign = TextAlign.Center)
        Spacer(Modifier.height(24.dp))
        Button(onClick = primary.second, modifier = Modifier.fillMaxWidth()) { Text(primary.first) }
        secondary?.let { (label, action) ->
            OutlinedButton(onClick = action, modifier = Modifier.fillMaxWidth()) { Text(label) }
        }
    }
}

@Composable
private fun Centered(content: @Composable () -> Unit) {
    Column(
        Modifier.fillMaxSize(),
        verticalArrangement = Arrangement.Center,
        horizontalAlignment = Alignment.CenterHorizontally,
    ) { content() }
}
