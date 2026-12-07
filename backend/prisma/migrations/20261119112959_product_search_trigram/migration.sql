-- Fast "contains" search on product, customer and supplier names (ILIKE '%term%').
-- pg_trgm ships with PostgreSQL and is available on all major managed providers.
CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE INDEX IF NOT EXISTS "products_name_trgm_idx"  ON "products"  USING GIN ("name" gin_trgm_ops);
CREATE INDEX IF NOT EXISTS "customers_name_trgm_idx" ON "customers" USING GIN ("name" gin_trgm_ops);
CREATE INDEX IF NOT EXISTS "suppliers_name_trgm_idx" ON "suppliers" USING GIN ("name" gin_trgm_ops);
