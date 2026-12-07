#!/usr/bin/env node
/**
 * Local preview of the static export, behaving like the production nginx:
 * serves out/ and forwards /api/* to BACKEND_URL. Development tool only; use
 * nginx or a CDN in production.
 *
 *   npm run build && npm run preview      # http://localhost:3000
 */
import { createReadStream, existsSync, statSync } from "node:fs";
import http from "node:http";
import net from "node:net";
import { extname, join, normalize, resolve, sep } from "node:path";

const ROOT = resolve("out");

if (!existsSync(join(ROOT, "index.html"))) {
  console.error(
    "No build found in out/. Run `npm run build` first, or use `npm run dev` while developing.",
  );
  process.exit(1);
}
const PORT = Number(process.env.PORT ?? 3000);
const BACKEND = new URL(process.env.BACKEND_URL ?? "http://localhost:4000");

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".png": "image/png",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
};

function isFile(path) {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

/** Same lookup order as nginx `try_files $uri $uri/ $uri.html`. */
function resolveFile(urlPath) {
  let decoded;
  try {
    decoded = decodeURIComponent(urlPath);
  } catch {
    return null;
  }
  const base = normalize(join(ROOT, decoded));
  if (base !== ROOT && !base.startsWith(ROOT + sep)) return null; // path traversal
  for (const candidate of [base, join(base, "index.html"), `${base}.html`]) {
    if (isFile(candidate)) return candidate;
  }
  return null;
}

function proxy(req, res) {
  const upstream = http.request(
    {
      hostname: BACKEND.hostname,
      port: BACKEND.port || 80,
      path: req.url,
      method: req.method,
      headers: { ...req.headers, host: BACKEND.host },
    },
    (up) => {
      res.writeHead(up.statusCode ?? 502, up.headers);
      up.pipe(res);
    },
  );
  upstream.on("error", () => {
    res.writeHead(502, { "content-type": "application/json" });
    res.end(
      JSON.stringify({
        success: false,
        error: { code: "BAD_GATEWAY", message: "API unreachable" },
      }),
    );
  });
  req.pipe(upstream);
}

const server = http
  .createServer((req, res) => {
    const { pathname } = new URL(req.url ?? "/", "http://localhost");
    if (pathname.startsWith("/api/")) return proxy(req, res);

    // Match `trailingSlash: true`: /login → /login/
    if (!pathname.endsWith("/") && !extname(pathname) && resolveFile(pathname + "/")) {
      res.writeHead(308, { location: pathname + "/" + (req.url?.slice(pathname.length) ?? "") });
      return res.end();
    }

    const file = resolveFile(pathname);
    const status = file ? 200 : 404;
    const path = file ?? join(ROOT, "404.html");
    const immutable = pathname.startsWith("/_next/static/");
    res.writeHead(status, {
      "content-type": TYPES[extname(path)] ?? "application/octet-stream",
      "cache-control": immutable ? "public, max-age=31536000, immutable" : "no-cache",
      "x-content-type-options": "nosniff",
    });
    createReadStream(path).pipe(res);
  })
  .listen(PORT, () => {
    console.log(`Static preview on http://localhost:${PORT}  (API → ${BACKEND.origin})`);
  });

// WebSocket upgrades (real-time updates at /api/v1/realtime) are piped straight through.
server.on("upgrade", (req, socket, head) => {
  if (!(req.url ?? "").startsWith("/api/")) return socket.destroy();
  const upstream = net.connect(Number(BACKEND.port || 80), BACKEND.hostname, () => {
    const headers = Object.entries({ ...req.headers, host: BACKEND.host })
      .map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(", ") : v}`)
      .join("\r\n");
    upstream.write(`${req.method} ${req.url} HTTP/1.1\r\n${headers}\r\n\r\n`);
    if (head?.length) upstream.write(head);
    socket.pipe(upstream).pipe(socket);
  });
  upstream.on("error", () => socket.destroy());
  socket.on("error", () => upstream.destroy());
});
