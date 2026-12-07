# Supermarket POS Frontend

Web app for the Supermarket POS API: sign-in, back office and (in later phases) the point of sale.

Built with Next.js 16 (App Router), React 19, Tailwind CSS 4, shadcn/ui, TanStack Query, Zustand, React Hook Form and Zod.

**It's a static site.** `npm run build` writes plain HTML, CSS and JavaScript to `out/`. Production needs no Node.js server: nginx, a CDN or any static host can serve it. All data is loaded in the browser from the API.

## Quick start

Requires Node.js 20.19 or newer, with the backend running (see `../backend/README.md`).

```bash
npm install
cp .env.example .env.local   # BACKEND_URL defaults to http://localhost:4000
npm run dev                  # http://localhost:3000, with /api/v1 proxied to the backend
```

Sign in with the administrator account created by the backend seed. You'll be asked to replace the temporary password.

## Scripts

| Script | Purpose |
| --- | --- |
| `npm run dev` | Development server with hot reload and the API proxy |
| `npm run build` | Static export to `out/` |
| `npm start` (or `npm run preview`) | Serve the built `out/` locally the way production nginx does, with `/api/` proxied to `BACKEND_URL` |
| `npm run lint` / `npm run typecheck` | ESLint / TypeScript |
| `npm test` | Unit tests (Vitest) |
| `npm run format` | Prettier, with Tailwind class sorting |

## Deploying

The site is static, so there's nothing to run: build it and upload the files.

```bash
npm run build                 # writes out/
```

### nginx on the same domain as the API (recommended)

Copy `out/` to the server and use the example site [`deploy/nginx.conf`](deploy/nginx.conf). It:

- serves the static files, with HTTPS
- forwards `/api/` to the API (the backend Docker stack publishes it on port 4000), so the site and the API share one origin and the API's secure, `SameSite=strict` refresh cookie works
- sets security headers: Content Security Policy, HSTS, `X-Frame-Options`, `nosniff` and a referrer policy
- caches `/_next/static/*` permanently (the file names contain a content hash) and revalidates pages, so a new deployment shows up immediately

In the backend's `.env`, set `CORS_ORIGINS` and `PASSWORD_RESET_URL` to the site's public URL, for example `https://pos.example.com` and `https://pos.example.com/reset-password`.

### A CDN or another static host

Upload `out/`. If the API is on another domain, build with `NEXT_PUBLIC_API_URL=https://api.example.com/api/v1` and add the site's origin to the backend's `CORS_ORIGINS`. Keep both on the same parent domain (for example `pos.example.com` and `api.example.com`), because the refresh cookie is `SameSite=strict`. Add the security headers from `deploy/nginx.conf` in your host's settings.

## How it fits together

- **Tokens.** The access token is kept in memory only (`stores/auth-store.ts`), never in localStorage. On page load, `bootstrapSession()` swaps the httpOnly refresh cookie for a new access token. When a request gets a 401, the client refreshes once and retries. Parallel requests share that one refresh, because refresh tokens are single-use.
- **Access control.** `AuthGate` redirects signed-out users and users with a temporary password. The sidebar and `RequirePermission` hide what the user's role can't do. These checks are for UX only: the API enforces every permission.
- **Branches.** `useActiveBranch()` returns the working branch, which is remembered per user on the device. Users with access to every branch can also choose "All branches" for reporting.
- **Data.** Server data goes through TanStack Query (`lib/query-client.ts`). Client-only state goes in Zustand stores (`stores/`). Forms use React Hook Form with Zod schemas (`lib/validation/`), and API validation errors are mapped onto fields by `applyApiError`.
- **Static-export rules for new pages.** Pages are client-rendered (`"use client"`). Use query strings for record pages (`/products/view/?id=…`), not dynamic `[id]` folders, because every route has to exist at build time. Rewrites, `headers()`, `proxy.ts`, Server Actions and request cookies aren't available in a static export.

```
app/(auth)/        login, forgot/reset password, change password
app/(app)/         signed-in pages inside the sidebar shell
components/ui/     shadcn/ui primitives (generated; edit sparingly)
components/        layout, auth guards, form building blocks
lib/api/           fetch client, error type, API types
lib/               navigation (permission-filtered), query client, validation
stores/            Zustand: auth session, active branch
deploy/nginx.conf  example nginx site (static files + /api/ proxy)
scripts/preview.mjs  local static preview server
tests/             Vitest unit tests
```

## Configuration

| Variable | When | Purpose |
| --- | --- | --- |
| `BACKEND_URL` | dev and preview | Where `/api/v1/*` is forwarded |
| `NEXT_PUBLIC_API_URL` | build | API base URL baked into the site. Leave empty for same-origin `/api/v1` (recommended). |
| `NEXT_PUBLIC_APP_NAME` | build | Product name in the browser tab and the sidebar |
