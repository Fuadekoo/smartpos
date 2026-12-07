import { describe, expect, it } from 'vitest';
import { resolveUnitPrice, type PriceRule } from '../../src/services/pricing.service.js';
import { slugify } from '../../src/utils/slug.js';

const product = {
  id: 'p1',
  sellingPrice: '100.00',
  wholesalePrice: '90.00',
  wholesaleMinQty: '10',
};
let n = 0;
const rule = (overrides: Partial<PriceRule>): PriceRule => ({
  id: `r${(n += 1)}`,
  priceType: 'RETAIL',
  price: '100.00',
  minQuantity: '1',
  branchId: null,
  startsAt: null,
  endsAt: null,
  isActive: true,
  ...overrides,
});
const price = (rules: PriceRule[], ctx: Parameters<typeof resolveUnitPrice>[2]) =>
  resolveUnitPrice(product, rules, ctx);

describe('resolveUnitPrice', () => {
  it('falls back to the product selling price', () => {
    expect(price([], { quantity: '1' })).toMatchObject({ source: 'BASE', priceType: 'RETAIL' });
    expect(price([], { quantity: '1' }).unitPrice.toFixed(2)).toBe('100.00');
  });

  it('applies the product wholesale price from its minimum quantity', () => {
    expect(price([], { quantity: '9.999' }).source).toBe('BASE');
    const wholesale = price([], { quantity: '10' });
    expect(wholesale).toMatchObject({ source: 'WHOLESALE', priceType: 'WHOLESALE' });
    expect(wholesale.unitPrice.toFixed(2)).toBe('90.00');
  });

  it('lets a branch RETAIL price override the base, even when higher', () => {
    const rules = [rule({ price: '110.00', branchId: 'remote' })];
    expect(price(rules, { quantity: '1', branchId: 'remote' }).unitPrice.toFixed(2)).toBe('110.00');
    expect(price(rules, { quantity: '1', branchId: 'hq' }).unitPrice.toFixed(2)).toBe('100.00');
  });

  it('branch-specific rules shadow all-branch rules of the same type', () => {
    const rules = [
      rule({ priceType: 'SPECIAL', price: '80.00' }),
      rule({ priceType: 'SPECIAL', price: '95.00', branchId: 'b1' }),
    ];
    expect(price(rules, { quantity: '1', branchId: 'b1' }).unitPrice.toFixed(2)).toBe('95.00');
    expect(price(rules, { quantity: '1', branchId: 'b2' }).unitPrice.toFixed(2)).toBe('80.00');
  });

  it('respects promotion date windows', () => {
    const at = new Date('2026-06-15T12:00:00Z');
    const promo = rule({
      priceType: 'SPECIAL',
      price: '75.00',
      startsAt: new Date('2026-06-01T00:00:00Z'),
      endsAt: new Date('2026-06-30T00:00:00Z'),
    });
    expect(price([promo], { quantity: '1', at }).unitPrice.toFixed(2)).toBe('75.00');
    expect(price([promo], { quantity: '1', at: new Date('2026-07-01T00:00:00Z') }).source).toBe(
      'BASE',
    );
    expect(price([{ ...promo, isActive: false }], { quantity: '1', at }).source).toBe('BASE');
  });

  it('only gives member prices to members', () => {
    const rules = [rule({ priceType: 'MEMBER', price: '92.00' })];
    expect(price(rules, { quantity: '1' }).source).toBe('BASE');
    expect(price(rules, { quantity: '1', isMember: true })).toMatchObject({ priceType: 'MEMBER' });
  });

  it('picks the lowest applicable offer (tiers vs wholesale)', () => {
    const rules = [rule({ price: '85.00', minQuantity: '20' })];
    expect(price(rules, { quantity: '12' }).unitPrice.toFixed(2)).toBe('90.00'); // wholesale
    const tier = price(rules, { quantity: '20' });
    expect(tier.unitPrice.toFixed(2)).toBe('85.00');
    expect(tier.priceListId).toBe(rules[0]!.id);
  });
});

describe('slugify', () => {
  it('creates URL-friendly slugs and keeps non-Latin letters', () => {
    expect(slugify('Soft Drinks & Juice')).toBe('soft-drinks-juice');
    expect(slugify('  Café Crème ')).toBe('cafe-creme');
    expect(slugify('ቡና Coffee')).toBe('ቡና-coffee');
  });
});
