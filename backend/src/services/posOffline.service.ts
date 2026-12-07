/**
 * Offline pack: everything a till needs to keep selling while the server is
 * unreachable, downloaded while online and kept on the device.
 *
 * The till prices offline sales with the same rules as pricing.service and
 * saleCalculator.service (ported to the web app). Offline sales are later sent
 * to POST /pos/checkout with an Idempotency-Key, where the server prices them
 * again, deducts stock and assigns the real receipt number: nothing is trusted
 * from the device.
 */
import { prisma } from '../config/database.js';
import { branchRepository } from '../repositories/branch.repository.js';
import { customerRepository } from '../repositories/customer.repository.js';
import { inventoryRepository } from '../repositories/inventory.repository.js';
import { productRepository } from '../repositories/product.repository.js';
import type { AuthUser } from '../types/auth.js';
import { AppError } from '../utils/AppError.js';
import { resolveBranchId } from '../utils/branchAccess.js';
import { formatMoney, formatQuantity, ZERO } from '../utils/decimal.js';
import { toCustomerDto } from './customer.service.js';
import { canSeeCost, toProductDto } from './product.service.js';
import { settingsService } from './settings.service.js';

/** More than any single store needs; keeps the pack bounded. */
const MAX_PRODUCTS = 20_000;
const MAX_CUSTOMERS = 5_000;

export const posOfflineService = {
  async pack(query: { branchId?: string | undefined }, actor: AuthUser) {
    const branchId = resolveBranchId(actor, query.branchId);
    const branch = await branchRepository.findReceiptInfo(branchId);
    if (!branch) throw AppError.notFound('Branch');
    const now = new Date();

    const [products, rules, customers, pricesIncludeTax, currency, business, receipt, shift] =
      await Promise.all([
        productRepository.list({
          where: { isActive: true },
          orderBy: [{ name: 'asc' }],
          take: MAX_PRODUCTS,
        }),
        productRepository.findPriceRulesForBranch(branchId, now),
        customerRepository.list({
          where: { isActive: true },
          orderBy: [{ name: 'asc' }],
          skip: 0,
          take: MAX_CUSTOMERS,
        }),
        settingsService.get('tax.pricesIncludeTax', branchId),
        settingsService.get('currency', branchId),
        settingsService.get('business.profile', branchId),
        settingsService.get('receipt', branchId),
        settingsService.get('pos.requireOpenShift', branchId),
      ]);
    const stock = await inventoryRepository.availableQuantities(
      branchId,
      products.items.map((p) => p.id),
      prisma,
    );
    const showCost = canSeeCost(actor);

    return {
      generatedAt: now.toISOString(),
      branch: { id: branch.id, code: branch.code, name: branch.name },
      settings: {
        pricesIncludeTax,
        requireOpenShift: shift,
        currency,
      },
      receipt: {
        business: {
          name: business.name,
          legalName: business.legalName,
          tinNumber: business.tinNumber ?? branch.tinNumber,
          address: branch.address ?? business.address,
          phone: branch.phone ?? business.phone,
        },
        header: receipt.header,
        footer: receipt.footer,
      },
      products: products.items.map((p) => {
        const dto = toProductDto(p, { showCost });
        return {
          id: dto.id,
          name: dto.name,
          sku: dto.sku,
          barcode: dto.barcode,
          sellingPrice: dto.sellingPrice,
          wholesalePrice: dto.wholesalePrice,
          wholesaleMinQty: dto.wholesaleMinQty,
          imageUrl: dto.imageUrl,
          isActive: dto.isActive,
          unit: dto.unit,
          category: dto.category,
          taxCategory: dto.taxCategory,
          packagings: dto.packagings,
          stock: formatQuantity(stock.get(p.id) ?? ZERO),
        };
      }),
      priceRules: rules.map((r) => ({
        id: r.id,
        productId: r.productId,
        priceType: r.priceType,
        price: formatMoney(r.price),
        minQuantity: formatQuantity(r.minQuantity),
        branchId: r.branchId,
        startsAt: r.startsAt?.toISOString() ?? null,
        endsAt: r.endsAt?.toISOString() ?? null,
      })),
      customers: customers.items.map((c) => {
        const dto = toCustomerDto(c);
        return {
          id: dto.id,
          code: dto.code,
          type: dto.type,
          name: dto.name,
          phone: dto.phone,
          tinNumber: dto.tinNumber,
          isMember: Boolean(dto.loyaltyCardNo),
          creditLimit: dto.creditLimit,
          currentBalance: dto.currentBalance,
          availableCredit: dto.availableCredit,
          loyaltyPoints: dto.loyaltyPoints,
          isActive: dto.isActive,
        };
      }),
    };
  },
};
