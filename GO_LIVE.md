# Card payments: going live

How to move card payments (Visa Acceptance Solutions / Cybersource) from the
**sandbox** to **production**. No code changes are needed.

**Recommended: Settings → Payments.** An administrator types the test keys and
the production keys into the web app. Secret keys are encrypted in the database
with `SETTINGS_ENCRYPTION_KEY` and are never shown again. One switch,
**Test mode / Production**, chooses which keys are used. It takes effect at
once, without a restart, and asks for confirmation before going live. Saving
is refused while a card payment is in progress. **Test connection** checks the
keys with Visa without moving money. Every change is in the audit log
(`PAYMENT_SETTINGS_UPDATED`), which records which keys changed but never
their values. Once settings are saved there, the payment values in `.env`
are ignored; delete the secret lines from `.env`.

Test payments made before the switch keep their environment. The app never
voids or refunds them with production keys. Such a payment is flagged *check*
so a supervisor can refund it in the sandbox Business Center and mark it
checked.

**Alternatively, `.env`.** Leave Settings → Payments unsaved and use the
environment variables below.

The API checks the payment settings at startup and refuses to start when they
are incomplete or inconsistent. For example, it will not start with
`PAYMENT_ENV=production` on the sandbox host, with the mock provider in
production, or on a database that holds sandbox card payments.

---

## 0. Before go-live day

- [ ] **Merchant account.** Your production Visa Acceptance merchant account is
      approved and boarded with an acquiring bank. Confirm the currency (or
      currencies) and card brands enabled on it.
- [ ] **Billing address rule.** Ask Visa Acceptance to enable *relaxed
      requirements for address data* if walk-in customers won't give an
      address. If you don't, the store address in `VA_BILL_TO_*` is sent with
      every authorization.
- [ ] **Production key.** In the production Business Center
      (https://businesscenter.cybersource.com), go to Payment Configuration →
      Key Management and create a **REST – Shared Secret** key. Note the key
      id and the secret. Sandbox keys do not work in production.
- [ ] **HTTPS.** The POS is served over HTTPS on its final domain. The card
      fields only load on `https://` origins in production.
- [ ] **Production database.** A database separate from the sandbox one, with
      migrations applied (`npm run db:migrate:deploy`) and backups scheduled.

## 1. Switch the keys

**In the web app:** Settings → Payments → *Production keys* tab. Enter the
merchant ID, key ID, secret key and webhook secret (plus the Acceptance Devices
secret key for phone taps), press **Test connection**, choose **Production**
and **Save**. The server must have `SETTINGS_ENCRYPTION_KEY` set (32 random
bytes, base64). Keep a copy somewhere safe: if it changes, the saved keys must
be entered again.

**Or with environment variables:**

Start from [`backend/.env.production.example`](backend/.env.production.example).
Compared with the sandbox, these lines change:

| Variable | Sandbox | Production |
|---|---|---|
| `DATABASE_URL` | sandbox database | **production database** |
| `PAYMENT_PROVIDER` | `visa-acceptance` or `mock` | `visa-acceptance` |
| `PAYMENT_ENV` | `sandbox` | `production` |
| `VA_HOST` | `apitest.cybersource.com` | `api.cybersource.com` |
| `VA_MERCHANT_ID` | sandbox merchant id | production merchant id |
| `VA_KEY_ID` / `VA_SECRET_KEY` | sandbox REST key | **new** production REST key |
| `VA_WEBHOOK_SECRET` | optional | **required** |
| `VA_TARGET_ORIGINS` | `http://localhost:3000` | `https://your-pos-domain` |
| `PAYMENT_CURRENCY` | e.g. `USD` | empty (store currency) or your account's currency |
| `VA_BILL_TO_*` | sample address | the store's real address |

- Put the secrets in your secret store or the server's environment, not in git.
- The API never logs them and never sends them to the browser.
- Restart the API. Its startup log line shows
  `cardPayments: "visa-acceptance (production)"`.
- The yellow **TEST MODE** banner disappears from the web app.

## 2. Content Security Policy

[`frontend/deploy/nginx.conf`](frontend/deploy/nginx.conf) already allows the
Microform script and iframes from the `flex` / `testflex` hosts. After
deploying, open the POS, start "Pay by card" and check the browser console:
there should be no CSP errors. If the card fields don't appear, compare the
script URL in the network tab with the CSP hosts and add the missing one.

## 3. Register and verify webhooks

1. Create a webhook (notification subscription) for your production
   organization pointing to:
   `https://<api-domain>/api/v1/card-payments/webhooks/visa-acceptance`
   - Event types: `payments.authorization.status.*`, `payments.capture.status.*`,
     `payments.void.status.*`, `payments.refund.status.*`,
     `payments.reversal.status.*`
   - Reference: https://developer.cybersource.com/docs/cybs/en-us/webhooks/implementation/all/rest/webhooks.md
2. Create the webhook's shared secret key and put it in `VA_WEBHOOK_SECRET`.
3. Check that a delivery arrives. On the **Card payments** page, the payment's
   history shows a `webhook` entry. If the signature is rejected, the API logs
   `Rejected card webhook` with the reason: `MISMATCH` (wrong secret), `EXPIRED`
   (clock skew) or `MISSING` (no `v-c-signature` header).

Webhooks are a safety net, not a requirement for each sale. The cashier's
screen gets its answer directly, and the reconciliation job (every
`PAYMENT_RECONCILE_INTERVAL_MINUTES`) catches anything that was missed.

## 4. One small live transaction

With a real card of your own:

1. Ring up a cheap item (for example 1.00) and pay with **Pay by card**.
2. Expect **Approved**, a printed receipt, and the sale in **Sales** paid by `CARD`.
3. On **Card payments**, the payment shows *Approved*, the last 4 digits, an
   auth code and the gateway id. Find the same transaction in the production
   Business Center (Transaction Management) using that gateway id.
4. **Cancel the sale** from Sales. The card payment becomes *Voided*. Check
   the void in the Business Center too.
5. Optionally repeat with a sale you **return** the next day (after
   settlement) with refund method **Card**. The payment becomes *Partly
   refunded* or *Refunded*.

## 5. Production logging and alerts

Point your log shipping and alerting at the API logs (JSON lines on stdout) and
alert on:

- `Card payment reconciliation`: lists counts of rechecked or reversed payments
  (informational, but a sudden rise means gateway trouble)
- `Card status check failed`, `Card reversal retry failed`,
  `Card authorization threw`: gateway connectivity problems
- `Rejected card webhook`: signature misconfiguration or abuse
- `Card payment environment check failed`: the API stopped because of a
  sandbox/production database mix-up

Also review the **Card payments** page daily for *Needs attention* or long
*Pending* entries. Their `errorCode` (for example `REVERSAL_FAILED`,
`CHECK_GATEWAY`) tells you what to do in the Business Center.

## 6. Confirm settlement

- The day after the first live sales, confirm the batch settled in the Business
  Center (Reports → Payment Batch Detail) and that the funds reached the merchant
  bank account, minus fees, on the schedule agreed with your acquirer.
- Compare the day's card total in **Reports** (payments by method = Card) with
  the settled batch total. Differences should match same-day voids.

## Rolling back

Set `PAYMENT_PROVIDER=disabled` and restart. The POS returns to recording card
payments manually (with a reference number), as before the integration. Existing
card payments, their history and reversals stay in the database.

---

### What runs where (for support staff)

- **Card data:** typed into Visa Acceptance's secure fields (Microform). The
  POS servers only receive a one-time token. The database stores the last 4
  digits, the brand, the auth code and the gateway id. It never stores the card
  number, the CVV or the token.
- **Duplicate protection:** every "Charge" press carries an idempotency key,
  and one cart can have only one card payment in progress.
- **Unknown outcome (timeout):** the authorization is never retried. The
  payment stays *Pending*, the cashier is told not to charge again, and the
  reconciliation job asks the gateway. If the money was taken but the sale did
  not complete, it is voided automatically.

---

# Tap to phone: going live

An Android phone running the **SmartPOS Tap** companion app
([android-pos-companion/](android-pos-companion/)) charges the card on its own
NFC reader with the Visa Acceptance Devices **Tap to Pay on Android** SDK. The
till asks for the payment (*Card → Phone tap*). The phone picks it up, the
customer taps, and the phone reports the result.

## Modes (`TAP_TO_PHONE_MODE`)

| Mode | What it does | Use |
|------|--------------|-----|
| `disabled` | No phone tap option on the till. | Default. |
| `mock` | The phone shows a simulated reader (Approve / Decline / …). No card is read and no money moves. | Testing, training. Refused when `PAYMENT_ENV=production`. |
| `sdk` | Real taps through the Visa SDK. `PAYMENT_ENV=sandbox` means the SDK's TEST provider; `production` means LIVE. | Pilot, then live. |

## 1. Get the keys (Business Center)

1. **Merchant ID**: `VA_TAP_MERCHANT_ID`. If empty, `VA_MERCHANT_ID` is used.
2. **Acceptance Devices Secret Key**: `VA_TAP_SECRET_KEY`. Create it under
   *Payment Configuration → Key Management → Acceptance Devices Secret Key*, or
   with `POST /kms/v2/keys-sym-pos`. Use the test portal for the sandbox and the
   production portal for live. **Never commit it, and never put it in the app.**

The server sends the key only to **paired, active terminals** (see *Phones*
below) whose user has `pos:sell` (`GET /payments/device-config`). It is never cached, and each time it is sent,
an audit entry (`TAP_TO_PHONE_KEY_ISSUED`) records the device id. The phone
stores the key encrypted with an Android Keystore key. To rotate the key: make
a new one in the Business Center, update `VA_TAP_SECRET_KEY`, restart the API,
then sign the phones out and back in.

## 2. Phones

Visa's requirements: Android 12+ (security patch May 2022 or later), NFC, Google
Play services, a hardware-backed keystore, the **Tap to Pay Ready** app
(`com.visa.kic.app.kernel`), not rooted, developer options **off**, and
automatic date and time **on**. The app checks what it can on its *Set up this
phone* screen and then enrolls the phone with Visa once (`enrollDevice`).

Install the **release** build of the `visa` flavor (see the app's README). The
Visa SDK ships release builds only, and Play Integrity rejects debuggable apps.

**Connect each phone** in **Settings → Terminals → Connect a terminal**. This
gives a one-time code that lasts 10 minutes. Type it into the app after signing
in. Only connected terminals that are turned on can get the key, see payments
or claim them. The same screen shows each phone's live status: online, offline,
taking a payment, reader ready, problems, battery and signed-in user. The
phones send a heartbeat every 20 seconds; a phone not heard from for a minute
shows as offline. If a phone is lost, **turn it off** or **disconnect** it
there. It stops taking payments at once, though a payment it already took can
still report its result. Pairing, changes and disconnections are in the audit
log (`DEVICE_PAIRED`, `DEVICE_UPDATED`, `DEVICE_UNPAIRED`).

## 3. Switch to live

```env
PAYMENT_ENV=production
TAP_TO_PHONE_MODE=sdk
VA_TAP_MERCHANT_ID=<production merchant id>
VA_TAP_SECRET_KEY=<production Acceptance Devices secret key>
```

The API refuses to start with `TAP_TO_PHONE_MODE=sdk` and no key, or with
`mock` in production. Restart the API, sign each phone out and back in, and
check that the app's yellow TEST MODE strip is gone.

## 4. One small live tap

Ring up a small sale, choose *Card → Phone tap*, and tap a real card on the
phone. Check that the till shows the receipt and the sale is *Completed*. In
**Card payments**, find the payment (phone icon). Find the same transaction in
the Business Center: search for the transaction id shown as *Gateway id*. Its
custom identifier is our payment id. Refund it in the Business Center, then
use **Mark as checked** with the refunded amount.

## 5. Daily check (required)

Phone results come **from the phone**, not from the gateway. The server only
accepts them from the device and user that claimed the payment, and keeps a full
history, but a person must compare them with the bank's records:

- **Card payments → Phone taps to check** lists unchecked tap payments.
- Compare each with the Business Center transaction report (amount, transaction
  id), then press **Mark as checked**.
- Payments marked **Needs attention** (`CHECK_GATEWAY`) need action:
  - an approval that could not complete its sale (cart discarded, amount
    differs, or the sale was cancelled): **refund it in the Business Center**,
    then *Mark as checked* with the refunded amount;
  - a phone that never reported: look the payment up in the Business Center. If
    it was charged, the phone reports it when it comes back online; otherwise
    mark it as checked.

## What is not automatic (by design)

- **Voids and refunds of tap payments** are made in the Business Center, not
  from SmartPOS. The Visa guide describes a refund through the SDK on the phone,
  but SmartPOS does not drive it yet. Cancelling or returning a tap sale raises
  the *Needs attention* flag instead.
- **Never charged twice:** the phone writes each step to storage before taking
  it. After a crash in the middle of a charge it never starts the reader again.
  It asks the server, and if the server doesn't know either, it shows
  *Result unknown: do NOT charge again*.
- **Timeouts:** an order no phone picks up within `TAP_TO_PHONE_CLAIM_MINUTES`
  (default 3) expires, and nothing was charged. A claimed order with no result
  within `TAP_TO_PHONE_RESULT_MINUTES` (default 10) becomes *Failed / check*. A
  late APPROVED from that phone still completes the sale.

## Gaps in Visa's documentation (to confirm with Visa before live)

- The guide names `mposUi.latestTransaction` but documents none of its fields.
  The phone therefore sends no last 4 digits, auth code or brand for real taps
  (TODO in `VisaReaders.kt`).
- `RESULT_CODE_FAILED` covers "declined, aborted or failed" without saying
  which. The phone reports it as *Failed* (no money taken).
- Test cards for Tap to Pay in the TEST environment are not documented. Ask
  Visa which physical test cards to use.

## Manual card fallback (no connection)

When the till is offline, a card can still be taken on the shop's
**stand-alone card terminal**. The cashier chooses *Card* and types the
terminal's approval code. If the code isn't at hand, they leave it empty: the
offline sale is then **held** (*Needs card code* in the Sync panel) and is not
sent until the code is entered. It syncs as a CARD tender with provider
`card-terminal` and the approval code as its reference. Compare these with the
terminal's settlement report like any manual card payment.
