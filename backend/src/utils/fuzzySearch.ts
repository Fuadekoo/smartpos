/**
 * Typo-tolerant ("fuzzy") search in PostgreSQL.
 *
 * List searches keep their exact `contains` filters and add the rows whose text
 * is *similar* to the search term:
 *
 *   OR: [{ name: { contains: term } }, ...await fuzzyWhere('products', term)]
 *
 * A row is similar when either
 *   - trigram similarity (pg_trgm word_similarity) of the term with the closest
 *     part of the text is high: "suger" → "Sugar", "whte tef" → "White Teff"; or
 *   - every word of the term is within a typo of a word in the text
 *     (fuzzystrmatch levenshtein, also against the word's start so a partly
 *     typed word counts): "awsh" → "Awash", "coka" → "Coca-Cola".
 * Matching ignores case. The same rule runs in the browser (frontend lib/fuzzy.ts).
 */
import type { Db } from '../config/database.js';
import { prisma } from '../config/database.js';
import { Prisma } from '../generated/prisma/client.js';

/** Minimum trigram similarity (0–1). Lower finds more typos but also more unrelated rows. */
const THRESHOLD = 0.45;
/** Terms shorter than this are too short to compare. */
const MIN_LENGTH = 3;
/** Words shorter than this must appear exactly; longer ones may contain a typo. */
const TYPO_MIN_WORD = 4;
/** Most similar rows considered; enough for any list page. */
const MAX_MATCHES = 200;

/** Searchable text of each table (trusted SQL fragments, never user input). */
const TARGETS = {
  products: ['"name"'],
  categories: ['"name"'],
  brands: ['"name"'],
  units: ['"name"'],
  tax_categories: ['"name"'],
  branches: ['"name"', `coalesce("city", '')`],
  customers: ['"name"'],
  suppliers: ['"name"', `coalesce("contactPerson", '')`],
  users: [`"firstName" || ' ' || "lastName"`, '"username"'],
  roles: ['"displayName"'],
  expenses: [`coalesce("description", '')`, `coalesce("payee", '')`],
} as const satisfies Record<string, readonly string[]>;

export type FuzzyTarget = keyof typeof TARGETS;

function normalize(term: string): string {
  return term.trim().toLowerCase().replace(/\s+/g, ' ');
}

/** Every word of the term is in the text, allowing a typo in words of 4+ letters. */
function wordTypos(text: Prisma.Sql, needle: string): Prisma.Sql | null {
  const words = needle.split(' ').filter(Boolean);
  if (!words.some((w) => w.length >= TYPO_MIN_WORD)) return null;
  const each = words.map((w) => {
    if (w.length < TYPO_MIN_WORD) return Prisma.sql`strpos(${text}, ${w}) > 0`;
    const k = w.length >= 7 ? 2 : 1;
    return Prisma.sql`EXISTS (
      SELECT 1 FROM regexp_split_to_table(${text}, '[[:space:][:punct:]]+') AS t(word)
      WHERE levenshtein_less_equal(t.word, ${w}, ${k}) <= ${k}
         OR levenshtein_less_equal(left(t.word, ${w.length}), ${w}, ${k}) <= ${k})`;
  });
  return Prisma.join(each, ' AND ');
}

/** SQL condition: `text` (already lower-cased) is similar to the normalized term. */
function similar(text: Prisma.Sql, needle: string): Prisma.Sql {
  const trigram = Prisma.sql`word_similarity(${needle}, ${text}) >= ${THRESHOLD}`;
  const typos = wordTypos(text, needle);
  return typos ? Prisma.sql`(${trigram} OR (${typos}))` : trigram;
}

const textOf = (target: FuzzyTarget, alias = '') =>
  Prisma.sql`lower(${Prisma.raw(
    TARGETS[target].map((expr) => expr.replace(/"([^"]+)"/g, `${alias}"$1"`)).join(` || ' ' || `),
  )})`;

/**
 * Ids of the rows similar to `term`, most similar first. Empty when some row
 * contains the term exactly: then the exact matches are the answer, and typo
 * matches would only push them down the list.
 */
export async function fuzzyIds(
  target: FuzzyTarget,
  term: string,
  db: Db = prisma,
): Promise<string[]> {
  const needle = normalize(term);
  if (needle.length < MIN_LENGTH) return [];
  const table = Prisma.raw(`"${target}"`);
  const text = textOf(target);
  const rows = await db.$queryRaw<{ id: string }[]>`
    SELECT "id"::text AS id
    FROM ${table}
    WHERE NOT EXISTS (SELECT 1 FROM ${table} WHERE strpos(${text}, ${needle}) > 0)
      AND ${similar(text, needle)}
    ORDER BY word_similarity(${needle}, ${text}) DESC
    LIMIT ${MAX_MATCHES}`;
  return rows.map((r) => r.id);
}

/** Extra OR branch for a Prisma `where`: rows similar to the term (empty when none). */
export async function fuzzyWhere(
  target: FuzzyTarget,
  term: string,
  db: Db = prisma,
): Promise<Array<{ id: { in: string[] } }>> {
  const ids = await fuzzyIds(target, term, db);
  return ids.length ? [{ id: { in: ids } }] : [];
}

/**
 * SQL condition for raw queries over `target` (aliased `alias`): the row is
 * similar to the term, and no row of the table contains it exactly.
 */
export function fuzzySql(target: FuzzyTarget, alias: string, term: string): Prisma.Sql {
  const needle = normalize(term);
  if (needle.length < MIN_LENGTH) return Prisma.sql`false`;
  return Prisma.sql`(NOT EXISTS (SELECT 1 FROM ${Prisma.raw(`"${target}"`)} WHERE strpos(${textOf(target)}, ${needle}) > 0)
    AND ${similar(textOf(target, `${alias}.`), needle)})`;
}
