-- Typo-tolerant ("fuzzy") search, see src/utils/fuzzySearch.ts:
--   pg_trgm         word_similarity(): how much of the search term appears in the text
--   fuzzystrmatch   levenshtein_less_equal(): single-word typos ("awsh" -> "awash")
-- Both ship with PostgreSQL and are trusted extensions, so the database owner can enable them.
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS fuzzystrmatch;
