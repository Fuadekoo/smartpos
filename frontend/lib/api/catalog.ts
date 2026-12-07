/** Products and catalog setup (categories, brands, units, tax categories). */
import { api, type QueryParams } from "@/lib/api/client";

type Money = string;

export const PRICE_TYPES = ["RETAIL", "WHOLESALE", "SPECIAL", "MEMBER"] as const;
export type PriceType = (typeof PRICE_TYPES)[number];

export interface ProductPrice {
  id: string;
  priceType: PriceType;
  price: Money;
  minQuantity: string;
  branchId: string | null;
  startsAt: string | null;
  endsAt: string | null;
  isActive: boolean;
}

export interface Product {
  id: string;
  name: string;
  sku: string;
  barcode: string | null;
  description: string | null;
  category: { id: string; name: string };
  brand: { id: string; name: string } | null;
  unit: { id: string; name: string; abbreviation: string; allowDecimal: boolean };
  taxCategory: { id: string; name: string; code: string; rate: string } | null;
  /** null when the user can't see cost data. */
  purchasePrice: string | null;
  sellingPrice: Money;
  wholesalePrice: Money | null;
  wholesaleMinQty: string | null;
  minStockLevel: string;
  reorderQuantity: string | null;
  imageUrl: string | null;
  trackExpiry: boolean;
  trackBatches: boolean;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
  prices?: ProductPrice[];
  /** Bulk packagings, e.g. Crate = 24 bottles (stock stays in the base unit). */
  packagings: ProductPackaging[];
}

/** A way the product is bought or sold in bulk. `factor` = base units per package. */
export interface ProductPackaging {
  id: string;
  name: string;
  factor: string;
  barcode: string | null;
  /** Package price set by the store; null = base price × factor. */
  sellingPrice: Money | null;
  /** Price of one package at the till. */
  effectiveSellingPrice: Money;
  /** Usual cost of one package (null when the user can't see costs). */
  purchasePrice: string | null;
  canSell: boolean;
  canPurchase: boolean;
  isDefaultPurchase: boolean;
}

export interface ProductPackagingInput {
  id?: string;
  name: string;
  factor: string;
  barcode?: string | null;
  sellingPrice?: Money | null;
  purchasePrice?: string | null;
  canSell?: boolean;
  canPurchase?: boolean;
  isDefaultPurchase?: boolean;
}

/** Body for create/update. Omitted fields are left unchanged on update. */
export interface ProductInput {
  name: string;
  sku?: string;
  barcode?: string | null;
  generateBarcode?: boolean;
  description?: string | null;
  categoryId: string;
  brandId?: string | null;
  unitId: string;
  taxCategoryId?: string | null;
  purchasePrice?: string;
  sellingPrice: Money;
  wholesalePrice?: Money | null;
  wholesaleMinQty?: string | null;
  minStockLevel?: string;
  reorderQuantity?: string | null;
  imageUrl?: string | null;
  trackExpiry?: boolean;
  trackBatches?: boolean;
  isActive?: boolean;
  /** Replaces the whole list when sent. */
  packagings?: ProductPackagingInput[];
}

export interface PriceInput {
  priceType: PriceType;
  price: Money;
  minQuantity?: string;
  branchId?: string | null;
  startsAt?: string | null;
  endsAt?: string | null;
  isActive?: boolean;
}

export interface ProductsQuery {
  page?: number;
  limit?: number;
  search?: string;
  categoryId?: string;
  brandId?: string;
  isActive?: boolean;
  sortBy?: "name" | "sku" | "sellingPrice" | "createdAt" | "updatedAt";
  sortOrder?: "asc" | "desc";
}

export interface ImportOptions {
  mode: "create" | "upsert";
  dryRun: boolean;
  createMissing: boolean;
}

export interface ImportResult {
  dryRun: boolean;
  totalRows: number;
  created: number;
  updated: number;
  categoriesCreated: string[];
  brandsCreated: string[];
}

export interface ImportRowError {
  row: number;
  field?: string;
  message: string;
}

// ---------------------------------------------------------------------------
// Catalog setup
// ---------------------------------------------------------------------------
export interface Category {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  parentId: string | null;
  parent: { id: string; name: string } | null;
  sortOrder: number;
  isActive: boolean;
  productCount: number;
  childCount: number;
}

export interface CategoryNode {
  id: string;
  name: string;
  slug: string;
  isActive: boolean;
  sortOrder: number;
  children: CategoryNode[];
}

export interface Brand {
  id: string;
  name: string;
  description: string | null;
  isActive: boolean;
  productCount: number;
}

export interface Unit {
  id: string;
  name: string;
  abbreviation: string;
  allowDecimal: boolean;
  isActive: boolean;
  productCount: number;
}

export interface TaxCategory {
  id: string;
  name: string;
  code: string;
  rate: string;
  description: string | null;
  isDefault: boolean;
  isActive: boolean;
  productCount: number;
}

/** CRUD for a simple catalog resource ("/brands", "/units", …). */
function resource<T, Input>(path: string) {
  return {
    list: (query: QueryParams = {}) =>
      api.list<T>(path, { limit: 100, sortOrder: "asc", ...query }),
    create: (body: Input) => api.post<T>(path, body),
    update: (id: string, body: Partial<Input> & { isActive?: boolean }) =>
      api.patch<T>(`${path}/${id}`, body),
    remove: (id: string) => api.delete<null>(`${path}/${id}`),
  };
}

export const catalogApi = {
  categories: {
    ...resource<
      Category,
      { name: string; description?: string | null; parentId?: string | null; sortOrder?: number }
    >("/categories"),
    tree: (includeInactive = false) =>
      api.get<CategoryNode[]>("/categories/tree", includeInactive ? {} : { isActive: true }),
  },
  brands: resource<Brand, { name: string; description?: string | null }>("/brands"),
  units: resource<Unit, { name: string; abbreviation: string; allowDecimal?: boolean }>("/units"),
  taxCategories: resource<
    TaxCategory,
    { name: string; code: string; rate: string; description?: string | null; isDefault?: boolean }
  >("/tax-categories"),
};

export const productsApi = {
  list: (q: ProductsQuery) => api.list<Product>("/products", { limit: 20, ...q }),
  get: (id: string) => api.get<Product>(`/products/${id}`),
  create: (body: ProductInput) => api.post<Product>("/products", body),
  update: (id: string, body: Partial<ProductInput>) => api.patch<Product>(`/products/${id}`, body),
  /** Archives products with history, deletes those without. */
  remove: (id: string) => api.delete<{ mode: "soft" | "hard" }>(`/products/${id}`),
  restore: (id: string) => api.post<Product>(`/products/${id}/restore`, {}),

  prices: (id: string) => api.get<ProductPrice[]>(`/products/${id}/prices`),
  addPrice: (id: string, body: PriceInput) =>
    api.post<ProductPrice>(`/products/${id}/prices`, body),
  updatePrice: (id: string, priceId: string, body: Partial<PriceInput>) =>
    api.patch<ProductPrice>(`/products/${id}/prices/${priceId}`, body),
  removePrice: (id: string, priceId: string) =>
    api.delete<null>(`/products/${id}/prices/${priceId}`),

  /** Stores an image on the server; save the returned `url` as the product's imageUrl. */
  uploadImage: (image: Blob) =>
    api.post<{ url: string; size: number }>("/uploads/product-images", image, {
      contentType: image.type,
    }),

  importCsv: (csv: string, options: ImportOptions) =>
    api.post<ImportResult>("/products/import", csv, {
      contentType: "text/csv",
      query: { ...options },
    }),
  downloadTemplate: () =>
    api.download("/products/import/template", undefined, "product-import-template.csv"),
  exportCsv: (q: Omit<ProductsQuery, "page" | "limit">) =>
    api.download("/products/export", { ...q, format: "csv" }, "products.csv"),
};
