"use client";

import { useQuery } from "@tanstack/react-query";
import { z } from "zod";
import { ResourceManager } from "@/components/catalog/resource-manager";
import { PageHeader } from "@/components/layout/page-header";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { flattenCategories } from "@/hooks/use-catalog-options";
import { useUrlState } from "@/hooks/use-url-state";
import {
  type Brand,
  catalogApi,
  type Category,
  type TaxCategory,
  type Unit,
} from "@/lib/api/catalog";
import { formatPercent } from "@/lib/format";
import { usePermission } from "@/stores/auth-store";

const optionalText = (max: number) => z.string().trim().max(max);
const name = (max: number) => z.string().trim().min(1, "Enter a name").max(max);

// Shared refresh targets: product forms read the "catalog" option lists.
const refresh = (resource: string) => [["catalog", resource], ["catalog"]];

export function CatalogView() {
  const url = useUrlState();
  const tab = url.get("tab") ?? "categories";
  return (
    <>
      <PageHeader
        title="Catalog setup"
        description="Categories, brands, units of measure and tax rates used by products."
      />
      <Tabs
        value={tab}
        onValueChange={(v) => url.set({ tab: v === "categories" ? null : v })}
        className="gap-4"
      >
        <TabsList>
          <TabsTrigger value="categories">Categories</TabsTrigger>
          <TabsTrigger value="brands">Brands</TabsTrigger>
          <TabsTrigger value="units">Units</TabsTrigger>
          <TabsTrigger value="tax">Tax rates</TabsTrigger>
        </TabsList>
        <TabsContent value="categories">
          <Categories />
        </TabsContent>
        <TabsContent value="brands">
          <Brands />
        </TabsContent>
        <TabsContent value="units">
          <Units />
        </TabsContent>
        <TabsContent value="tax">
          <TaxRates />
        </TabsContent>
      </Tabs>
    </>
  );
}

// ---------------------------------------------------------------------------
const categorySchema = z.object({
  name: name(120),
  parentId: z.string(),
  description: optionalText(255),
  sortOrder: z.string().regex(/^\d{0,6}$/, "Whole number"),
});
type CategoryValues = z.infer<typeof categorySchema>;

function Categories() {
  const canManage = usePermission("catalog:manage");
  const list = useQuery({
    queryKey: ["catalog", "categories", "list"],
    queryFn: () => catalogApi.categories.list({ limit: 100, sortBy: "sortOrder" }),
  });
  const tree = useQuery({
    queryKey: ["catalog", "categories", "tree"],
    queryFn: () => catalogApi.categories.tree(true),
  });

  // Show categories in tree order, indented under their parent.
  const order = flattenCategories(tree.data ?? []);
  const byId = new Map((list.data?.items ?? []).map((c) => [c.id, c]));
  const rows =
    tree.data && list.data
      ? order.map((o) => ({ ...byId.get(o.id)!, depth: o.depth })).filter((c) => c.id)
      : undefined;

  return (
    <ResourceManager<Category & { depth: number }, CategoryValues>
      title="Categories"
      description="Group products for the shelf, reports and imports. Up to several levels deep."
      noun="category"
      rows={rows}
      loading={list.isPending || tree.isPending}
      error={list.error ?? tree.error}
      onRetry={() => void Promise.all([list.refetch(), tree.refetch()])}
      canManage={canManage}
      invalidate={refresh("categories")}
      schema={categorySchema}
      empty={{ name: "", parentId: "root", description: "", sortOrder: "" }}
      toValues={(c) => ({
        name: c.name,
        parentId: c.parentId ?? "root",
        description: c.description ?? "",
        sortOrder: String(c.sortOrder),
      })}
      toBody={(v) => ({
        name: v.name,
        parentId: v.parentId === "root" ? null : v.parentId,
        description: v.description || null,
        ...(v.sortOrder ? { sortOrder: Number(v.sortOrder) } : {}),
      })}
      create={(b) => catalogApi.categories.create(b as never)}
      update={(id, b) => catalogApi.categories.update(id, b)}
      remove={(id) => catalogApi.categories.remove(id)}
      columns={[
        {
          key: "name",
          header: "Name",
          cell: (c) => (
            <span style={{ paddingLeft: c.depth * 20 }} className="font-medium">
              {c.depth > 0 && <span className="mr-1 text-muted-foreground">└</span>}
              {c.name}
            </span>
          ),
        },
        {
          key: "sub",
          header: "Subcategories",
          align: "right",
          cell: (c) => c.childCount || "—",
          hideBelow: "md",
        },
      ]}
      fields={[
        { kind: "text", name: "name", label: "Name", full: true },
        {
          kind: "select",
          name: "parentId",
          label: "Parent",
          full: true,
          options: [
            { value: "root", label: "None (top level)" },
            ...order.map((o) => ({
              value: o.id,
              label: <span style={{ paddingLeft: o.depth * 12 }}>{o.name}</span>,
            })),
          ],
        },
        { kind: "text", name: "description", label: "Description (optional)", full: true },
        {
          kind: "text",
          name: "sortOrder",
          label: "Display order",
          inputMode: "numeric",
          placeholder: "0",
          description: "Lower numbers come first.",
        },
      ]}
    />
  );
}

// ---------------------------------------------------------------------------
const brandSchema = z.object({ name: name(120), description: optionalText(255) });
type BrandValues = z.infer<typeof brandSchema>;

function Brands() {
  const canManage = usePermission("catalog:manage");
  const list = useQuery({
    queryKey: ["catalog", "brands", "list"],
    queryFn: () => catalogApi.brands.list(),
  });
  return (
    <ResourceManager<Brand, BrandValues>
      title="Brands"
      description="Manufacturers and labels, for filtering and reports."
      noun="brand"
      rows={list.data?.items}
      loading={list.isPending}
      error={list.error}
      onRetry={() => void list.refetch()}
      canManage={canManage}
      invalidate={refresh("brands")}
      schema={brandSchema}
      empty={{ name: "", description: "" }}
      toValues={(b) => ({ name: b.name, description: b.description ?? "" })}
      toBody={(v) => ({ name: v.name, description: v.description || null })}
      create={(b) => catalogApi.brands.create(b as never)}
      update={(id, b) => catalogApi.brands.update(id, b)}
      remove={(id) => catalogApi.brands.remove(id)}
      columns={[
        { key: "name", header: "Name", cell: (b) => <span className="font-medium">{b.name}</span> },
        {
          key: "description",
          header: "Description",
          cell: (b) => b.description ?? "—",
          hideBelow: "md",
        },
      ]}
      fields={[
        { kind: "text", name: "name", label: "Name", full: true },
        { kind: "text", name: "description", label: "Description (optional)", full: true },
      ]}
    />
  );
}

// ---------------------------------------------------------------------------
const unitSchema = z.object({
  name: name(50),
  abbreviation: z.string().trim().min(1, "Enter a short form").max(15),
  allowDecimal: z.boolean(),
});
type UnitValues = z.infer<typeof unitSchema>;

function Units() {
  const canManage = usePermission("catalog:manage");
  const list = useQuery({
    queryKey: ["catalog", "units", "list"],
    queryFn: () => catalogApi.units.list(),
  });
  return (
    <ResourceManager<Unit, UnitValues>
      title="Units of measure"
      description="How products are counted: pieces, kilograms, litres, packs."
      noun="unit"
      rows={list.data?.items}
      loading={list.isPending}
      error={list.error}
      onRetry={() => void list.refetch()}
      canManage={canManage}
      invalidate={refresh("units")}
      schema={unitSchema}
      empty={{ name: "", abbreviation: "", allowDecimal: false }}
      toValues={(u) => ({
        name: u.name,
        abbreviation: u.abbreviation,
        allowDecimal: u.allowDecimal,
      })}
      toBody={(v) => ({ ...v })}
      create={(b) => catalogApi.units.create(b as never)}
      update={(id, b) => catalogApi.units.update(id, b)}
      remove={(id) => catalogApi.units.remove(id)}
      columns={[
        { key: "name", header: "Name", cell: (u) => <span className="font-medium">{u.name}</span> },
        {
          key: "abbr",
          header: "Short",
          cell: (u) => <span className="font-mono">{u.abbreviation}</span>,
        },
        {
          key: "decimal",
          header: "Quantities",
          cell: (u) => (u.allowDecimal ? "Decimals (weighed)" : "Whole numbers"),
          hideBelow: "md",
        },
      ]}
      fields={[
        { kind: "text", name: "name", label: "Name", placeholder: "Kilogram" },
        { kind: "text", name: "abbreviation", label: "Short form", placeholder: "kg" },
        {
          kind: "switch",
          name: "allowDecimal",
          label: "Allow decimal quantities",
          description: "For goods sold by weight or volume (1.25 kg).",
          full: true,
        },
      ]}
    />
  );
}

// ---------------------------------------------------------------------------
const taxSchema = z.object({
  name: name(100),
  code: z
    .string()
    .trim()
    .min(1, "Enter a code")
    .max(30)
    .regex(/^[A-Za-z0-9_-]+$/, "Letters, numbers, dashes or underscores"),
  rate: z
    .string()
    .trim()
    .regex(/^\d{1,3}(\.\d{1,4})?$/, "Enter a percentage like 15")
    .refine((v) => Number(v) <= 100, "Can't exceed 100"),
  description: optionalText(255),
  isDefault: z.boolean(),
});
type TaxValues = z.infer<typeof taxSchema>;

function TaxRates() {
  const canManage = usePermission("catalog:manage");
  const list = useQuery({
    queryKey: ["catalog", "tax-categories", "list"],
    queryFn: () => catalogApi.taxCategories.list(),
  });
  return (
    <ResourceManager<TaxCategory, TaxValues>
      title="Tax rates"
      description="VAT and other rates applied at the till. The default rate is used for new products."
      noun="tax rate"
      rows={list.data?.items}
      loading={list.isPending}
      error={list.error}
      onRetry={() => void list.refetch()}
      canManage={canManage}
      invalidate={refresh("tax-categories")}
      schema={taxSchema}
      empty={{ name: "", code: "", rate: "", description: "", isDefault: false }}
      toValues={(t) => ({
        name: t.name,
        code: t.code,
        rate: String(Number(t.rate)),
        description: t.description ?? "",
        isDefault: t.isDefault,
      })}
      toBody={(v) => ({ ...v, code: v.code.toUpperCase(), description: v.description || null })}
      create={(b) => catalogApi.taxCategories.create(b as never)}
      update={(id, b) => catalogApi.taxCategories.update(id, b)}
      remove={(id) => catalogApi.taxCategories.remove(id)}
      columns={[
        {
          key: "name",
          header: "Name",
          cell: (t) => (
            <span className="flex items-center gap-2 font-medium">
              {t.name}
              {t.isDefault && <Badge variant="secondary">Default</Badge>}
            </span>
          ),
        },
        {
          key: "code",
          header: "Code",
          cell: (t) => <span className="font-mono">{t.code}</span>,
          hideBelow: "sm",
        },
        {
          key: "rate",
          header: "Rate",
          align: "right",
          cell: (t) => formatPercent(t.rate, Number(t.rate) % 1 ? 2 : 0),
        },
      ]}
      fields={[
        { kind: "text", name: "name", label: "Name", placeholder: "Value added tax" },
        { kind: "text", name: "code", label: "Code", placeholder: "VAT" },
        {
          kind: "text",
          name: "rate",
          label: "Rate",
          inputMode: "decimal",
          suffix: "%",
          placeholder: "15",
        },
        { kind: "text", name: "description", label: "Description (optional)" },
        {
          kind: "switch",
          name: "isDefault",
          label: "Default rate",
          description: "Applied to new products unless another rate is chosen.",
          full: true,
        },
      ]}
    />
  );
}
