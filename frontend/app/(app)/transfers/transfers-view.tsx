"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ArrowRight, Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { DataPagination } from "@/components/data/data-pagination";
import { DataTable } from "@/components/data/data-table";
import { EmptyState, QueryError } from "@/components/data/query-state";
import { SearchInput } from "@/components/data/search-input";
import { StatusBadge } from "@/components/data/status-badge";
import { TransferSheet } from "@/components/inventory/transfer-sheet";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useActiveBranch } from "@/hooks/use-active-branch";
import { useT, useTDynamic } from "@/hooks/use-t";
import { useUrlState } from "@/hooks/use-url-state";
import {
  type StockTransfer,
  TRANSFER_STATUSES,
  type TransferStatus,
  transfersApi,
  type TransfersQuery,
} from "@/lib/api/inventory";
import { formatDateTime, formatNumber, humanize } from "@/lib/format";
import { cn } from "@/lib/utils";
import { usePermission } from "@/stores/auth-store";

export function TransfersView() {
  const t = useT();
  const tDynamic = useTDynamic();
  const statusLabel = (s: string) => tDynamic(`inventory.transferStatus.${s}`, humanize(s));
  const router = useRouter();
  const url = useUrlState();
  const { branchId, branch } = useActiveBranch();
  const canTransfer = usePermission("inventory:transfer");
  const [creating, setCreating] = useState(false);

  const search = url.get("q") ?? "";
  const status = url.get("status") ?? "all";
  const direction = url.get("direction") ?? "all";

  const query: TransfersQuery = {
    page: url.page,
    branchId,
    search: search || undefined,
    status: status === "all" ? undefined : (status as TransferStatus),
    direction: branchId && direction !== "all" ? (direction as "incoming" | "outgoing") : undefined,
  };
  const transfers = useQuery({
    queryKey: ["stock-transfers", "list", query],
    queryFn: () => transfersApi.list(query),
    placeholderData: keepPreviousData,
  });
  const filtered = Boolean(search) || status !== "all" || direction !== "all";

  return (
    <>
      <PageHeader
        title={t("inventory.transfers.title")}
        description={
          branch
            ? t("inventory.transfers.descriptionAt", { branch: branch.name })
            : t("inventory.transfers.description")
        }
        actions={
          canTransfer && (
            <Button onClick={() => setCreating(true)}>
              <Plus /> {t("inventory.transfers.new")}
            </Button>
          )
        }
      />

      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        <SearchInput
          value={search}
          onChange={(q) => url.set({ q })}
          placeholder={t("inventory.transfers.searchPlaceholder")}
          label={t("inventory.transfers.searchLabel")}
        />
        {branchId && (
          <ToggleGroup
            type="single"
            variant="outline"
            value={direction}
            onValueChange={(v) => v && url.set({ direction: v === "all" ? null : v })}
            aria-label={t("inventory.transfers.direction")}
          >
            <ToggleGroupItem value="all">{t("inventory.transfers.all")}</ToggleGroupItem>
            <ToggleGroupItem value="incoming">{t("inventory.transfers.incoming")}</ToggleGroupItem>
            <ToggleGroupItem value="outgoing">{t("inventory.transfers.outgoing")}</ToggleGroupItem>
          </ToggleGroup>
        )}
        <Select value={status} onValueChange={(v) => url.set({ status: v === "all" ? null : v })}>
          <SelectTrigger className="sm:w-44" aria-label={t("inventory.col.status")}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t("inventory.transfers.allStatuses")}</SelectItem>
            {TRANSFER_STATUSES.map((s) => (
              <SelectItem key={s} value={s}>
                {statusLabel(s)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <Card className="gap-0 py-0">
        {transfers.isError ? (
          <QueryError error={transfers.error} onRetry={() => void transfers.refetch()} />
        ) : (
          <>
            <DataTable<StockTransfer>
              inset
              caption={t("inventory.transfers.caption")}
              loading={transfers.isPending}
              rows={transfers.data?.items}
              rowKey={(tr) => tr.id}
              onRowClick={(tr) => router.push(`/transfers/view/?id=${tr.id}`)}
              empty={
                <EmptyState
                  title={t(
                    filtered ? "inventory.transfers.noMatching" : "inventory.transfers.none",
                  )}
                  description={t(
                    filtered
                      ? "inventory.transfers.noMatchingHint"
                      : "inventory.transfers.noneHint",
                  )}
                  action={
                    !filtered &&
                    canTransfer && (
                      <Button onClick={() => setCreating(true)}>
                        <Plus /> {t("inventory.transfers.new")}
                      </Button>
                    )
                  }
                />
              }
              columns={[
                {
                  key: "number",
                  header: t("inventory.col.transfer"),
                  cell: (tr) => <span className="font-mono text-xs">{tr.transferNumber}</span>,
                },
                {
                  key: "route",
                  header: t("inventory.col.route"),
                  cell: (tr) => (
                    <span className="inline-flex flex-wrap items-center gap-1">
                      <span className={cn(tr.fromBranch.id === branchId && "font-medium")}>
                        {tr.fromBranch.name}
                      </span>
                      <ArrowRight
                        className="size-3.5 text-muted-foreground"
                        aria-label={t("inventory.to")}
                      />
                      <span className={cn(tr.toBranch.id === branchId && "font-medium")}>
                        {tr.toBranch.name}
                      </span>
                    </span>
                  ),
                },
                {
                  key: "created",
                  header: t("inventory.col.created"),
                  cell: (tr) => formatDateTime(tr.createdAt),
                  hideBelow: "md",
                },
                {
                  key: "by",
                  header: t("inventory.col.by"),
                  cell: (tr) => tr.createdBy.name,
                  hideBelow: "lg",
                },
                {
                  key: "lines",
                  header: t("inventory.col.lines"),
                  align: "right",
                  cell: (tr) => formatNumber(tr.items.length),
                  hideBelow: "sm",
                },
                {
                  key: "status",
                  header: t("inventory.col.status"),
                  cell: (tr) => <StatusBadge status={tr.status} label={statusLabel(tr.status)} />,
                },
                {
                  key: "updated",
                  header: t("inventory.col.lastUpdate"),
                  cell: (tr) =>
                    formatDateTime(
                      tr.receivedAt ?? tr.cancelledAt ?? tr.dispatchedAt ?? tr.createdAt,
                    ),
                  hideBelow: "lg",
                },
              ]}
            />
            <DataPagination pagination={transfers.data?.pagination} onPageChange={url.setPage} />
          </>
        )}
      </Card>

      {creating && <TransferSheet open onOpenChange={setCreating} />}
    </>
  );
}
