"use client";

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Eye, Pencil, Plus, ShieldCheck, Trash2, Users } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { RowActions } from "@/components/admin/row-actions";
import { DataPagination } from "@/components/data/data-pagination";
import { DataTable } from "@/components/data/data-table";
import { EmptyState, QueryError } from "@/components/data/query-state";
import { SearchInput } from "@/components/data/search-input";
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
import { Card } from "@/components/ui/card";
import { DropdownMenuItem, DropdownMenuSeparator } from "@/components/ui/dropdown-menu";
import { useUrlState } from "@/hooks/use-url-state";
import { ADMIN_ROLE, adminErrorMessage, type Role, rolesApi } from "@/lib/api/admin";
import { formatNumber } from "@/lib/format";
import { useAuthStore } from "@/stores/auth-store";

export function RolesView() {
  const router = useRouter();
  const url = useUrlState();
  const queryClient = useQueryClient();
  const canManage = useAuthStore((s) => s.permissions.has("roles:manage"));
  const canViewUsers = useAuthStore((s) => s.permissions.has("users:view"));
  const myRoleId = useAuthStore((s) => s.user?.role.id);
  const [deleting, setDeleting] = useState<Role | null>(null);

  const search = url.get("q") ?? "";
  const query = { page: url.page, limit: 50, search: search || undefined, sortOrder: "asc" };
  const roles = useQuery({
    queryKey: ["roles", "list", query],
    queryFn: () => rolesApi.list(query),
    placeholderData: keepPreviousData,
  });

  const remove = useMutation({
    mutationFn: (r: Role) => rolesApi.remove(r.id),
    meta: { silent: true },
    onSuccess: (_d, r) => {
      void queryClient.invalidateQueries({ queryKey: ["roles"] });
      toast.success(`${r.displayName} deleted`);
      setDeleting(null);
    },
    onError: (e) => {
      toast.error(adminErrorMessage(e));
      setDeleting(null);
    },
  });

  const open = (r: Role) => router.push(`/roles/edit/?id=${r.id}`);

  return (
    <>
      <PageHeader
        title="Roles"
        description="What each kind of staff member is allowed to see and do."
        actions={
          canManage && (
            <Button asChild>
              <Link href="/roles/edit/">
                <Plus /> New role
              </Link>
            </Button>
          )
        }
      />

      <SearchInput
        value={search}
        onChange={(q) => url.set({ q })}
        placeholder="Role name"
        label="Search roles"
      />

      <Card className="gap-0 py-0">
        {roles.isError ? (
          <QueryError error={roles.error} onRetry={() => void roles.refetch()} />
        ) : (
          <>
            <DataTable<Role>
              inset
              caption="Roles"
              loading={roles.isPending}
              rows={roles.data?.items}
              rowKey={(r) => r.id}
              onRowClick={open}
              empty={
                <EmptyState
                  icon={<ShieldCheck />}
                  title="No roles found"
                  description={search ? "Try a different search." : undefined}
                />
              }
              columns={[
                {
                  key: "name",
                  header: "Role",
                  cell: (r) => (
                    <div className="min-w-0">
                      <p className="flex items-center gap-1.5 font-medium">
                        {r.displayName}
                        {r.id === myRoleId && (
                          <Badge variant="secondary" className="font-normal">
                            Your role
                          </Badge>
                        )}
                      </p>
                      <p className="font-mono text-xs text-muted-foreground">{r.name}</p>
                    </div>
                  ),
                },
                {
                  key: "description",
                  header: "Description",
                  cell: (r) => (
                    <span className="line-clamp-2 max-w-md text-muted-foreground">
                      {r.description ?? "—"}
                    </span>
                  ),
                  hideBelow: "lg",
                },
                {
                  key: "type",
                  header: "Type",
                  cell: (r) => (
                    <Badge variant={r.isSystem ? "secondary" : "outline"}>
                      {r.isSystem ? "System" : "Custom"}
                    </Badge>
                  ),
                  hideBelow: "sm",
                },
                {
                  key: "permissions",
                  header: "Permissions",
                  align: "right",
                  cell: (r) => (r.name === ADMIN_ROLE ? "All" : formatNumber(r.permissions.length)),
                  hideBelow: "md",
                },
                {
                  key: "users",
                  header: "Users",
                  align: "right",
                  cell: (r) => formatNumber(r.userCount),
                },
                {
                  key: "actions",
                  header: <span className="sr-only">Actions</span>,
                  align: "right",
                  cell: (r) => (
                    <RowActions label={`Actions for ${r.displayName}`}>
                      <DropdownMenuItem onClick={() => open(r)}>
                        {canManage ? <Pencil /> : <Eye />} {canManage ? "Edit" : "View"}
                      </DropdownMenuItem>
                      {canViewUsers && (
                        <DropdownMenuItem asChild>
                          <Link href={`/users/?role=${r.id}`}>
                            <Users /> View users
                          </Link>
                        </DropdownMenuItem>
                      )}
                      {canManage && !r.isSystem && (
                        <>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem
                            variant="destructive"
                            disabled={r.userCount > 0}
                            onClick={() => setDeleting(r)}
                          >
                            <Trash2 /> {r.userCount > 0 ? "Delete (has users)" : "Delete"}
                          </DropdownMenuItem>
                        </>
                      )}
                    </RowActions>
                  ),
                },
              ]}
            />
            <DataPagination pagination={roles.data?.pagination} onPageChange={url.setPage} />
          </>
        )}
      </Card>

      <AlertDialog
        open={deleting !== null}
        onOpenChange={(o) => !o && !remove.isPending && setDeleting(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete the {deleting?.displayName} role?</AlertDialogTitle>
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
                if (deleting) remove.mutate(deleting);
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
