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
- [E-invoicing plan](backend/docs/PHASE-10-E-INVOICING.txt): deferred feature, design and integration notes
