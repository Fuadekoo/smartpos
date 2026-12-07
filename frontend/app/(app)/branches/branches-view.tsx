"use client";

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Building2, Pencil, Plus, Power, PowerOff } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { BranchDialog } from "@/components/admin/branch-dialog";
import { RowActions } from "@/components/admin/row-actions";
import { DataPagination } from "@/components/data/data-pagination";
import { DataTable } from "@/components/data/data-table";
import { EmptyState, QueryError } from "@/components/data/query-state";
import { SearchInput } from "@/components/data/search-input";
import { StatusBadge } from "@/components/data/status-badge";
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
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useUrlState } from "@/hooks/use-url-state";
import { adminErrorMessage, type Branch, branchesApi } from "@/lib/api/admin";
import { formatNumber } from "@/lib/format";
import { usePermission } from "@/stores/auth-store";

const STATUSES = [
  { value: "all", label: "All statuses" },
  { value: "true", label: "Active" },
  { value: "false", label: "Inactive" },
];

export function BranchesView() {
  const url = useUrlState();
  const queryClient = useQueryClient();
  const canManage = usePermission("branches:manage");
  const [editing, setEditing] = useState<Branch | null>(null);
  const [creating, setCreating] = useState(false);
  const [deactivating, setDeactivating] = useState<Branch | null>(null);

  const search = url.get("q") ?? "";
  const status = url.get("active") ?? "all";
  const query = {
    page: url.page,
    search: search || undefined,
    isActive: status === "all" ? undefined : status,
    sortBy: "name",
    sortOrder: "asc",
  };
  const branches = useQuery({
    queryKey: ["branches", "list", query],
    queryFn: () => branchesApi.list(query),
    placeholderData: keepPreviousData,
  });

  const toggle = useMutation({
    mutationFn: (b: Branch) =>
      b.isActive ? branchesApi.deactivate(b.id) : branchesApi.activate(b.id),
    meta: { silent: true },
    onSuccess: (b) => {
      void queryClient.invalidateQueries({ queryKey: ["branches"] });
      toast.success(`${b.name} ${b.isActive ? "activated" : "deactivated"}`);
      setDeactivating(null);
    },
    onError: (e) => {
      toast.error(adminErrorMessage(e));
      setDeactivating(null);
    },
  });

  return (
    <>
      <PageHeader
        title="Branches"
        description="Store locations. Each branch keeps its own stock, tills and sales."
        actions={
          canManage && (
            <Button onClick={() => setCreating(true)}>
              <Plus /> Add branch
            </Button>
          )
        }
      />

      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        <SearchInput
          value={search}
          onChange={(q) => url.set({ q })}
          placeholder="Name, code or city"
          label="Search branches"
        />
        <Select value={status} onValueChange={(v) => url.set({ active: v === "all" ? null : v })}>
          <SelectTrigger className="sm:w-44" aria-label="Status">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {STATUSES.map((s) => (
              <SelectItem key={s.value} value={s.value}>
                {s.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <Card className="gap-0 py-0">
        {branches.isError ? (
          <QueryError error={branches.error} onRetry={() => void branches.refetch()} />
        ) : (
          <>
            <DataTable<Branch>
              inset
              caption="Branches"
              loading={branches.isPending}
              rows={branches.data?.items}
              rowKey={(b) => b.id}
              onRowClick={canManage ? setEditing : undefined}
              empty={
                <EmptyState
                  icon={<Building2 />}
                  title="No branches found"
                  description={
                    search || status !== "all" ? "Try a different search or filter." : undefined
                  }
                />
              }
              columns={[
                {
                  key: "code",
                  header: "Code",
                  cell: (b) => <span className="font-mono text-xs">{b.code}</span>,
                },
                {
                  key: "name",
                  header: "Name",
                  cell: (b) => (
                    <div className="min-w-0">
                      <p className="font-medium">{b.name}</p>
                      {b.address && (
                        <p className="truncate text-xs text-muted-foreground">{b.address}</p>
                      )}
                    </div>
                  ),
                },
                {
                  key: "city",
                  header: "City",
                  cell: (b) => [b.city, b.region].filter(Boolean).join(", ") || "—",
                  hideBelow: "md",
                },
                {
                  key: "phone",
                  header: "Phone",
                  cell: (b) => b.phone ?? "—",
                  hideBelow: "lg",
                },
                {
                  key: "manager",
                  header: "Manager",
                  cell: (b) =>
                    b.manager?.fullName ?? <span className="text-muted-foreground">—</span>,
                  hideBelow: "lg",
                },
                {
                  key: "users",
                  header: "Users",
                  align: "right",
                  cell: (b) => formatNumber(b.userCount),
                  hideBelow: "sm",
                },
                {
                  key: "status",
                  header: "Status",
                  cell: (b) => <StatusBadge status={b.isActive ? "ACTIVE" : "INACTIVE"} />,
                },
                ...(canManage
                  ? [
                      {
                        key: "actions",
                        header: <span className="sr-only">Actions</span>,
                        align: "right" as const,
                        cell: (b: Branch) => (
                          <RowActions label={`Actions for ${b.name}`}>
                            <DropdownMenuItem onClick={() => setEditing(b)}>
                              <Pencil /> Edit
                            </DropdownMenuItem>
                            {b.isActive ? (
                              <DropdownMenuItem
                                variant="destructive"
                                onClick={() => setDeactivating(b)}
                              >
                                <PowerOff /> Deactivate
                              </DropdownMenuItem>
                            ) : (
                              <DropdownMenuItem onClick={() => toggle.mutate(b)}>
                                <Power /> Activate
                              </DropdownMenuItem>
                            )}
                          </RowActions>
                        ),
                      },
                    ]
                  : []),
              ]}
            />
            <DataPagination pagination={branches.data?.pagination} onPageChange={url.setPage} />
          </>
        )}
      </Card>

      {canManage && (
        <BranchDialog
          open={creating || editing !== null}
          branch={editing}
          onOpenChange={(o) => {
            if (!o) {
              setCreating(false);
              setEditing(null);
            }
          }}
        />
      )}

      <AlertDialog
        open={deactivating !== null}
        onOpenChange={(o) => !o && !toggle.isPending && setDeactivating(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Deactivate {deactivating?.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              The branch disappears from branch pickers and no new sales, purchases or transfers can
              use it. Its stock and history are kept, and you can activate it again later.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep active</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={toggle.isPending}
              onClick={(e) => {
                e.preventDefault();
                if (deactivating) toggle.mutate(deactivating);
              }}
            >
              Deactivate
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
