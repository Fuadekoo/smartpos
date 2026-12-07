"use client";

import { useQuery } from "@tanstack/react-query";
import { Search, UserRound, X } from "lucide-react";
import { useEffect, useState } from "react";
import { EmptyState, QueryError } from "@/components/data/query-state";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Skeleton } from "@/components/ui/skeleton";
import { useT } from "@/hooks/use-t";
import { posApi } from "@/lib/api/pos";
import { formatMoney } from "@/lib/format";
import { searchCustomers } from "@/lib/offline/catalog";
import { useIsOffline } from "@/stores/connectivity-store";
import { useOfflineStore } from "@/stores/offline-store";
import type { CartCustomer } from "@/stores/pos-store";

/** Attach a customer to the sale (for credit, loyalty and receipts with TIN). */
export function CustomerPicker({
  open,
  onOpenChange,
  current,
  onSelect,
  branchId,
}: {
  /** Offline, customers are searched in this branch's offline pack. */
  branchId?: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  current: CartCustomer | null;
  onSelect: (customer: CartCustomer | null) => void;
}) {
  const t = useT();
  const [search, setSearch] = useState("");
  const [term, setTerm] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setTerm(search.trim()), 250);
    return () => clearTimeout(timer);
  }, [search]);

  const offline = useIsOffline();
  const pack = useOfflineStore((s) => (branchId ? (s.packs[branchId] ?? null) : null));
  const online = useQuery({
    queryKey: ["pos", "customers", term],
    queryFn: () => posApi.searchCustomers(term),
    enabled: open && term.length >= 2 && !offline,
  });
  const results = offline
    ? {
        isError: false as const,
        isPending: false as const,
        error: null,
        refetch: online.refetch,
        data: { items: pack ? searchCustomers(pack, term) : [] },
      }
    : online;

  function pick(customer: CartCustomer | null) {
    onSelect(customer);
    onOpenChange(false);
    setSearch("");
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("pos.customer.title")}</DialogTitle>
          <DialogDescription>{t("pos.customer.searchHint")}</DialogDescription>
        </DialogHeader>
        <InputGroup>
          <InputGroupAddon>
            <Search aria-hidden="true" />
          </InputGroupAddon>
          <InputGroupInput
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t("pos.customer.placeholder")}
            aria-label={t("pos.customer.searchLabel")}
            autoFocus
          />
        </InputGroup>

        <div className="max-h-80 min-h-32 overflow-y-auto">
          {term.length < 2 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">
              {t("pos.customer.minChars")}
            </p>
          ) : results.isError ? (
            <QueryError error={results.error} onRetry={() => void results.refetch()} />
          ) : results.isPending ? (
            <div className="space-y-2">
              {Array.from({ length: 4 }, (_, i) => (
                <Skeleton key={i} className="h-12 w-full" />
              ))}
            </div>
          ) : results.data.items.length === 0 ? (
            <EmptyState
              title={t("pos.customer.noneTitle")}
              description={t("pos.customer.noneHint")}
            />
          ) : (
            <ul className="space-y-1">
              {results.data.items.map((c) => (
                <li key={c.id}>
                  <button
                    type="button"
                    onClick={() =>
                      pick({
                        id: c.id,
                        name: c.name,
                        code: c.code,
                        availableCredit: c.availableCredit,
                      })
                    }
                    className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left hover:bg-accent focus-visible:bg-accent focus-visible:outline-none"
                  >
                    <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
                      <UserRound className="size-4" aria-hidden="true" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{c.name}</span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {c.code}
                        {c.phone && ` · ${c.phone}`}
                      </span>
                    </span>
                    <span className="text-right text-xs text-muted-foreground">
                      {Number(c.creditLimit) > 0 && (
                        <span className="block">
                          {t("pos.customer.credit", { amount: formatMoney(c.availableCredit) })}
                        </span>
                      )}
                      {Number(c.currentBalance) > 0 && (
                        <span className="block text-amber-700 dark:text-amber-400">
                          {t("pos.customer.owes", { amount: formatMoney(c.currentBalance) })}
                        </span>
                      )}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        {current && (
          <Button variant="outline" onClick={() => pick(null)}>
            <X /> {t("pos.customer.remove", { name: current.name })}
          </Button>
        )}
      </DialogContent>
    </Dialog>
  );
}
