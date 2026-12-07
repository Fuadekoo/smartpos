import type { NextConfig } from "next";
import { PHASE_DEVELOPMENT_SERVER } from "next/constants";

/**
 * Production builds are a fully static site (`next build` → `out/`): plain
 * HTML/CSS/JS that any web server or CDN can host. There is no Node.js server
 * in production; the browser calls the API directly.
 *
 * - Same origin (recommended): serve `out/` from nginx and proxy `/api/` to
 *   the backend (see deploy/nginx.conf.template). Leave NEXT_PUBLIC_API_URL unset.
 * - Separate API domain: build with NEXT_PUBLIC_API_URL=https://api.example.com/api/v1
 *   and add the site's origin to the backend's CORS_ORIGINS.
 *
 * During `next dev` the static export is off so `/api/v1/*` can be proxied to
 * BACKEND_URL (rewrites are not available in a static export).
 */
export default function config(phase: string): NextConfig {
  const isDevServer = phase === PHASE_DEVELOPMENT_SERVER;
  const backendUrl = (process.env.BACKEND_URL ?? "http://localhost:4000").replace(/\/$/, "");

  return {
    output: isDevServer ? undefined : "export",
    // `/login` is emitted as `/login/index.html`, so any static host serves it
    // without extra rewrite rules.
    trailingSlash: true,
    // No image optimisation server in a static export.
    images: { unoptimized: true },
    reactStrictMode: true,
    experimental: { agentFeedback: true },
    turbopack: {
      rules: {
        "*.css": { loaders: ["@tailwindcss/turbopack"], as: "*.css" },
      },
    },
    ...(isDevServer && {
      // Otherwise `/api/v1/x` is redirected to `/api/v1/x/` before the rewrite runs.
      skipTrailingSlashRedirect: true,
      async rewrites() {
        return [{ source: "/api/v1/:path*", destination: `${backendUrl}/api/v1/:path*` }];
      },
    }),
  };
}
