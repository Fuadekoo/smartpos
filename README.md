# Supermarket

Inventory management and point of sale for supermarkets: products and stock across branches, fast checkout with split payments, purchasing, customers and suppliers, cash shifts, expenses, and reports.

| Folder | What it is | Stack |
| --- | --- | --- |
| [`backend/`](backend/README.md) | REST API (`/api/v1`) | Node.js, Express 5, TypeScript, PostgreSQL, Prisma |
| [`frontend/`](frontend/README.md) | Web app, built as a static site | Next.js 16 (static export), React 19, Tailwind CSS 4, shadcn/ui |

## Quick start

Requires Node.js 20.19 or newer and PostgreSQL 15 or newer.

Each app has its own dependencies and scripts. Run its commands from its folder.

```bash
# API (terminal 1)
cd backend
npm install
cp .env.example .env          # set DATABASE_URL and two different JWT secrets
npm run db:migrate:deploy     # create the tables
npm run db:seed               # roles, main branch, one user per role, sample catalog
npm run dev                   # http://localhost:4000  (docs: /api/docs)

# Web app (terminal 2)
cd frontend
npm install
npm run dev                   # http://localhost:3000
```

The seed creates one demo user per role (`admin`, `manager`, `cashier`, `inventory`, `accountant`), all with the password `Demo123!`. See the [backend README](backend/README.md) for what each role can do.

## Common scripts

| Folder | Script | Purpose |
| --- | --- | --- |
| `backend/` | `npm run dev` / `npm run build` / `npm start` | Develop, build, run the build |
| `backend/` | `npm test` / `npm run test:coverage` | Tests. Database tests use a separate `<name>_test` database. |
| `backend/` | `npm run db:migrate:deploy` / `npm run db:seed` | Apply migrations / seed the database |
| `frontend/` | `npm run dev` | Development server, with the API proxied |
| `frontend/` | `npm run build` / `npm run preview` | Static export to `out/` / preview it locally |
| both | `npm run typecheck` / `npm test` | Type check / unit tests |
| `frontend/` | `npm run lint` | ESLint |

## How the pieces connect

The frontend is a static site: `npm run build` produces plain HTML, CSS and JavaScript in `frontend/out/`, so production runs no Node.js server for it. In production, nginx serves those files and forwards `/api/` to the API. In development, `next dev` forwards it instead. Either way the browser sees one origin, so the API's secure, httpOnly refresh cookie works without cross-site setup. The API calculates every price and total and enforces every permission; the frontend never decides either.

## Card payments (Visa Acceptance Solutions)

Card payments are off by default: `PAYMENT_PROVIDER=disabled`, so CARD is recorded manually with a reference, as before. To turn them on:

- **Offline demo (no account needed):** in `backend/.env` set `PAYMENT_PROVIDER=mock` and `PAYMENT_ENV=sandbox`. The pay dialog's card step then lets you pick an outcome: approved, declined, insufficient funds or timeout.
- **Visa Acceptance, from the web app (recommended):** an administrator opens **Settings → Payments**, chooses **Visa Acceptance**, and enters the merchant ID, key ID and secret key under *Test keys* (and later *Production keys*). **Test connection** checks them, and the **Test mode / Production** switch chooses which set is used. Secret keys are encrypted in the database with `SETTINGS_ENCRYPTION_KEY` (set it in `backend/.env`), are never shown again, and take effect without a restart. Saved settings replace the payment values in `.env`.
- **Visa Acceptance sandbox, from `.env`:** copy the payment lines from [`backend/.env.sandbox.example`](backend/.env.sandbox.example) and fill in your sandbox merchant id and REST shared-secret key. Use a separate database.
- **Production:** see [GO_LIVE.md](GO_LIVE.md). It changes environment variables only.

How it works:

1. The cashier chooses **Card** in the pay dialog and presses **Pay by card**.
2. The card is typed into the gateway's secure fields (Microform v2), and only a one-time token reaches the API.
3. The API saves a `PENDING` payment with an idempotency key and charges the card once.
4. On approval, the API completes the sale through the normal checkout: same stock, receipt, cash-shift and report effects, with a `CARD` tender linked to the card payment.
5. The screen polls until the result is final. On a decline the cashier can retry with another card or another method.

Cancelling a sale voids the card charge, and a return with refund method **Card** refunds it. A reconciliation job rechecks payments whose result was unknown (timeouts) and gives back any charge whose sale never completed. A signed webhook endpoint speeds this up.

While `PAYMENT_ENV=sandbox`, a yellow **TEST MODE** banner is shown, and **Card payments → Test cards** lists the official sandbox cards. Code lives in `backend/src/services/payments/` (providers), `backend/src/services/cardPayment.service.ts` (flow) and `frontend/components/payments/`.

## Tap to phone (Android companion app)

An Android phone can charge the card instead of the web card form. The till chooses **Card → Phone tap**. The [SmartPOS Tap app](android-pos-companion/) picks up the payment, the customer taps their card on the phone, and the app reports the result. The sale then completes through the normal checkout.

- **API:** `POST /orders/:id/pay-card` (Idempotency-Key), `GET /payments/pending`, `POST /payments/:id/claim`, `POST /payments/:id/result` and `GET /payments/:id`. Code is in `backend/src/services/tapToPhone.service.ts`.
- **Modes:** `TAP_TO_PHONE_MODE=mock` (simulated taps, for testing) or `sdk` (Visa Tap to Pay SDK, with `VA_TAP_SECRET_KEY`).
- **Connecting phones:** **Settings → Terminals → Connect a terminal** gives a one-time code. Type it into the app once. The same page shows each phone's live status (online or offline, taking a payment, reader ready, problems, battery, user), and lets you rename a phone, move it to a branch, turn it off or disconnect it. Only connected, active phones can take payments. API: `/devices` (code in `backend/src/services/device.service.ts`).
- **Checking:** results come from the phone, so a supervisor checks them daily under **Card payments → Phone taps to check**.

Setup, safety rules and going live: [android-pos-companion/README.md](android-pos-companion/README.md) and [GO_LIVE.md](GO_LIVE.md#tap-to-phone-going-live).

## Selling offline

The POS keeps working when the server or the internet is down, once a till has loaded it online.

- **Product list on the till:** while online, each till downloads products, prices, price rules, customers and receipt details for its branch (`GET /api/v1/pos/offline-pack`), every 5 minutes. It is kept in the browser's localStorage.
- **Offline sales:** while offline, the till calculates prices with the same rules as the server. Cash, mobile money, bank transfer, cheque and "other" are accepted. **Customer credit** needs the server, so it is hidden. **Card** works as a manual fallback: the cashier charges the card on the shop's stand-alone terminal and enters its approval code. If the code is entered later, the sale is held (**Needs card code**) and is not synced until the code is added. Each sale is saved on the device with a temporary receipt number (`OFF-<branch>-<MMDD>-0001`).
- **Sync:** when the server can be reached again, saved sales are sent automatically, oldest first, through the normal checkout. Each sale carries its own idempotency key, so a sale is never recorded twice. The server prices each sale again, deducts stock and assigns the real receipt number.
- **Header badge:** shows Online, Offline, or how many sales are waiting to sync. Clicking it lists waiting, failed and recently synced sales, with receipts. A sale the server refuses (out of stock, or the shift was closed) is marked **Needs attention**, with the reason and a **Retry** button.
- **Before selling offline:** the cashier must have opened a shift while online, if the branch requires shifts. Holding and resuming sales need the server.
- **Reload while offline:** this works in production builds only. A service worker (`public/sw.js`) keeps the app's files on the device; API data is never cached by it. The till must have been opened online once after deployment. `next dev` does not register the service worker. To test offline in development, keep the page open and stop the backend, or switch the browser's DevTools Network panel to "Offline".

## Deployment

- **API:** Docker. `backend/docker-compose.yml` runs PostgreSQL, the migrations and seed, and the API. See the [backend README](backend/README.md#deployment).
- **Web app:** static files. Run `npm run build` in `frontend/` and upload `out/` to nginx, a CDN or any static host. To serve it on the same domain as the API, use the example nginx site [`frontend/deploy/nginx.conf`](frontend/deploy/nginx.conf). See the [frontend README](frontend/README.md#deploying).

## Continuous integration

[`.github/workflows/ci.yml`](.github/workflows/ci.yml) runs on every push to `main` and on every pull request:

- **backend:** type check, migrations against a real PostgreSQL, the full test suite with coverage thresholds, and a build
- **frontend:** lint, type check, unit tests and a production build

## Documentation

- [Backend README](backend/README.md): API overview, business rules, configuration, deployment (Docker) and operations
- [Frontend README](frontend/README.md): architecture, authentication flow and configuration
- [GO_LIVE.md](GO_LIVE.md): moving card payments from the sandbox to production
- [E-invoicing plan](backend/docs/PHASE-10-E-INVOICING.txt): deferred feature, design and integration notes
