"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Trash2, Users } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { RoleForm } from "@/components/admin/role-form";
import { QueryError } from "@/components/data/query-state";
import { PageHeader } from "@/components/layout/page-header";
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
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { adminErrorMessage, rolesApi } from "@/lib/api/admin";
import { formatNumber } from "@/lib/format";
import { useAuthStore } from "@/stores/auth-store";

/** /roles/edit/ (new role) and /roles/edit/?id=… (existing role). */
export function RoleEditor() {
  const id = useSearchParams().get("id");
  const router = useRouter();
  const queryClient = useQueryClient();
  const permissions = useAuthStore((s) => s.permissions);
  const canManage = permissions.has("roles:manage");
  const [deleteOpen, setDeleteOpen] = useState(false);

  const role = useQuery({
    queryKey: ["role", id],
    queryFn: () => rolesApi.get(id!),
    enabled: Boolean(id),
  });

  const remove = useMutation({
    mutationFn: () => rolesApi.remove(id!),
    meta: { silent: true },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["roles"] });
      toast.success("Role deleted");
      router.replace("/roles");
    },
    onError: (e) => {
      toast.error(adminErrorMessage(e));
      setDeleteOpen(false);
    },
  });

  const back = (
    <Button asChild variant="ghost">
      <Link href="/roles">
        <ArrowLeft /> Roles
      </Link>
    </Button>
  );

  if (!id) {
    if (!canManage) {
      return <QueryError error={new Error("You don't have permission to create roles.")} />;
    }
    return (
      <>
        <PageHeader
          title="New role"
          description="A custom set of permissions for a kind of staff member."
          actions={back}
        />
        <RoleForm />
      </>
    );
  }

  if (role.isError) return <QueryError error={role.error} onRetry={() => void role.refetch()} />;
  if (role.isPending) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-10 w-72" />
        <Skeleton className="h-56" />
        <Skeleton className="h-96" />
      </div>
    );
  }

  const r = role.data;
  return (
    <>
      <PageHeader
        title={r.displayName}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <span className="font-mono">{r.name}</span>
            <Badge variant={r.isSystem ? "secondary" : "outline"}>
              {r.isSystem ? "System role" : "Custom role"}
            </Badge>
            <span>
              {formatNumber(r.userCount)} {r.userCount === 1 ? "user" : "users"}
            </span>
          </span>
        }
        actions={
          <>
            {back}
            {permissions.has("users:view") && r.userCount > 0 && (
              <Button asChild variant="outline">
                <Link href={`/users/?role=${r.id}`}>
                  <Users /> View users
                </Link>
              </Button>
            )}
            {canManage && !r.isSystem && (
              <Button
                variant="outline"
                onClick={() => setDeleteOpen(true)}
                disabled={r.userCount > 0}
                title={r.userCount > 0 ? "Reassign its users before deleting" : undefined}
              >
                <Trash2 /> Delete
              </Button>
            )}
          </>
        }
      />
      <RoleForm key={`${r.id}-${r.updatedAt}`} role={r} />

      <AlertDialog open={deleteOpen} onOpenChange={(o) => !remove.isPending && setDeleteOpen(o)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete the {r.displayName} role?</AlertDialogTitle>
            <AlertDialogDescription>
              The role and its permission set are removed. This can&apos;t be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep role</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={remove.isPending}
              onClick={(e) => {
                e.preventDefault();
                remove.mutate();
              }}
            >
              Delete role
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
