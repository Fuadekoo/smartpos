"use client";

import { useQuery } from "@tanstack/react-query";
import { Barcode, Package, Search } from "lucide-react";
import { forwardRef, useEffect, useId, useImperativeHandle, useRef, useState } from "react";
import { toast } from "sonner";
import { ProductThumb } from "@/components/products/product-thumb";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Kbd } from "@/components/ui/kbd";
import { Spinner } from "@/components/ui/spinner";
import { useT } from "@/hooks/use-t";
import { ApiError, errorMessage } from "@/lib/api/client";
import { posApi, type ProductSummary } from "@/lib/api/pos";
import type { CartPackaging } from "@/stores/pos-store";
import { formatMoney, formatQuantity } from "@/lib/format";
import { lookupProduct, searchProducts } from "@/lib/offline/catalog";
import { useIsOffline } from "@/stores/connectivity-store";
import { useOfflineStore } from "@/stores/offline-store";
import { cn } from "@/lib/utils";

export interface ProductSearchHandle {
  focus: () => void;
}

/** One pickable entry: the product in its base unit, or one of its sellable packages. */
interface Choice {
  product: ProductSummary;
  packaging: (CartPackaging & { price: string }) | null;
}

function choicesFor(products: ProductSummary[]): Choice[] {
  return products.flatMap((product) => [
    { product, packaging: null },
    ...(product.packagings ?? [])
      .filter((pk) => pk.canSell)
      .map((pk) => ({
        product,
        packaging: { id: pk.id, name: pk.name, factor: pk.factor, price: pk.effectiveSellingPrice },
      })),
  ]);
}

/** "3*6291041500213" → quantity 3 of that code; "1.25*TOMATO" for weighed goods. */
export function parseEntry(raw: string): { quantity: string; term: string } {
  const match = /^(\d+(?:\.\d{1,3})?)\s*[*xX]\s*(.+)$/.exec(raw.trim());
  if (match && Number(match[1]) > 0) return { quantity: match[1], term: match[2].trim() };
  return { quantity: "1", term: raw.trim() };
}

/**
 * Scanner-first product entry. A barcode scanner types the code and presses
 * Enter: the code is looked up exactly. Typing a name shows suggestions to pick
 * with the arrow keys. Prefix "3*" to add a quantity.
 */
export const ProductSearch = forwardRef<
  ProductSearchHandle,
  {
    branchId: string;
    /** `packaging` set = `quantity` whole packages (crate, carton…). */
    onAdd: (product: ProductSummary, quantity: string, packaging: CartPackaging | null) => void;
    disabled?: boolean;
  }
>(function ProductSearch({ branchId, onAdd, disabled }, ref) {
  const t = useT();
  const inputRef = useRef<HTMLInputElement>(null);
  const listId = useId();
  const [value, setValue] = useState("");
  const [term, setTerm] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [looking, setLooking] = useState(false);

  useImperativeHandle(ref, () => ({ focus: () => inputRef.current?.focus() }), []);

  // Debounce suggestions; scanners finish typing well before this fires.
  useEffect(() => {
    const { term: next } = parseEntry(value);
    const timer = setTimeout(() => setTerm(next), 180);
    return () => clearTimeout(timer);
  }, [value]);

  // Offline: search the catalog saved on this device instead of the server.
  const offline = useIsOffline();
  const pack = useOfflineStore((s) => s.packs[branchId] ?? null);
  const suggestions = useQuery({
    queryKey: ["pos", "product-search", term],
    queryFn: ({ signal }) => posApi.searchProducts(term, signal),
    enabled: term.length >= 2 && !offline,
    staleTime: 60_000,
  });
  const found =
    term.length < 2
      ? []
      : offline
        ? pack
          ? searchProducts(pack, term)
          : []
        : (suggestions.data?.items ?? []);
  const items = choicesFor(found);

  function reset() {
    setValue("");
    setTerm("");
    setOpen(false);
    setActive(0);
    inputRef.current?.focus();
  }

  function choose(choice: Choice, quantity: string) {
    const pk = choice.packaging;
    onAdd(choice.product, quantity, pk ? { id: pk.id, name: pk.name, factor: pk.factor } : null);
    reset();
  }

  async function submit() {
    const { quantity, term: code } = parseEntry(value);
    if (!code) return;
    // A highlighted suggestion wins when the list is open and the user moved through it.
    if (open && items[active] && active > 0) {
      choose(items[active], quantity);
      return;
    }
    if (offline) {
      const hit = pack ? lookupProduct(pack, code) : null;
      if (hit) choose(hit, quantity);
      else if (items.length > 0) choose(items[active] ?? items[0], quantity);
      else {
        toast.error(t("pos.search.notFound", { code }), {
          description: pack
            ? t("pos.search.notFoundHint")
            : "No offline product data on this till yet. Connect once to download it.",
        });
        setValue("");
      }
      return;
    }
    setLooking(true);
    try {
      // A package barcode (crate, carton…) comes back with its packaging.
      const found = await posApi.lookup(code, branchId);
      choose({ product: found.product, packaging: found.packaging }, quantity);
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) {
        if (items.length > 0) {
          choose(items[active] ?? items[0], quantity);
          return;
        }
        toast.error(t("pos.search.notFound", { code }), {
          description: t("pos.search.notFoundHint"),
        });
        setValue("");
      } else {
        toast.error(errorMessage(error));
      }
    } finally {
      setLooking(false);
    }
  }

  return (
    <div className="relative">
      <InputGroup className="h-11 bg-background">
        <InputGroupAddon>
          {looking ? <Spinner aria-hidden="true" /> : <Barcode aria-hidden="true" />}
        </InputGroupAddon>
        <InputGroupInput
          ref={inputRef}
          value={value}
          disabled={disabled}
          autoFocus
          autoComplete="off"
          spellCheck={false}
          placeholder={t("pos.search.placeholder")}
          aria-label={t("pos.search.aria")}
          role="combobox"
          aria-expanded={open && items.length > 0}
          aria-controls={listId}
          aria-activedescendant={open && items[active] ? `${listId}-${active}` : undefined}
          className="text-base"
          onChange={(e) => {
            setValue(e.target.value);
            setOpen(true);
            setActive(0);
          }}
          onBlur={() => setTimeout(() => setOpen(false), 150)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              void submit();
            } else if (e.key === "ArrowDown") {
              e.preventDefault();
              setOpen(true);
              setActive((i) => Math.min(i + 1, Math.max(items.length - 1, 0)));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setActive((i) => Math.max(i - 1, 0));
            } else if (e.key === "Escape") {
              if (value) {
                e.stopPropagation();
                reset();
              }
            }
          }}
        />
        <InputGroupAddon align="inline-end" className="hidden sm:flex">
          {suggestions.isFetching && !offline ? (
            <Spinner aria-hidden="true" />
          ) : (
            <Search aria-hidden="true" />
          )}
          <Kbd>F2</Kbd>
        </InputGroupAddon>
      </InputGroup>

      {open && items.length > 0 && (
        <ul
          id={listId}
          role="listbox"
          aria-label={t("pos.search.matches")}
          className="absolute inset-x-0 top-full z-30 mt-1 max-h-80 overflow-y-auto rounded-lg border bg-popover p-1 shadow-lg"
        >
          {items.map((choice, i) => {
            const p = choice.product;
            const pk = choice.packaging;
            return (
              <li
                key={`${p.id}-${pk?.id ?? "unit"}`}
                id={`${listId}-${i}`}
                role="option"
                aria-selected={i === active}
                onMouseDown={(e) => {
                  e.preventDefault();
                  choose(choice, parseEntry(value).quantity);
                }}
                onMouseEnter={() => setActive(i)}
                className={cn(
                  "flex cursor-pointer items-center justify-between gap-3 rounded-md text-sm",
                  pk ? "ml-6 px-3 py-1" : "px-3 py-2",
                  i === active && "bg-accent text-accent-foreground",
                )}
              >
                {pk ? (
                  <>
                    <span className="flex min-w-0 items-center gap-2 text-muted-foreground">
                      <Package className="size-3.5 shrink-0" aria-hidden="true" />
                      <span className="truncate">
                        <span className="sr-only">{p.name} — </span>
                        {pk.name} ×{formatQuantity(pk.factor)} {p.unit.abbreviation}
                      </span>
                    </span>
                    <span className="shrink-0 text-right text-xs tabular-nums">
                      {formatMoney(pk.price)}{" "}
                      <span className="text-muted-foreground">
                        {t("pos.search.per", { unit: pk.name })}
                      </span>
                    </span>
                  </>
                ) : (
                  <>
                    <div className="flex min-w-0 items-center gap-2.5">
                      <ProductThumb imageUrl={p.imageUrl} size={36} />
                      <div className="min-w-0">
                        <p className="truncate font-medium">{p.name}</p>
                        <p className="truncate font-mono text-xs text-muted-foreground">
                          {p.sku}
                          {p.barcode && ` · ${p.barcode}`}
                        </p>
                      </div>
                    </div>
                    <span className="shrink-0 text-right tabular-nums">
                      {formatMoney(p.sellingPrice)}
                      <span className="block text-xs text-muted-foreground">
                        {t("pos.search.per", { unit: p.unit.abbreviation })}
                      </span>
                    </span>
                  </>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
});
