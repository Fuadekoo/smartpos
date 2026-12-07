"use client";

import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { catalogApi, type CategoryNode } from "@/lib/api/catalog";

export interface CategoryOption {
  id: string;
  name: string;
  /** "Beverages › Soft drinks" */
  path: string;
  depth: number;
  isActive: boolean;
}

/** Flattens the category tree in display order, keeping each node's full path. */
export function flattenCategories(nodes: CategoryNode[], depth = 0, prefix = ""): CategoryOption[] {
  return nodes.flatMap((n) => {
    const path = prefix ? `${prefix} › ${n.name}` : n.name;
    return [
      { id: n.id, name: n.name, path, depth, isActive: n.isActive },
      ...flattenCategories(n.children, depth + 1, path),
    ];
  });
}

const FIVE_MINUTES = 5 * 60_000;

/** Categories, brands, units and tax categories for product forms and filters. */
export function useCatalogOptions() {
  const tree = useQuery({
    queryKey: ["catalog", "categories", "tree"],
    queryFn: () => catalogApi.categories.tree(true),
    staleTime: FIVE_MINUTES,
  });
  const brands = useQuery({
    queryKey: ["catalog", "brands", "options"],
    queryFn: async () => (await catalogApi.brands.list()).items,
    staleTime: FIVE_MINUTES,
  });
  const units = useQuery({
    queryKey: ["catalog", "units", "options"],
    queryFn: async () => (await catalogApi.units.list()).items,
    staleTime: FIVE_MINUTES,
  });
  const taxCategories = useQuery({
    queryKey: ["catalog", "tax-categories", "options"],
    queryFn: async () => (await catalogApi.taxCategories.list()).items,
    staleTime: FIVE_MINUTES,
  });

  const categories = useMemo(() => flattenCategories(tree.data ?? []), [tree.data]);

  return {
    categories,
    brands: brands.data ?? [],
    units: units.data ?? [],
    taxCategories: taxCategories.data ?? [],
    loading: tree.isPending || brands.isPending || units.isPending || taxCategories.isPending,
    error: tree.error ?? brands.error ?? units.error ?? taxCategories.error,
  };
}
