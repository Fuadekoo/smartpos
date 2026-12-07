/**
 * Post-build step for the static export (`npm run build` runs it).
 *
 * Next.js writes per-segment prefetch data into nested folders, e.g.
 *   out/dashboard/__next.!KGFwcCk/dashboard/__PAGE__.txt
 * but the client router requests one dotted file name:
 *   /dashboard/__next.!KGFwcCk.dashboard.__PAGE__.txt
 * A plain static server (nginx, scripts/preview.mjs) answers 404, so links are
 * never prefetched and every click waits for the network. This copies each
 * nested file to the dotted name the router asks for, so prefetching works and
 * page changes are instant.
 */
import { copyFile, readdir, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "out");

async function walk(dir, visit) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) await visit(full, entry.name, walk);
  }
}

async function filesUnder(dir) {
  const files = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...(await filesUnder(full)));
    else files.push(full);
  }
  return files;
}

let copied = 0;

async function visit(full, name) {
  if (name.startsWith("__next.")) {
    // out/<route>/__next.<segment>/<a>/<b>.txt → out/<route>/__next.<segment>.<a>.<b>.txt
    for (const file of await filesUnder(full)) {
      const rel = path.relative(full, file).split(path.sep).join(".");
      await copyFile(file, path.join(path.dirname(full), `${name}.${rel}`));
      copied += 1;
    }
    return;
  }
  await walk(full, visit);
}

try {
  await stat(OUT);
} catch {
  console.error("flatten-prefetch: out/ not found (run next build first)");
  process.exit(1);
}
await walk(OUT, visit);
console.log(`flatten-prefetch: ${copied} prefetch file(s) made reachable`);
