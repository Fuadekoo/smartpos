"use client";

import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, ArrowRight, Ban, History, PackageCheck, Truck } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { DataTable } from "@/components/data/data-table";
import { EmptyState, QueryError } from "@/components/data/query-state";
import { StatusBadge } from "@/components/data/status-badge";
import {
  CancelTransferDialog,
  DispatchTransferDialog,
  ReceiveTransferDialog,
} from "@/components/inventory/transfer-dialogs";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { useT, useTDynamic } from "@/hooks/use-t";
import { type StockTransfer, transfersApi } from "@/lib/api/inventory";
import {
  formatBusinessDate,
  formatDateTime,
  formatMoney,
  formatQuantity,
  humanize,
} from "@/lib/format";
import { useAuthStore } from "@/stores/auth-store";

type TransferLine = StockTransfer["items"][number];

export function TransferDetail() {
  const t = useT();
  const tDynamic = useTDynamic();
  const id = useSearchParams().get("id") ?? "";
  const user = useAuthStore((s) => s.user);
  const permissions = useAuthStore((s) => s.permissions);
  const canTransfer = permissions.has("inventory:transfer");
  const canSeeMovements = permissions.has("stock_movements:view");
  const [dialog, setDialog] = useState<"dispatch" | "receive" | "cancel" | null>(null);

  const transfer = useQuery({
    queryKey: ["stock-transfer", id],
    queryFn: () => transfersApi.get(id),
    enabled: Boolean(id),
  });

  if (!id) return <EmptyState title={t("inventory.transfer.noneSelected")} action={<BackLink />} />;
  if (transfer.isError)
    return <QueryError error={transfer.error} onRetry={() => void transfer.refetch()} />;
  if (transfer.isPending) return <DetailSkeleton />;

  const tr = transfer.data;
  const worksAt = (branchId: string) =>
    Boolean(user?.hasAllBranchAccess) || Boolean(user?.branches.some((b) => b.id === branchId));
  const atSource = worksAt(tr.fromBranch.id);
  const atDestination = worksAt(tr.toBranch.id);
  const canDispatch = canTransfer && tr.status === "DRAFT" && atSource;
  const canReceive = canTransfer && tr.status === "IN_TRANSIT" && atDestination;
  const canCancel =
    canTransfer && (tr.status === "DRAFT" || tr.status === "IN_TRANSIT") && atSource;
  const showCost = tr.items.some((i) => i.unitCost !== null);
  const received = tr.status === "RECEIVED";
  const shortLines = tr.items.filter((i) => Number(i.shortage) > 0).length;

  return (
    <>
      <PageHeader
        title={t("inventory.transfer.title", { number: tr.transferNumber })}
        description={
          <span className="flex flex-wrap items-center gap-2">
            {tr.fromBranch.name}
            <ArrowRight className="size-3.5" aria-label={t("inventory.to")} />
            {tr.toBranch.name}
            <StatusBadge
              status={tr.status}
              label={tDynamic(`inventory.transferStatus.${tr.status}`, humanize(tr.status))}
            />
            {shortLines > 0 && (
              <StatusBadge
                status="PARTIALLY_RECEIVED"
                label={t("inventory.transfer.shortReceived")}
              />
            )}
          </span>
        }
        actions={
          <>
            <BackLink />
            {canSeeMovements && tr.status !== "DRAFT" && (
              <Button asChild variant="outline">
                <Link
                  href={`/stock-movements/?referenceId=${tr.id}&ref=${encodeURIComponent(tr.transferNumber)}`}
                >
                  <History /> {t("inventory.movements")}
                </Link>
              </Button>
            )}
            {canCancel && (
              <Button variant="destructive" onClick={() => setDialog("cancel")}>
                <Ban />{" "}
                {tr.status === "IN_TRANSIT"
                  ? t("inventory.transfer.cancelReturn")
                  : t("inventory.cancel")}
              </Button>
            )}
            {canDispatch && (
              <Button onClick={() => setDialog("dispatch")}>
                <Truck /> {t("inventory.transfer.dispatch")}
              </Button>
            )}
            {canReceive && (
              <Button onClick={() => setDialog("receive")}>
                <PackageCheck /> {t("inventory.transfer.receive")}
              </Button>
            )}
          </>
        }
      />

      {tr.status === "IN_TRANSIT" && !atDestination && (
        <Card className="border-sky-500/30 bg-sky-500/5">
          <CardContent className="text-sm">
            {t("inventory.transfer.inTransitNotice", { branch: tr.toBranch.name })}
          </CardContent>
        </Card>
      )}

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="gap-0 pb-0 lg:col-span-2">
          <CardHeader className="pb-4">
            <CardTitle>{t("inventory.transfer.items")}</CardTitle>
            <CardDescription>
              {t(
                tr.items.length === 1
                  ? "inventory.transfer.linesOne"
                  : "inventory.transfer.linesOther",
                { count: tr.items.length },
              )}
            </CardDescription>
          </CardHeader>
          <DataTable<TransferLine>
            inset
            caption={t("inventory.transfer.itemsCaption")}
            rows={tr.items}
            rowKey={(i) => i.id}
            columns={[
              {
                key: "item",
                header: t("inventory.col.item"),
                cell: (i) => (
                  <div>
                    <p className="font-medium">{i.product.name}</p>
                    <p className="font-mono text-xs text-muted-foreground">
                      {i.product.sku}
                      {i.batch && ` · ${t("inventory.batchNo", { number: i.batch.batchNumber })}`}
                      {i.batch?.expiryDate &&
                        ` · ${t("inventory.expShort", { date: formatBusinessDate(i.batch.expiryDate) })}`}
                    </p>
                  </div>
                ),
              },
              {
                key: "qty",
                header: t("inventory.col.sent"),
                align: "right",
                cell: (i) => formatQuantity(i.quantity),
              },
              ...(received
                ? [
                    {
                      key: "received",
                      header: t("inventory.col.received"),
                      align: "right" as const,
                      cell: (i: TransferLine) => formatQuantity(i.quantityReceived),
                    },
                    {
                      key: "shortage",
                      header: t("inventory.col.shortage"),
                      align: "right" as const,
                      cell: (i: TransferLine) =>
                        Number(i.shortage) > 0 ? (
                          <span className="font-medium text-destructive">
                            {formatQuantity(i.shortage)}
                          </span>
                        ) : (
                          "—"
                        ),
                      hideBelow: "sm" as const,
                    },
                  ]
                : []),
              ...(showCost && tr.status !== "DRAFT"
                ? [
                    {
                      key: "cost",
                      header: t("inventory.col.unitCost"),
                      align: "right" as const,
                      cell: (i: TransferLine) => formatMoney(i.unitCost),
                      hideBelow: "md" as const,
                    },
                  ]
                : []),
            ]}
          />
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>{t("inventory.transfer.timeline")}</CardTitle>
          </CardHeader>
          <CardContent>
            <ol className="space-y-3 text-sm">
              <Step
                label={t("inventory.transfer.created")}
                at={tr.createdAt}
                by={tr.createdBy.name}
              />
              {tr.dispatchedAt && (
                <Step label={t("inventory.transfer.dispatched")} at={tr.dispatchedAt} />
              )}
              {tr.receivedAt && (
                <Step
                  label={t("inventory.transfer.received")}
                  at={tr.receivedAt}
                  by={tr.receivedBy?.name}
                />
              )}
              {tr.cancelledAt && (
                <Step label={t("inventory.transfer.cancelled")} at={tr.cancelledAt} danger />
              )}
            </ol>
            {tr.note && (
              <div className="mt-4 border-t pt-4 text-sm">
                <p className="text-muted-foreground">{t("inventory.note")}</p>
                <p className="whitespace-pre-line">{tr.note}</p>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {canDispatch && (
        <DispatchTransferDialog
          transfer={tr}
          open={dialog === "dispatch"}
          onOpenChange={(o) => setDialog(o ? "dispatch" : null)}
        />
      )}
      {canReceive && dialog === "receive" && (
        <ReceiveTransferDialog
          transfer={tr}
          open
          onOpenChange={(o) => setDialog(o ? "receive" : null)}
        />
      )}
      {canCancel && dialog === "cancel" && (
        <CancelTransferDialog
          transfer={tr}
          open
          onOpenChange={(o) => setDialog(o ? "cancel" : null)}
        />
      )}
    </>
  );
}

function Step({
  label,
  at,
  by,
  danger,
}: {
  label: string;
  at: string;
  by?: string;
  danger?: boolean;
}) {
  return (
    <li className="flex items-start gap-3">
      <span
        className={
          danger
            ? "mt-1.5 size-2 shrink-0 rounded-full bg-destructive"
            : "mt-1.5 size-2 shrink-0 rounded-full bg-primary"
        }
        aria-hidden="true"
      />
      <div>
        <p className="font-medium">{label}</p>
        <p className="text-muted-foreground">
          {formatDateTime(at)}
          {by && ` · ${by}`}
        </p>
      </div>
    </li>
  );
}

function BackLink() {
  const t = useT();
  return (
    <Button asChild variant="ghost">
      <Link href="/transfers">
        <ArrowLeft /> {t("inventory.transfer.allTransfers")}
      </Link>
    </Button>
  );
}

function DetailSkeleton() {
  return (
    <div className="space-y-4">
      <Skeleton className="h-10 w-72" />
      <div className="grid gap-4 lg:grid-cols-3">
        <Skeleton className="h-80 lg:col-span-2" />
        <Skeleton className="h-80" />
      </div>
    </div>
  );
}
