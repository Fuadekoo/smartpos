/** URL-friendly slug: "Soft Drinks & Juice" -> "soft-drinks-juice". Keeps non-Latin letters (e.g. Amharic). */
export function slugify(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 140);
}
