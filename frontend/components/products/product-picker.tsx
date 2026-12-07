"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Check, ChevronsUpDown, PackageSearch } from "lucide-react";
import { useEffect, useState } from "react";
import { ProductThumb } from "@/components/products/product-thumb";
import { Button } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Spinner } from "@/components/ui/spinner";
import { type Product, productsApi } from "@/lib/api/catalog";
import { cn } from "@/lib/utils";

/** The parts of a product a picker needs to show and submit. */
export type PickedProduct = Pick<
  Product,
  | "id"
  | "name"
  | "sku"
  | "barcode"
  | "unit"
  | "purchasePrice"
  | "trackBatches"
  | "trackExpiry"
  | "packagings"
>;

/**
 * Searchable product combobox (name, SKU or barcode) for stock, transfer and
 * purchase forms. Only active products are offered.
 */
export function ProductPicker({
  value,
  onChange,
  excludeIds = [],
  placeholder = "Search products…",
  disabled,
  invalid,
  id,
  className,
}: {
  value: PickedProduct | null;
  onChange: (product: PickedProduct) => void;
  /** Products already on the form, hidden from the results. */
  excludeIds?: string[];
  placeholder?: string;
  disabled?: boolean;
  invalid?: boolean;
  id?: string;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const [search, setSearch] = useState("");

  useEffect(() => {
    const t = setTimeout(() => setSearch(draft.trim()), 250);
    return () => clearTimeout(t);
  }, [draft]);

  const results = useQuery({
    queryKey: ["products", "picker", search],
    queryFn: () => productsApi.list({ search: search || undefined, isActive: true, limit: 15 }),
    enabled: open,
    placeholderData: keepPreviousData,
    staleTime: 30_000,
  });
  const items = (results.data?.items ?? []).filter((p) => !excludeIds.includes(p.id));

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          id={id}
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          aria-invalid={invalid}
          disabled={disabled}
          className={cn("w-full justify-between font-normal", className)}
        >
          {value ? (
            <span className="truncate">
              {value.name} <span className="text-muted-foreground">· {value.sku}</span>
            </span>
          ) : (
            <span className="truncate text-muted-foreground">{placeholder}</span>
          )}
          <ChevronsUpDown className="opacity-50" aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-(--radix-popover-trigger-width) min-w-72 p-0" align="start">
        <Command shouldFilter={false}>
          <CommandInput value={draft} onValueChange={setDraft} placeholder="Name, SKU or barcode" />
          <CommandList>
            {results.isFetching && !items.length ? (
              <div className="flex justify-center py-6">
                <Spinner aria-label="Searching" />
              </div>
            ) : (
              <CommandEmpty>
                <span className="flex flex-col items-center gap-2 text-muted-foreground">
                  <PackageSearch className="size-5" aria-hidden="true" />
                  No products found
                </span>
              </CommandEmpty>
            )}
            {items.length > 0 && (
              <CommandGroup>
                {items.map((p) => (
                  <CommandItem
                    key={p.id}
                    value={p.id}
                    onSelect={() => {
                      onChange(p);
                      setOpen(false);
                      setDraft("");
                    }}
                  >
                    <ProductThumb imageUrl={p.imageUrl} size={32} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium">{p.name}</p>
                      <p className="truncate font-mono text-xs text-muted-foreground">
                        {p.sku}
                        {p.barcode && ` · ${p.barcode}`}
                      </p>
                    </div>
                    <Check
                      className={cn("ml-auto", value?.id === p.id ? "opacity-100" : "opacity-0")}
                      aria-hidden="true"
                    />
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
