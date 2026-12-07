# Supermarket POS Backend

REST API for supermarket inventory management and point of sale: products and stock across branches, checkout with split payments, purchasing, customers and suppliers, cash shifts, expenses, reports and a dashboard.

Built with Node.js 24, Express 5, TypeScript, PostgreSQL 17 and Prisma 7.

## Contents

- [Quick start (development)](#quick-start-development)
- [Scripts](#scripts)
- [Project layout](#project-layout)
- [API overview](#api-overview)
- [Business rules worth knowing](#business-rules-worth-knowing)
- [Configuration](#configuration)
- [Testing](#testing)
- [Deployment](#deployment)
- [Operations](#operations)
- [Deferred: electronic invoicing](#deferred-electronic-invoicing)

## Quick start (development)

Requirements: Node.js 20.19 or newer, PostgreSQL 15 or newer.

```bash
npm install
cp .env.example .env          # set DATABASE_URL and two different JWT secrets
npm run db:migrate:deploy     # create the tables
npm run db:seed               # roles, permissions, main branch, one user per role, sample catalog
npm run dev                   # http://localhost:4000/api/v1  ·  docs: http://localhost:4000/api/docs
```

The seed creates one user per role. In development they all use the password **`Demo123!`** (override it with `SEED_PASSWORD`). Sign in with the username or the email:

| Role | Username | Email | Access |
| --- | --- | --- | --- |
| `ADMIN` | `admin` | `admin@supermarket.local` | Everything, all branches |
| `MANAGER` | `manager` | `manager@supermarket.local` | Daily branch operations; cannot create users or manage roles, branches or settings |
| `CASHIER` | `cashier` | `cashier@supermarket.local` | POS, own sales and own cash shift |
| `INVENTORY_MANAGER` | `inventory` | `inventory@supermarket.local` | Products, stock, purchasing, suppliers |
| `ACCOUNTANT` | `accountant` | `accountant@supermarket.local` | Payments, expenses, invoices, financial reports |

In production only `admin` is created (with `SEED_ADMIN_PASSWORD`), and it must change its password at first login.

Cash sales require an open cash shift. Before using the POS, create a register (`POST /cash-registers`) and open a shift (`POST /cash-shifts/open`). You can turn this rule off with the `pos.requireOpenShift` setting.

## Scripts

| Script | Purpose |
| --- | --- |
| `npm run dev` | Run in watch mode |
| `npm run build` | Generate the Prisma client and compile to `dist/` |
| `npm start` | Run the compiled build |
| `npm run typecheck` | Type-check without emitting |
| `npm test` | All tests (database tests use a separate `<name>_test` database) |
| `npm run test:coverage` | Tests with a coverage report (`coverage/index.html`); fails below the thresholds |
| `npm run db:migrate:deploy` | Apply pending migrations (safe for production) |
| `npm run db:migrate` | Create a new migration from schema changes (development only, interactive) |
| `npm run db:seed` | Seed reference data. Safe to run again: existing data is skipped |
| `npm run db:studio` | Browse the database |
| `npm run format` | Format with Prettier |

## Project layout

```
src/
  app.ts, server.ts      Express app factory; HTTP server with graceful shutdown
  config/                Validated environment variables, logger, Prisma client
  routes/                <feature>.routes.ts — URL, permission check and validation for each endpoint, plus its OpenAPI docs
  controllers/           <feature>.controller.ts — thin HTTP layer
  services/              <feature>.service.ts — business rules and transactions
  repositories/          <feature>.repository.ts — database access
  validators/            <feature>.validator.ts — Zod schemas (validation and OpenAPI)
  middleware/            authenticate, authorize, validate, rate limits, errors, request ids
  jobs/                  background maintenance
  constants/             permissions and default roles
  utils/                 decimals, document numbers, time zone handling, CSV, barcodes, errors
prisma/schema/           database schema, one file per domain (schema.prisma lists them)
prisma/migrations/       SQL migrations
prisma/seeds/            seed data (roles, users, reference data, sample catalog)
tests/                   unit/ and integration/ (run against a real PostgreSQL database)
docs/                    design notes (e-invoicing plan)
```

## API overview

All endpoints live under `/api/v1`. Every endpoint is documented in Swagger at `/api/docs`, with the raw OpenAPI document at `/api/docs.json`. A test fails if any route is missing from the documentation.

| Area | Endpoints |
| --- | --- |
| Access | `/auth`, `/users`, `/roles`, `/permissions` |
| Organisation | `/branches`, `/settings`, `/audit-logs` |
| Catalog | `/products` (import/export, price lists, barcode lookup), `/categories`, `/brands`, `/units`, `/tax-categories` |
| Stock | `/inventory` (levels, alerts, valuation, batches, stock in/out/count), `/stock-transfers`, `/stock-movements` |
| Selling | `/pos` (quote, carts, hold/resume, checkout), `/sales` (history, receipts, cancel), `/sale-returns`, `/payments` |
| Buying | `/suppliers` (statements, payments), `/purchases` (orders, receiving, returns) |
| Customers | `/customers` (credit, payments, statements, loyalty) |
| Money | `/expenses`, `/expense-categories`, `/cash-registers`, `/cash-shifts` |
| Insight | `/reports` (sales, products, categories, cashiers, branches, profit & loss, CSV export), `/dashboard` |

**Response format:** `{ success: true, message, data, meta? }` on success and `{ success: false, error: { code, message, details?, requestId } }` on error. Money is always returned as a decimal string (`"45.50"`).

**Authentication:** send `Authorization: Bearer <accessToken>`. Refresh tokens can only be used once; reusing an old one signs out every session from that login. Permissions are listed in `src/constants/permissions.ts`.

**Safe retries:** send an `Idempotency-Key` header to `POST /pos/checkout`, `/pos/carts/:id/checkout` and `/purchases/:id/receive`. Repeating a request with the same key returns the original result instead of repeating the action.

### Real-time updates (Socket.IO)

The API also serves Socket.IO at `/api/v1/realtime` (same origin and proxy rules as the REST API; nginx already forwards WebSocket upgrades). Connect with the access token:

```js
io(origin, { path: "/api/v1/realtime", auth: { token: accessToken } });
```

The token is checked like any REST request, and connected users are re-checked every minute: deactivated users and revoked sessions are disconnected. Clients only receive events for branches they can access.

| Event | Sent to | Payload |
| --- | --- | --- |
| `stock:changed` | users of that branch (and all-branch users) | branch, document number, who did it, and each product's movement type, quantity and new level. Sent after the transaction commits, for sales, returns, goods receipts, adjustments and transfers. |
| `presence:update` | users with `users:view` | `{ userId, online, lastSeenAt }`. "Offline" is announced 8 seconds after the last connection closes, so a page reload doesn't flicker. |
| `user:signed-in` | users with `users:view` | `{ userId, name, lastLoginAt }` |

`GET /users` includes `isOnline` and `lastSeenAt`. Presence is kept in memory, so run a single API instance (or add the Socket.IO Redis adapter before scaling out).

## Business rules worth knowing

- **Prices are always calculated on the server.** Prices and totals sent by the client are ignored. Carts are recalculated on every change and again at checkout.
- **Every stock change creates a stock movement record.** All stock changes go through `services/stockLedger.service.ts`, which locks the affected rows so two sales can't take the same stock. A database rule also prevents stock from going negative. Batch-tracked products are sold earliest-expiry first, and expired batches can't be sold.
- **Money** uses exact decimal arithmetic. It's stored with 2 decimal places, unit costs with 4 and quantities with 3.
- **Records aren't deleted.** Sales are cancelled or returned, expenses are voided, and products or suppliers with history are archived. Each of these is written to the audit log.
- **Report definitions:** net revenue excludes VAT and subtracts returns. Gross profit = net revenue − cost of goods sold. Net profit = gross profit − operating expenses − stock losses. Days follow `BUSINESS_TIMEZONE`.

## Configuration

Every variable is listed with comments in [`.env.example`](.env.example), and a test checks the list stays complete. In production the server refuses to start if:

- `CORS_ORIGINS` contains `*`
- the two JWT secrets are identical
- `BCRYPT_SALT_ROUNDS` is below 10
- any required variable is missing

Business settings (VAT-inclusive prices, return window, loyalty programme, receipt layout and so on) are managed through `/settings`, not through environment variables. Some settings can be overridden per branch.

## Testing

```bash
npm test
```

There's no separate setting for tests. They use the same server as `DATABASE_URL`, with a separate database whose name ends in `_test`: `supermarket` becomes `supermarket_test`. Each run creates that database if needed and applies the migrations to it first. Database tests empty all its tables, so they never touch the database in `DATABASE_URL` itself, and they refuse to empty any database whose name doesn't end in `_test`. When `DATABASE_URL` isn't set, those tests are skipped.

The suite covers calculations (tax, discounts, payment splitting, landed cost, report figures), concurrency (no overselling under parallel sales, no deadlocks), permissions and branch isolation, and complete flows from purchase to sale to report.

## Deployment

### Docker (recommended)

```bash
cp .env.example .env
# edit .env:
#   NODE_ENV=production
#   JWT_ACCESS_SECRET / JWT_REFRESH_SECRET: two different long random values
#   CORS_ORIGINS: your frontend URL(s)
#   SEED_ADMIN_PASSWORD: initial admin password
#   POSTGRES_PASSWORD: database password
#   remove any development-only values
docker compose up -d --build
```

The compose stack starts PostgreSQL, then a one-off `migrate` job (migrations plus the seed, which skips data that already exists), and starts the API only if that job succeeds. The API image runs as a non-root user and has a health check. Swagger is disabled in this stack unless you set `SWAGGER_ENABLED=true`.

Put a reverse proxy (nginx, Traefik or Caddy) in front of the API to handle HTTPS. Set `TRUST_PROXY` to the number of proxies in front of the API, so client IP addresses and rate limits are correct.

### Without Docker

```bash
npm ci
npm run build
NODE_ENV=production npm run db:migrate:deploy
NODE_ENV=production SEED_ADMIN_PASSWORD='...' npm run db:seed   # first deployment only
NODE_ENV=production npm start
```

Run it under a process manager such as systemd or pm2. The server finishes in-flight requests on `SIGTERM` before closing database connections.

### Production checklist

- [ ] HTTPS in front of the API; `COOKIE_SECURE` left on (it is on by default in production)
- [ ] Strong, different JWT secrets kept in a secret store
- [ ] `CORS_ORIGINS` limited to your frontend URL(s)
- [ ] Database backups scheduled and a restore tested (see below)
- [ ] The first admin's password changed; sample data and demo users not seeded (it is off by default in production)
- [ ] Business profile, tax rates and receipt text set through `/settings` and `/tax-categories`
- [ ] Monitoring watching `GET /api/v1/health/ready` (returns 503 when the database is unreachable)

## Operations

- **Health:** `GET /health` (the process is running) and `GET /api/v1/health/ready` (the database is reachable).
- **Logs:** in production, JSON lines on stdout and stderr. Every line includes the request id, which clients receive in the `X-Request-Id` response header. Passwords, tokens and secrets are removed from logs.
- **Background maintenance:** expired login tokens and idempotency keys are deleted every `MAINTENANCE_INTERVAL_MINUTES` minutes. It is safe to run on several API instances at once.
- **Backups:** use `pg_dump -Fc` daily and keep copies off the server. Restore with `pg_restore`.
- **Several API instances:** rate limits are currently counted separately by each instance. To share the limits across instances, configure a shared store for `express-rate-limit` (for example Redis).
- **Changing the database schema:** edit the domain file in `prisma/schema/` (for example `sales.prisma`), then run `npm run db:migrate` in development to create a migration, commit it, and run `npm run db:migrate:deploy` in production. Don't use `migrate dev` against production.
- **Dependency note:** `package.json` pins `effect` to `3.22.5` through `overrides`. It is a transitive dependency of the Prisma CLI, and the pin fixes a published security advisory (GHSA-7589-6fvf-x4pw). Remove the pin once Prisma ships a fixed version itself.

## Deferred: electronic invoicing

Ethiopian e-invoicing (originally Phase 10) has been deferred. The database tables are in place, and the full implementation plan is in [`docs/PHASE-10-E-INVOICING.txt`](docs/PHASE-10-E-INVOICING.txt). It covers where the code connects, the plug-in point for the tax authority's system, the retry rules, the configuration, the endpoints, the tests, and the information needed from the Ministry of Revenue.
