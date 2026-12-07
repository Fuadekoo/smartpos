import type { DbClient } from '../../src/config/database.js';

export const MAIN_BRANCH_CODE = 'HQ';

const UNITS = [
  { name: 'Piece', abbreviation: 'pcs', allowDecimal: false },
  { name: 'Kilogram', abbreviation: 'kg', allowDecimal: true },
  { name: 'Gram', abbreviation: 'g', allowDecimal: true },
  { name: 'Litre', abbreviation: 'L', allowDecimal: true },
  { name: 'Millilitre', abbreviation: 'ml', allowDecimal: true },
  { name: 'Metre', abbreviation: 'm', allowDecimal: true },
  { name: 'Pack', abbreviation: 'pk', allowDecimal: false },
  { name: 'Box', abbreviation: 'box', allowDecimal: false },
  { name: 'Carton', abbreviation: 'ctn', allowDecimal: false },
  { name: 'Dozen', abbreviation: 'dz', allowDecimal: false },
  { name: 'Bottle', abbreviation: 'btl', allowDecimal: false },
  { name: 'Bag', abbreviation: 'bag', allowDecimal: false },
];

/**
 * Starting tax categories. Rates are ordinary configurable data, not
 * compliance rules: confirm the applicable rates with your tax advisor or the
 * tax authority and adjust them in Settings → Tax categories.
 */
const TAX_CATEGORIES = [
  {
    code: 'VAT',
    name: 'Standard VAT',
    rate: '15.0000',
    isDefault: true,
    description: 'Standard VAT rate. Verify the current rate before going live.',
  },
  {
    code: 'EXEMPT',
    name: 'Tax exempt',
    rate: '0.0000',
    isDefault: false,
    description: 'Goods exempt from VAT. Confirm which items qualify.',
  },
];

const EXPENSE_CATEGORIES = [
  ['Rent', 'Shop, warehouse and office rent'],
  ['Electricity', 'Electricity bills'],
  ['Water', 'Water bills'],
  ['Salaries', 'Employee salaries and wages'],
  ['Transportation', 'Delivery, fuel and transport'],
  ['Maintenance', 'Repairs and equipment maintenance'],
  ['Telecommunication', 'Internet and phone'],
  ['Supplies', 'Packaging, stationery and cleaning supplies'],
  ['Taxes & Fees', 'Licences, permits and government fees'],
  ['Other', 'Other operational expenses'],
] as const;

const GLOBAL_SETTINGS: Array<{ key: string; value: unknown; description: string }> = [
  {
    key: 'business.profile',
    value: {
      name: 'My Supermarket',
      legalName: null,
      tinNumber: null,
      address: null,
      phone: null,
      email: null,
    },
    description: 'Business details printed on receipts and invoices',
  },
  {
    key: 'currency',
    value: { code: 'ETB', symbol: 'Br', decimals: 2 },
    description: 'Operating currency',
  },
  {
    key: 'tax.pricesIncludeTax',
    value: false,
    description: 'Whether product selling prices already include tax',
  },
  { key: 'sales.allowCreditSales', value: true, description: 'Allow selling on customer credit' },
  {
    key: 'pos.requireOpenShift',
    value: true,
    description: 'Cashiers must open a cash shift before selling',
  },
  {
    key: 'sales.cancellationRequiresAuthorization',
    value: true,
    description: 'Completed sales can only be cancelled with a manager authorization',
  },
  {
    key: 'sales.returnWindowDays',
    value: 7,
    description: 'Days after purchase that returns are accepted',
  },
  {
    key: 'loyalty',
    value: { enabled: false, pointsPerCurrencyUnit: '0.01', redeemValuePerPoint: '1.00' },
    description: 'Customer loyalty programme',
  },
  {
    key: 'receipt',
    value: { header: null, footer: 'Thank you for shopping with us!', showTaxBreakdown: true },
    description: 'Receipt layout options',
  },
  {
    key: 'einvoice',
    value: { enabled: false, provider: null },
    description: 'Electronic invoicing integration (configured in Phase 10)',
  },
];

export async function seedReferenceData(db: DbClient): Promise<{ mainBranchId: string }> {
  const branch = await db.branch.upsert({
    where: { code: MAIN_BRANCH_CODE },
    update: {},
    create: { code: MAIN_BRANCH_CODE, name: 'Main Branch', city: 'Addis Ababa' },
    select: { id: true },
  });

  for (const unit of UNITS) {
    await db.unit.upsert({ where: { abbreviation: unit.abbreviation }, update: {}, create: unit });
  }
  for (const tax of TAX_CATEGORIES) {
    await db.taxCategory.upsert({ where: { code: tax.code }, update: {}, create: tax });
  }
  for (const [name, description] of EXPENSE_CATEGORIES) {
    await db.expenseCategory.upsert({ where: { name }, update: {}, create: { name, description } });
  }
  for (const setting of GLOBAL_SETTINGS) {
    const existing = await db.businessSetting.findFirst({
      where: { key: setting.key, branchId: null },
      select: { id: true },
    });
    if (!existing) {
      await db.businessSetting.create({
        data: { key: setting.key, value: setting.value as never, description: setting.description },
      });
    }
  }
  return { mainBranchId: branch.id };
}
