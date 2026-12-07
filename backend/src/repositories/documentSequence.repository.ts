import type { Db } from '../config/database.js';

export interface SequenceRequest {
  /** Unique counter key, e.g. "SALE_INVOICE:HQ:2026". */
  scope: string;
  /** Printed prefix, e.g. "INV-HQ-2026-". */
  prefix: string;
  padding?: number;
}

export const documentSequenceRepository = {
  /**
   * Atomically increments and returns the next formatted number.
   * INSERT ... ON CONFLICT DO UPDATE takes a row lock, so concurrent callers
   * never receive the same value. Call it inside the transaction that creates
   * the document: if that transaction rolls back, the number is released too.
   */
  async next(db: Db, { scope, prefix, padding = 6 }: SequenceRequest): Promise<string> {
    const rows = await db.$queryRaw<Array<{ lastValue: number; prefix: string; padding: number }>>`
      INSERT INTO "document_sequences" ("scope", "prefix", "lastValue", "padding", "updatedAt")
      VALUES (${scope}, ${prefix}, 1, ${padding}, NOW())
      ON CONFLICT ("scope") DO UPDATE
        SET "lastValue" = "document_sequences"."lastValue" + 1,
            "updatedAt" = NOW()
      RETURNING "lastValue", "prefix", "padding"
    `;
    const row = rows[0];
    if (!row) throw new Error(`Failed to allocate document number for scope ${scope}`);
    return `${row.prefix}${String(row.lastValue).padStart(row.padding, '0')}`;
  },
};
