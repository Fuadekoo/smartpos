"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Check, ChevronsUpDown, Truck } from "lucide-react";
import { useEffect, useState } from "react";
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
import { suppliersApi } from "@/lib/api/purchasing";
import { cn } from "@/lib/utils";

export interface PickedSupplier {
  id: string;
  code: string;
  name: string;
}

/**
 * Searchable supplier combobox (name, code, phone or TIN). Only active
 * suppliers are offered. With `allowClear`, an "All suppliers" entry resets it.
 */
export function SupplierPicker({
  value,
  onChange,
  placeholder = "Choose a supplier",
  allowClear,
  clearLabel = "All suppliers",
  disabled,
  invalid,
  id,
  className,
}: {
  value: PickedSupplier | null;
  onChange: (supplier: PickedSupplier | null) => void;
  placeholder?: string;
  allowClear?: boolean;
  clearLabel?: string;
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
    queryKey: ["suppliers", "picker", search],
    queryFn: () =>
      suppliersApi.list({
        search: search || undefined,
        isActive: true,
        limit: 15,
        sortBy: "name",
        sortOrder: "asc",
      }),
    enabled: open,
    placeholderData: keepPreviousData,
    staleTime: 30_000,
  });
  const items = results.data?.items ?? [];

  function choose(supplier: PickedSupplier | null) {
    onChange(supplier);
    setOpen(false);
    setDraft("");
  }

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
            <span className="truncate">{value.name}</span>
          ) : (
            <span className="truncate text-muted-foreground">
              {allowClear ? clearLabel : placeholder}
            </span>
          )}
          <ChevronsUpDown className="opacity-50" aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-(--radix-popover-trigger-width) min-w-72 p-0" align="start">
        <Command shouldFilter={false}>
          <CommandInput value={draft} onValueChange={setDraft} placeholder="Name, code or phone" />
          <CommandList>
            {results.isFetching && !items.length ? (
              <div className="flex justify-center py-6">
                <Spinner aria-label="Searching" />
              </div>
            ) : (
              <CommandEmpty>
                <span className="flex flex-col items-center gap-2 text-muted-foreground">
                  <Truck className="size-5" aria-hidden="true" />
                  No suppliers found
                </span>
              </CommandEmpty>
            )}
            {allowClear && value && (
              <CommandGroup>
                <CommandItem value="__all" onSelect={() => choose(null)}>
                  {clearLabel}
                </CommandItem>
              </CommandGroup>
            )}
            {items.length > 0 && (
              <CommandGroup>
                {items.map((s) => (
                  <CommandItem
                    key={s.id}
                    value={s.id}
                    onSelect={() => choose({ id: s.id, code: s.code, name: s.name })}
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium">{s.name}</p>
                      <p className="truncate font-mono text-xs text-muted-foreground">
                        {s.code}
                        {s.phone && ` · ${s.phone}`}
                      </p>
                    </div>
                    <Check
                      className={cn("ml-auto", value?.id === s.id ? "opacity-100" : "opacity-0")}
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
