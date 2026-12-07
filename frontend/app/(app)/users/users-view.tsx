"use client";

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { KeyRound, Pencil, Plus, Power, PowerOff, Users } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { useRoleOptions } from "@/components/admin/admin-options";
import { ResetPasswordDialog } from "@/components/admin/reset-password-dialog";
import { RowActions } from "@/components/admin/row-actions";
import { UserFormSheet } from "@/components/admin/user-form-sheet";
import { DataPagination } from "@/components/data/data-pagination";
import { DataTable } from "@/components/data/data-table";
import { EmptyState, QueryError } from "@/components/data/query-state";
import { SearchInput } from "@/components/data/search-input";
import { StatusBadge } from "@/components/data/status-badge";
import { PageHeader } from "@/components/layout/page-header";
import { initials } from "@/components/layout/user-menu";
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
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { DropdownMenuItem, DropdownMenuSeparator } from "@/components/ui/dropdown-menu";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useActiveBranch } from "@/hooks/use-active-branch";
import { useUrlState } from "@/hooks/use-url-state";
import { ADMIN_ROLE, type AdminUser, adminErrorMessage, usersApi } from "@/lib/api/admin";
import { formatDateTime } from "@/lib/format";
import { useAuthStore } from "@/stores/auth-store";

const ALL = "all";

export function UsersView() {
  const url = useUrlState();
  const queryClient = useQueryClient();
  const me = useAuthStore((s) => s.user);
  const permissions = useAuthStore((s) => s.permissions);
  const isAdmin = me?.role.name === ADMIN_ROLE;
  const can = {
    create: permissions.has("users:create"),
    update: permissions.has("users:update"),
    deactivate: permissions.has("users:deactivate"),
    resetPassword: permissions.has("users:reset_password"),
  };
  const { roles, canView: canViewRoles } = useRoleOptions();
  const { branches } = useActiveBranch();

  const [sheetUser, setSheetUser] = useState<AdminUser | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [resetting, setResetting] = useState<AdminUser | null>(null);
  const [deactivating, setDeactivating] = useState<AdminUser | null>(null);

  const search = url.get("q") ?? "";
  const roleId = url.get("role") ?? ALL;
  const branchId = url.get("branch") ?? ALL;
  const status = url.get("active") ?? ALL;
  const query = {
    page: url.page,
    search: search || undefined,
    roleId: roleId === ALL ? undefined : roleId,
    branchId: branchId === ALL ? undefined : branchId,
    isActive: status === ALL ? undefined : status,
    sortBy: "firstName",
    sortOrder: "asc",
  };
  const users = useQuery({
    queryKey: ["users", "list", query],
    queryFn: () => usersApi.list(query),
    placeholderData: keepPreviousData,
  });

  const toggle = useMutation({
    mutationFn: (u: AdminUser) =>
      u.isActive ? usersApi.deactivate(u.id) : usersApi.activate(u.id),
    meta: { silent: true },
    onSuccess: (u) => {
      void queryClient.invalidateQueries({ queryKey: ["users"] });
      void queryClient.invalidateQueries({ queryKey: ["roles"] });
      void queryClient.invalidateQueries({ queryKey: ["branches"] });
      toast.success(u.isActive ? `${u.fullName} can sign in again` : `${u.fullName} deactivated`, {
        description: u.isActive ? undefined : "Their sessions were signed out.",
      });
      setDeactivating(null);
    },
    onError: (e) => {
      toast.error(adminErrorMessage(e));
      setDeactivating(null);
    },
  });

  /** What the signed-in user may do to `u` (backend rules mirrored to hide dead ends). */
  function allowed(u: AdminUser) {
    const self = u.id === me?.id;
    const manageable = isAdmin || u.role.name !== ADMIN_ROLE;
    return {
      edit: can.update && manageable,
      reset: can.resetPassword && manageable && !self,
      toggle: can.deactivate && manageable && !self,
    };
  }

  function openSheet(u: AdminUser | null) {
    setSheetUser(u);
    setSheetOpen(true);
  }

  const filtered = search || roleId !== ALL || branchId !== ALL || status !== ALL;

  return (
    <>
      <PageHeader
        title="Users"
        description="Staff sign-ins, their roles and the branches they work in."
        actions={
          can.create && (
            <Button onClick={() => openSheet(null)}>
              <Plus /> Add user
            </Button>
          )
        }
      />

      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        <SearchInput
          value={search}
          onChange={(q) => url.set({ q })}
          placeholder="Name, email or username"
          label="Search users"
        />
        {canViewRoles && (
          <Select value={roleId} onValueChange={(v) => url.set({ role: v === ALL ? null : v })}>
            <SelectTrigger className="sm:w-44" aria-label="Role">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All roles</SelectItem>
              {roles.map((r) => (
                <SelectItem key={r.id} value={r.id}>
                  {r.displayName}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        {branches.length > 1 && (
          <Select value={branchId} onValueChange={(v) => url.set({ branch: v === ALL ? null : v })}>
            <SelectTrigger className="sm:w-44" aria-label="Branch">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All branches</SelectItem>
              {branches.map((b) => (
                <SelectItem key={b.id} value={b.id}>
                  {b.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        <Select value={status} onValueChange={(v) => url.set({ active: v === ALL ? null : v })}>
          <SelectTrigger className="sm:w-40" aria-label="Status">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>All statuses</SelectItem>
            <SelectItem value="true">Active</SelectItem>
            <SelectItem value="false">Inactive</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <Card className="gap-0 py-0">
        {users.isError ? (
          <QueryError error={users.error} onRetry={() => void users.refetch()} />
        ) : (
          <>
            <DataTable<AdminUser>
              inset
              caption="Users"
              loading={users.isPending}
              rows={users.data?.items}
              rowKey={(u) => u.id}
              onRowClick={can.update ? (u) => allowed(u).edit && openSheet(u) : undefined}
              empty={
                <EmptyState
                  icon={<Users />}
                  title="No users found"
                  description={filtered ? "Try a different search or filter." : undefined}
                />
              }
              columns={[
                {
                  key: "name",
                  header: "User",
                  cell: (u) => (
                    <div className="flex min-w-0 items-center gap-3">
                      <span className="relative shrink-0">
                        <Avatar className="size-8 rounded-lg">
                          <AvatarFallback className="rounded-lg bg-primary/10 text-xs text-primary">
                            {initials(u.firstName, u.lastName)}
                          </AvatarFallback>
                        </Avatar>
                        {u.isOnline && (
                          <span
                            className="absolute -right-0.5 -bottom-0.5 size-3 rounded-full border-2 border-background bg-emerald-500"
                            title="Online now"
                          />
                        )}
                      </span>
                      <div className="min-w-0">
                        <p className="flex items-center gap-1.5 truncate font-medium">
                          {u.fullName}
                          {u.id === me?.id && (
                            <Badge variant="secondary" className="font-normal">
                              You
                            </Badge>
                          )}
                        </p>
                        <p className="truncate text-xs text-muted-foreground">{u.email}</p>
                      </div>
                    </div>
                  ),
                },
                {
                  key: "username",
                  header: "Username",
                  cell: (u) => u.username ?? <span className="text-muted-foreground">—</span>,
                  hideBelow: "lg",
                },
                {
                  key: "role",
                  header: "Role",
                  cell: (u) => <Badge variant="outline">{u.role.displayName}</Badge>,
                  hideBelow: "sm",
                },
                {
                  key: "branches",
                  header: "Branches",
                  cell: (u) => <BranchList user={u} />,
                  hideBelow: "md",
                },
                {
                  key: "lastLogin",
                  header: "Last sign-in",
                  cell: (u) => <PresenceCell user={u} />,
                  hideBelow: "md",
                },
                {
                  key: "status",
                  header: "Status",
                  cell: (u) => <StatusBadge status={u.isActive ? "ACTIVE" : "INACTIVE"} />,
                },
                {
                  key: "actions",
                  header: <span className="sr-only">Actions</span>,
                  align: "right",
                  cell: (u) => {
                    const a = allowed(u);
                    if (!a.edit && !a.reset && !a.toggle) return null;
                    return (
                      <RowActions label={`Actions for ${u.fullName}`}>
                        {a.edit && (
                          <DropdownMenuItem onClick={() => openSheet(u)}>
                            <Pencil /> Edit
                          </DropdownMenuItem>
                        )}
                        {a.reset && (
                          <DropdownMenuItem onClick={() => setResetting(u)}>
                            <KeyRound /> Reset password
                          </DropdownMenuItem>
                        )}
                        {a.toggle && (
                          <>
                            {(a.edit || a.reset) && <DropdownMenuSeparator />}
                            {u.isActive ? (
                              <DropdownMenuItem
                                variant="destructive"
                                onClick={() => setDeactivating(u)}
                              >
                                <PowerOff /> Deactivate
                              </DropdownMenuItem>
                            ) : (
                              <DropdownMenuItem onClick={() => toggle.mutate(u)}>
                                <Power /> Activate
                              </DropdownMenuItem>
                            )}
                          </>
                        )}
                      </RowActions>
                    );
                  },
                },
              ]}
            />
            <DataPagination pagination={users.data?.pagination} onPageChange={url.setPage} />
          </>
        )}
      </Card>

      {(can.create || can.update) && (
        <UserFormSheet
          key={sheetUser?.id ?? "new"}
          open={sheetOpen}
          user={sheetUser}
          onOpenChange={setSheetOpen}
        />
      )}
      {can.resetPassword && (
        <ResetPasswordDialog user={resetting} onOpenChange={(o) => !o && setResetting(null)} />
      )}

      <AlertDialog
        open={deactivating !== null}
        onOpenChange={(o) => !o && !toggle.isPending && setDeactivating(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Deactivate {deactivating?.fullName}?</AlertDialogTitle>
            <AlertDialogDescription>
              They&apos;re signed out on every device and can&apos;t sign in until reactivated.
              Their sales and history are kept.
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

function BranchList({ user }: { user: AdminUser }) {
  if (user.hasAllBranchAccess) return <Badge variant="secondary">All branches</Badge>;
  if (!user.branches.length) return <span className="text-muted-foreground">None</span>;
  const shown = user.branches.slice(0, 2);
  const more = user.branches.length - shown.length;
  return (
    <div className="flex flex-wrap gap-1">
      {shown.map((b) => (
        <Badge key={b.id} variant="outline" className="font-normal">
          {b.name}
        </Badge>
      ))}
      {more > 0 && (
        <Badge
          variant="outline"
          className="font-normal"
          title={user.branches
            .slice(2)
            .map((b) => b.name)
            .join(", ")}
        >
          +{more}
        </Badge>
      )}
    </div>
  );
}

/** "Online now" (live via real-time updates), otherwise the last sign-in and last seen time. */
function PresenceCell({ user }: { user: AdminUser }) {
  if (user.isOnline) {
    return (
      <span className="inline-flex items-center gap-1.5 text-sm font-medium text-emerald-700 dark:text-emerald-400">
        <span className="relative flex size-2">
          <span className="absolute inline-flex size-full animate-ping rounded-full bg-emerald-500 opacity-60 motion-reduce:hidden" />
          <span className="relative inline-flex size-2 rounded-full bg-emerald-500" />
        </span>
        Online now
      </span>
    );
  }
  if (!user.lastLoginAt) return <span className="text-muted-foreground">Never signed in</span>;
  return (
    <div className="text-sm">
      <p>{formatDateTime(user.lastLoginAt)}</p>
      {user.lastSeenAt && (
        <p className="text-xs text-muted-foreground">Last seen {formatDateTime(user.lastSeenAt)}</p>
      )}
    </div>
  );
}
