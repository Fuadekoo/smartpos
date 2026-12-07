"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Archive, ArchiveRestore, ArrowLeft } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { QueryError } from "@/components/data/query-state";
import { StatusBadge } from "@/components/data/status-badge";
import { PageHeader } from "@/components/layout/page-header";
import { PriceList } from "@/components/products/price-list";
import { ProductForm } from "@/components/products/product-form";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/api/client";
import { productsApi } from "@/lib/api/catalog";
import { useAuthStore } from "@/stores/auth-store";

/** /products/edit/ (new product) and /products/edit/?id=… (existing). */
export function ProductEditor() {
  const id = useSearchParams().get("id");
  const router = useRouter();
  const queryClient = useQueryClient();
  const permissions = useAuthStore((s) => s.permissions);
  const [archiveOpen, setArchiveOpen] = useState(false);

  const product = useQuery({
    queryKey: ["product", id],
    queryFn: () => productsApi.get(id!),
    enabled: Boolean(id),
  });

  const archive = useMutation({
    mutationFn: () => productsApi.remove(id!),
    onSuccess: (result) => {
      void queryClient.invalidateQueries({ queryKey: ["products"] });
      if (result?.mode === "hard") {
        toast.success("Product deleted");
        router.replace("/products");
      } else {
        toast.success("Product archived", {
          description: "It's kept for history and can be restored.",
        });
        void product.refetch();
      }
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const restore = useMutation({
    mutationFn: () => productsApi.restore(id!),
    onSuccess: (p) => {
      queryClient.setQueryData(["product", id], p);
      void queryClient.invalidateQueries({ queryKey: ["products"] });
      toast.success("Product restored");
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const back = (
    <Button asChild variant="ghost">
      <Link href="/products">
        <ArrowLeft /> Products
      </Link>
    </Button>
  );

  if (!id) {
    if (!permissions.has("products:create")) {
      return <QueryError error={new Error("You don't have permission to add products.")} />;
    }
    return (
      <>
        <PageHeader title="New product" description="Add something you sell." actions={back} />
        <ProductForm canEdit />
      </>
    );
  }

  if (product.isError)
    return <QueryError error={product.error} onRetry={() => void product.refetch()} />;
  if (product.isPending) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-10 w-72" />
        <div className="grid gap-4 lg:grid-cols-3">
          <Skeleton className="h-[32rem] lg:col-span-2" />
          <Skeleton className="h-[32rem]" />
        </div>
      </div>
    );
  }

  const p = product.data;
  const canEdit = permissions.has("products:update");
  const canDelete = permissions.has("products:delete");

  return (
    <>
      <PageHeader
        title={p.name}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <span className="font-mono">{p.sku}</span>
            {p.barcode && <span className="font-mono">· {p.barcode}</span>}
            <StatusBadge
              status={p.isActive ? "ACTIVE" : "INACTIVE"}
              label={p.isActive ? "Active" : "Archived"}
            />
          </span>
        }
        actions={
          <>
            {back}
            {canDelete &&
              (p.isActive ? (
                <Button variant="outline" onClick={() => setArchiveOpen(true)}>
                  <Archive /> Archive
                </Button>
              ) : (
                <Button
                  variant="outline"
                  onClick={() => restore.mutate()}
                  disabled={restore.isPending}
                >
                  <ArchiveRestore /> Restore
                </Button>
              ))}
          </>
        }
      />
      <ProductForm key={p.id} product={p} canEdit={canEdit} />
      <PriceList product={p} canEdit={canEdit} />

      <AlertDialog open={archiveOpen} onOpenChange={setArchiveOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Archive {p.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              It will no longer be sold or shown in search. Products with sales or stock history are
              kept for reports; a product that was never used is deleted. Stock must be zero first.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep</AlertDialogCancel>
            <AlertDialogAction onClick={() => archive.mutate()}>Archive</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
