# SmartPOS Tap: Android companion app

Takes card payments for the SmartPOS till on an Android phone's NFC reader.
In production it uses the Visa Acceptance Devices **Tap to Pay on Android**
SDK. For testing it uses a simulated reader.

```
Till (web POS)            Server                         Phone (this app)
Card → Phone tap  ──►  POST /orders/:id/pay-card
                        (PENDING, amount from server)
                                                 ◄──  GET  /payments/pending
                                                 ◄──  POST /payments/:id/claim   (one phone only)
                                                       customer taps the card (SDK or simulator)
                                                 ◄──  POST /payments/:id/result  (idempotent)
                        APPROVED → sale completed
polls GET /payments/:id ◄─┘
```

## Builds

| Flavor | Reader | When |
|--------|--------|------|
| `mock` | Simulated reader only (no Visa SDK). Allows plain HTTP to a LAN/emulator server. | Development, demos, training. |
| `visa` | Visa Tap to Pay SDK (`io.payworks:paybutton-android` and `mpos.android.taptophone` 2.119.0, from `https://repo.visa.com/mpos-releases/`). HTTPS only. | Pilot and production. |

The **server** decides how cards are charged (`TAP_TO_PHONE_MODE`). A `visa`
build still shows the simulator when the server is in `mock` mode, and a `mock`
build refuses to run when the server is in `sdk` mode.

```bash
./gradlew testMockDebugUnitTest      # unit tests (payment flow, restart and offline rules)
./gradlew assembleMockDebug          # simulated reader, for the emulator: server http://10.0.2.2:4000/api/v1
./gradlew assembleVisaRelease        # real taps: needs keystore.properties (below)
```

Requirements: JDK 17, Android SDK with platform 37, Android Gradle Plugin 9.1
(Kotlin is built in) and Kotlin 2.4. The Visa SDK's own dependencies need these
versions. Visa's minimum is Kotlin 2.1 and AGP 8.2.

### Release signing

Create `keystore.properties` next to this README. It is git-ignored; never
commit it or the keystore:

```properties
storeFile=release.jks
storePassword=…
keyAlias=smartpos-tap
keyPassword=…
```

The Visa SDK publishes release builds only, and Play Integrity rejects
debuggable apps, so real taps need `assembleVisaRelease`.

## Trying it in mock mode

1. Backend `.env`: `TAP_TO_PHONE_MODE=mock`. Restart the API.
2. Install the `mock` debug build on an emulator or phone. Sign in with a
   cashier account (it needs `pos:sell`). The server address is
   `http://10.0.2.2:4000/api/v1` on the emulator, or `http://<pc-ip>:4000/api/v1`
   on a phone on the same Wi-Fi.
3. **Connect the phone (once):** in the web app open **Settings → Terminals →
   Connect a terminal**, pick a name and branch, and press **Get a code**. On the
   phone's *Connect this phone* screen, type the code and press **Connect**. The
   phone then shows as *Online · ready* in Settings → Terminals.
4. On the till, add items, press **Pay**, choose **Card → Phone tap**, then
   **Pay by card (phone tap)**.
5. On the phone the payment appears under *Payments waiting*. Tap it, press
   **Charge**, then pick an outcome on the simulated reader. The till shows the
   result within a couple of seconds.

The simulator also has **No answer (simulate a crash mid-payment)**. The app
then shows *Result unknown: do NOT charge again*, exactly as after a real crash.

## Terminal status (heartbeat)

While signed in and connected, the app sends `POST /devices/heartbeat` every 20
seconds and whenever its state changes. The heartbeat carries the state (idle,
busy, setup, attention or error), the payment in progress, reader readiness,
problems, battery and the app, model and Android versions. Settings → Terminals
shows a phone as offline after a minute without one.

If the phone is disconnected or turned off there, the app goes back to *Connect
this phone*, or shows that it was turned off. It never does this in the middle
of a payment: a result already started is still sent.

## Safety rules (built in)

- **Amount:** always the server's (the claim response). The phone cannot change it.
- **Connected phones only:** a phone must be paired in Settings → Terminals
  (one-time code) and turned on to get the Visa key, see payments or claim them.
- **One phone per payment:** the server's claim is compare-and-set, keyed to
  this install's random device id and the signed-in user.
- **Never charge twice:** each step is written to storage before it runs
  (`CLAIMED → CHARGING → RESULT_READY`). After a restart:
  - `CLAIMED`: the reader never started, so it is safe to charge;
  - `RESULT_READY`: the saved result is sent again (the server ignores repeats);
  - `CHARGING` / `UNKNOWN`: the reader is **never** started again. The app asks
    the server; if the server has no result, it shows *Result unknown*. A
    supervisor checks the Business Center and either leaves it (the server
    flags it) or confirms *not charged*.
- **No network:** results are kept on the phone and sent when the connection
  returns. The pending list shows an offline notice.
- **Secrets:** the refresh token and the Visa secret key are encrypted with an
  AES key held in the Android Keystore. `allowBackup=false` and the backup
  rules exclude everything. The window has `FLAG_SECURE` (no screenshots).
- **Card data:** none is stored. Only the SDK transaction identifier is
  reported (plus last 4 digits when available).

## Visa SDK calls used (from Visa's integration guide)

`MposUi.create(ProviderMode.TEST|LIVE, merchantId, merchantSecret,
AccessoryParameters.Builder(AccessoryFamily.TAP_TO_PHONE).integrated().build())`,
`mposUi.tapToPhone.isDeviceEnrolled()`, `mposUi.tapToPhone.enrollDevice(activity, requestCode)`
with `EnrollResultIntent.*`, `TransactionParameters.Builder().charge(BigDecimal, Currency).customIdentifier(paymentId).build()`,
`mposUi.createTransactionIntent(...)` with `MposUi.REQUEST_CODE_PAYMENT`, and
`MposUi.RESULT_CODE_APPROVED` / `RESULT_CODE_FAILED` / `RESULT_EXTRA_TRANSACTION_IDENTIFIER`.
Gaps in the guide are listed in [GO_LIVE.md](../GO_LIVE.md#gaps-in-visas-documentation-to-confirm-with-visa-before-live).
