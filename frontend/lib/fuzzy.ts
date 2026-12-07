/**
 * Typo-tolerant text matching for lists filtered in the browser. Lists the API
 * searches (products, customers, …) are matched by the server with PostgreSQL
 * trigrams instead.
 *
 * Every word of the query must match a word of the text: as a substring, or as
 * a prefix with a small typo ("suger" → "sugar", "invntory" → "inventory").
 */

function normalize(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[_\-./]+/g, " ")
    .trim();
}

/** Optimal string alignment distance (Levenshtein plus swapped letters), stopping early above `max`. */
function distance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev2: number[] = [];
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
        v = Math.min(v, prev2[j - 2]! + 1);
      cur.push(v);
      rowMin = Math.min(rowMin, v);
    }
    if (rowMin > max) return max + 1;
    prev2 = prev;
    prev = cur;
  }
  return prev[b.length]!;
}

function wordMatches(q: string, word: string): boolean {
  if (word.includes(q)) return true;
  if (q.length < 3) return false;
  const max = q.length >= 7 ? 2 : 1;
  // Compare with the start of the word, so a partly typed word also matches.
  for (let len = q.length - max; len <= q.length + max; len++) {
    if (len < 1 || len > word.length) continue;
    if (distance(q, word.slice(0, len), max) <= max) return true;
  }
  return false;
}

/** True when `query` matches any of the texts. An empty query matches everything. */
export function fuzzyMatch(query: string, ...texts: Array<string | null | undefined>): boolean {
  const q = normalize(query);
  if (!q) return true;
  const haystack = normalize(texts.filter(Boolean).join(" "));
  if (haystack.includes(q)) return true;
  const words = haystack.split(/\s+/);
  return q.split(/\s+/).every((part) => words.some((w) => wordMatches(part, w)));
}

/**
 * Filters a list like the server does: rows containing the query exactly; only
 * when there are none, rows that match despite typos.
 */
export function fuzzyFilter<T>(
  items: readonly T[],
  query: string,
  textOf: (item: T) => Array<string | null | undefined>,
): T[] {
  const q = normalize(query);
  if (!q) return [...items];
  const exact = items.filter((item) =>
    normalize(textOf(item).filter(Boolean).join(" ")).includes(q),
  );
  return exact.length ? exact : items.filter((item) => fuzzyMatch(query, ...textOf(item)));
}
