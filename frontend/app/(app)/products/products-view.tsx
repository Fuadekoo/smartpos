"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Download, Plus, Upload } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { DataPagination } from "@/components/data/data-pagination";
import { DataTable } from "@/components/data/data-table";
import { EmptyState, QueryError } from "@/components/data/query-state";
import { SearchInput } from "@/components/data/search-input";
import { ProductThumb } from "@/components/products/product-thumb";
import { StatusBadge } from "@/components/data/status-badge";
import { PageHeader } from "@/components/layout/page-header";
import { ImportProductsDialog } from "@/components/products/import-products-dialog";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useCatalogOptions } from "@/hooks/use-catalog-options";
import { useUrlState } from "@/hooks/use-url-state";
import { errorMessage } from "@/lib/api/client";
import { type Product, productsApi, type ProductsQuery } from "@/lib/api/catalog";
import { formatMoney, formatPercent } from "@/lib/format";

import { useAuthStore } from "@/stores/auth-store";

const SORTS = [
  { value: "name", label: "Name A–Z" },
  { value: "-createdAt", label: "Newest first" },
  { value: "-updatedAt", label: "Recently changed" },
  { value: "sellingPrice", label: "Price: low to high" },
  { value: "-sellingPrice", label: "Price: high to low" },
] as const;

export function ProductsView() {
  const router = useRouter();
  const url = useUrlState();
  const permissions = useAuthStore((s) => s.permissions);
  const { categories } = useCatalogOptions();
  const [importOpen, setImportOpen] = useState(false);
  const [exporting, setExporting] = useState(false);

  const search = url.get("q") ?? "";
  const categoryId = url.get("category") ?? "all";
  const status = url.get("status") ?? "active";
  const sort = url.get("sort") ?? "name";

  const filters: Omit<ProductsQuery, "page"> = {
    search: search || undefined,
    categoryId: categoryId === "all" ? undefined : categoryId,
    isActive: status === "all" ? undefined : status === "active",
    sortBy: sort.replace("-", "") as ProductsQuery["sortBy"],
    sortOrder: sort.startsWith("-") ? "desc" : "asc",
  };
  const products = useQuery({
    queryKey: ["products", "list", url.page, filters],
    queryFn: () => productsApi.list({ ...filters, page: url.page }),
    placeholderData: keepPreviousData,
  });

  async function exportCsv() {
    setExporting(true);
    try {
      await productsApi.exportCsv(filters);
    } catch (error) {
      toast.error(errorMessage(error, "Export failed"));
    } finally {
      setExporting(false);
    }
  }

  return (
    <>
      <PageHeader
        title="Products"
        description="Everything you sell: prices, barcodes, tax and stock settings."
        actions={
          <>
            {permissions.has("products:export") && (
              <Button variant="outline" onClick={() => void exportCsv()} disabled={exporting}>
                <Download /> Export
              </Button>
            )}
            {permissions.has("products:import") && (
              <Button variant="outline" onClick={() => setImportOpen(true)}>
                <Upload /> Import
              </Button>
            )}
            {permissions.has("products:create") && (
              <Button asChild>
                <Link href="/products/edit/">
                  <Plus /> New product
                </Link>
              </Button>
            )}
          </>
        }
      />

      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        <SearchInput
          value={search}
          onChange={(q) => url.set({ q })}
          placeholder="Name, SKU or barcode"
          label="Search products"
        />
        <Select
          value={categoryId}
          onValueChange={(v) => url.set({ category: v === "all" ? null : v })}
        >
          <SelectTrigger className="sm:w-56" aria-label="Category">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All categories</SelectItem>
            {categories.map((c) => (
              <SelectItem key={c.id} value={c.id}>
                <span style={{ paddingLeft: c.depth * 12 }}>{c.name}</span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select
          value={status}
          onValueChange={(v) => url.set({ status: v === "active" ? null : v })}
        >
          <SelectTrigger className="sm:w-36" aria-label="Status">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="active">Active</SelectItem>
            <SelectItem value="archived">Archived</SelectItem>
            <SelectItem value="all">All</SelectItem>
          </SelectContent>
        </Select>
        <Select value={sort} onValueChange={(v) => url.set({ sort: v === "name" ? null : v })}>
          <SelectTrigger className="sm:w-48" aria-label="Sort">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {SORTS.map((s) => (
              <SelectItem key={s.value} value={s.value}>
                {s.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <Card className="gap-0 py-0">
        {products.isError ? (
          <QueryError error={products.error} onRetry={() => void products.refetch()} />
        ) : (
          <>
            <DataTable<Product>
              inset
              caption="Products"
              loading={products.isPending}
              rows={products.data?.items}
              rowKey={(p) => p.id}
              onRowClick={(p) => router.push(`/products/edit/?id=${p.id}`)}
              empty={
                <EmptyState
                  title={search ? "No products match your search" : "No products yet"}
                  description={
                    search
                      ? "Try a different name, SKU or barcode."
                      : "Add products one by one or import a CSV file."
                  }
                />
              }
              columns={[
                {
                  key: "product",
                  header: "Product",
                  cell: (p) => (
                    <div className="flex items-center gap-3">
                      <ProductThumb imageUrl={p.imageUrl} />
                      <div className="min-w-0">
                        <p className="truncate font-medium">{p.name}</p>
                        <p className="truncate font-mono text-xs text-muted-foreground">
                          {p.sku}
                          {p.barcode && ` · ${p.barcode}`}
                        </p>
                      </div>
                    </div>
                  ),
                },
                {
                  key: "category",
                  header: "Category",
                  cell: (p) => p.category.name,
                  hideBelow: "md",
                },
                {
                  key: "brand",
                  header: "Brand",
                  cell: (p) => p.brand?.name ?? "—",
                  hideBelow: "lg",
                },
                {
                  key: "tax",
                  header: "Tax",
                  cell: (p) =>
                    p.taxCategory
                      ? `${p.taxCategory.code} ${formatPercent(p.taxCategory.rate, 0)}`
                      : "None",
                  hideBelow: "lg",
                },
                {
                  key: "price",
                  header: "Price",
                  align: "right",
                  cell: (p) => (
                    <span>
                      <span className="font-medium">{formatMoney(p.sellingPrice)}</span>
                      <span className="text-xs text-muted-foreground">
                        {" "}
                        / {p.unit.abbreviation}
                      </span>
                    </span>
                  ),
                },
                {
                  key: "status",
                  header: "Status",
                  cell: (p) => (
                    <StatusBadge
                      status={p.isActive ? "ACTIVE" : "INACTIVE"}
                      label={p.isActive ? "Active" : "Archived"}
                    />
                  ),
                  hideBelow: "sm",
                },
              ]}
            />
            <DataPagination pagination={products.data?.pagination} onPageChange={url.setPage} />
          </>
        )}
      </Card>

      <ImportProductsDialog open={importOpen} onOpenChange={setImportOpen} />
    </>
  );
}
