"use client";

import { useQuery } from "@tanstack/react-query";
import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { EmptyState, QueryError } from "@/components/data/query-state";
import { StatusBadge } from "@/components/data/status-badge";
import { PageHeader } from "@/components/layout/page-header";
import { PurchaseForm } from "@/components/purchasing/purchase-form";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { purchasesApi, suppliersApi } from "@/lib/api/purchasing";

/** /purchases/edit/ (new draft order) and /purchases/edit/?id=… (edit a draft). */
export function PurchaseEditor() {
  const params = useSearchParams();
  const id = params.get("id");
  const supplierId = params.get("supplier");

  const purchase = useQuery({
    queryKey: ["purchase", id],
    queryFn: () => purchasesApi.get(id!),
    enabled: Boolean(id),
  });
  const supplier = useQuery({
    queryKey: ["supplier", supplierId],
    queryFn: () => suppliersApi.get(supplierId!),
    enabled: !id && Boolean(supplierId),
  });

  if (!id) {
    if (supplierId && supplier.isPending) return <Skeleton className="h-128 w-full" />;
    const initialSupplier =
      supplier.data?.isActive === true
        ? { id: supplier.data.id, code: supplier.data.code, name: supplier.data.name }
        : null;
    return (
      <>
        <PageHeader
          title="New purchase order"
          description="Saved as a draft. Approve it to send it to the supplier and receive goods."
          actions={<BackLink href="/purchases" label="Purchases" />}
        />
        <PurchaseForm initialSupplier={initialSupplier} />
      </>
    );
  }

  if (purchase.isError)
    return <QueryError error={purchase.error} onRetry={() => void purchase.refetch()} />;
  if (purchase.isPending) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-10 w-72" />
        <div className="grid gap-4 lg:grid-cols-3">
          <Skeleton className="h-128 lg:col-span-2" />
          <Skeleton className="h-128" />
        </div>
      </div>
    );
  }

  const p = purchase.data;
  const back = <BackLink href={`/purchases/view/?id=${p.id}`} label={p.purchaseNumber} />;

  if (p.status !== "DRAFT") {
    return (
      <EmptyState
        title="This order can no longer be edited"
        description={`${p.purchaseNumber} is ${p.status.replaceAll("_", " ").toLowerCase()}. Only drafts can be changed.`}
        action={back}
      />
    );
  }

  return (
    <>
      <PageHeader
        title={`Edit ${p.purchaseNumber}`}
        description={
          <span className="flex flex-wrap items-center gap-2">
            {p.supplier.name} · {p.branch.name}
            <StatusBadge status={p.status} />
          </span>
        }
        actions={back}
      />
      <PurchaseForm key={p.id} purchase={p} />
    </>
  );
}

function BackLink({ href, label }: { href: string; label: string }) {
  return (
    <Button asChild variant="ghost">
      <Link href={href}>
        <ArrowLeft /> {label}
      </Link>
    </Button>
  );
}
