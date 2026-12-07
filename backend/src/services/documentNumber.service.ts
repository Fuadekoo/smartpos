import type { Db } from '../config/database.js';
import { documentSequenceRepository } from '../repositories/documentSequence.repository.js';
import { businessYear } from '../utils/time.js';

/**
 * Human-readable, gap-resistant document numbers: PREFIX-BRANCH-YEAR-000123.
 * Numbers are allocated inside the caller's transaction, so a rolled-back
 * operation releases its number and two concurrent requests never share one.
 */
export const DOCUMENT_PREFIXES = {
  STOCK_ADJUSTMENT: 'ADJ',
  STOCK_TRANSFER: 'TRF',
  SALE_INVOICE: 'INV',
  RECEIPT: 'RCP',
  SALE_RETURN: 'RET',
  PURCHASE_ORDER: 'PO',
  GOODS_RECEIPT: 'GRN',
  PURCHASE_RETURN: 'PRT',
  SUPPLIER_PAYMENT: 'SPY',
  CUSTOMER_PAYMENT: 'CPY',
  EXPENSE: 'EXP',
  CASH_SHIFT: 'SHF',
  CREDIT_NOTE: 'CRN',
} as const;

export type DocumentType = keyof typeof DOCUMENT_PREFIXES;

export async function nextDocumentNumber(
  db: Db,
  type: DocumentType,
  branchCode: string,
  date: Date = new Date(),
): Promise<string> {
  const year = businessYear(date);
  const prefix = `${DOCUMENT_PREFIXES[type]}-${branchCode}-${year}-`;
  return documentSequenceRepository.next(db, {
    scope: `${type}:${branchCode}:${year}`,
    prefix,
    padding: 6,
  });
}
