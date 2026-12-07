# Card payments: going live

How to move card payments (Visa Acceptance Solutions / Cybersource) from the
**sandbox** to **production**. No code changes: you only change environment
variables and point the API at the production database.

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

## 1. Swap the environment variables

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
