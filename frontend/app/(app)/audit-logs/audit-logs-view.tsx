"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { FileClock, X } from "lucide-react";
import { useState } from "react";
import { useUserOptions } from "@/components/admin/admin-options";
import { AuditLogSheet } from "@/components/admin/audit-log-sheet";
import { DataPagination } from "@/components/data/data-pagination";
import { DataTable } from "@/components/data/data-table";
import { DateRangePicker } from "@/components/data/date-range-picker";
import { EmptyState, QueryError } from "@/components/data/query-state";
import { PageHeader } from "@/components/layout/page-header";
import {
  AuditActionBadge,
  AuditActionDot,
  isFailureAction,
} from "@/components/admin/audit-action-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useActiveBranch } from "@/hooks/use-active-branch";
import { useUrlState } from "@/hooks/use-url-state";
import { AUDIT_ENTITY_TYPES, type AuditLog, auditLogsApi, entityLabel } from "@/lib/api/admin";
import { businessDayBounds, businessToday, presetRange } from "@/lib/dates";
import { formatDateTime, humanize } from "@/lib/format";

const ALL = "all";

export function AuditLogsView() {
  const url = useUrlState();
  const { branches } = useActiveBranch();
  const { users, canView: canViewUsers } = useUserOptions();
  const [selected, setSelected] = useState<AuditLog | null>(null);

  const actions = useQuery({
    queryKey: ["audit-logs", "actions"],
    queryFn: auditLogsApi.actions,
    staleTime: 5 * 60_000,
  });

  const fallback = presetRange("last30", businessToday());
  const range = { from: url.get("from") ?? fallback.from, to: url.get("to") ?? fallback.to };
  const action = url.get("action") ?? ALL;
  const entityType = url.get("entity") ?? ALL;
  const userId = url.get("user") ?? ALL;
  const branchId = url.get("branch") ?? ALL;
  const entityId = url.get("entityId");
  const requestId = url.get("request");
  // Tracing one record or request looks across all dates.
  const tracing = Boolean(entityId || requestId);

  const query = {
    page: url.page,
    limit: 25,
    // Only completed actions; failed sign-ins and blocked attempts stay out of this view.
    outcome: "success",
    action: action === ALL ? undefined : action,
    entityType: entityType === ALL ? undefined : entityType,
    userId: userId === ALL ? undefined : userId,
    branchId: branchId === ALL ? undefined : branchId,
    entityId: entityId ?? undefined,
    requestId: requestId ?? undefined,
    ...(tracing ? {} : businessDayBounds(range)),
  };
  const logs = useQuery({
    queryKey: ["audit-logs", "list", query],
    queryFn: () => auditLogsApi.list(query),
    placeholderData: keepPreviousData,
  });

  const filtered =
    action !== ALL || entityType !== ALL || userId !== ALL || branchId !== ALL || tracing;

  return (
    <>
      <PageHeader
        title="Audit log"
        description="Who changed what, and when. Entries can't be edited or deleted."
      />

      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        {!tracing && (
          <DateRangePicker
            value={range}
            onChange={(r) => url.set({ from: r.from, to: r.to })}
            className="sm:w-60"
          />
        )}
        <Select value={action} onValueChange={(v) => url.set({ action: v === ALL ? null : v })}>
          <SelectTrigger className="sm:w-52" aria-label="Action">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>All actions</SelectItem>
            {(actions.data ?? [])
              .filter((a) => !isFailureAction(a))
              .map((a) => (
                <SelectItem key={a} value={a}>
                  <AuditActionDot action={a} />
                  {humanize(a)}
                </SelectItem>
              ))}
          </SelectContent>
        </Select>
        <Select value={entityType} onValueChange={(v) => url.set({ entity: v === ALL ? null : v })}>
          <SelectTrigger className="sm:w-44" aria-label="Record type">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>All records</SelectItem>
            {AUDIT_ENTITY_TYPES.map((t) => (
              <SelectItem key={t} value={t}>
                {entityLabel(t)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {canViewUsers && (
          <Select value={userId} onValueChange={(v) => url.set({ user: v === ALL ? null : v })}>
            <SelectTrigger className="sm:w-48" aria-label="User">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All users</SelectItem>
              {users.map((u) => (
                <SelectItem key={u.id} value={u.id}>
                  {u.fullName}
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
        {filtered && (
          <Button
            variant="ghost"
            onClick={() =>
              url.set({
                action: null,
                entity: null,
                user: null,
                branch: null,
                entityId: null,
                request: null,
              })
            }
          >
            <X /> Clear filters
          </Button>
        )}
      </div>

      {tracing && (
        <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          <span>Showing every date for</span>
          {entityId && (
            <Badge variant="secondary" className="gap-1 font-normal">
              Record <span className="font-mono">{entityId}</span>
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label="Stop filtering by record"
                onClick={() => url.set({ entityId: null })}
              >
                <X />
              </Button>
            </Badge>
          )}
          {requestId && (
            <Badge variant="secondary" className="gap-1 font-normal">
              Request <span className="font-mono">{requestId}</span>
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label="Stop filtering by request"
                onClick={() => url.set({ request: null })}
              >
                <X />
              </Button>
            </Badge>
          )}
        </div>
      )}

      <Card className="gap-0 py-0">
        {logs.isError ? (
          <QueryError error={logs.error} onRetry={() => void logs.refetch()} />
        ) : (
          <>
            <DataTable<AuditLog>
              inset
              caption="Audit log entries"
              loading={logs.isPending}
              rows={logs.data?.items.filter((l) => !isFailureAction(l.action))}
              rowKey={(l) => l.id}
              onRowClick={setSelected}
              empty={
                <EmptyState
                  icon={<FileClock />}
                  title="No entries found"
                  description={
                    filtered
                      ? "Try a different date range or fewer filters."
                      : "Nothing was recorded in this period."
                  }
                />
              }
              columns={[
                {
                  key: "time",
                  header: "When",
                  cell: (l) => (
                    <span className="whitespace-nowrap">{formatDateTime(l.createdAt)}</span>
                  ),
                },
                {
                  key: "action",
                  header: "Action",
                  cell: (l) => <AuditActionBadge action={l.action} />,
                },
                {
                  key: "entity",
                  header: "Record",
                  cell: (l) => (
                    <div className="min-w-0">
                      <p>{entityLabel(l.entityType)}</p>
                      {l.entityId && (
                        <p className="max-w-40 truncate font-mono text-xs text-muted-foreground">
                          {l.entityId}
                        </p>
                      )}
                    </div>
                  ),
                  hideBelow: "sm",
                },
                {
                  key: "user",
                  header: "User",
                  cell: (l) =>
                    l.user ? (
                      <div className="min-w-0">
                        <p>{l.user.name}</p>
                        <p className="truncate text-xs text-muted-foreground">{l.user.email}</p>
                      </div>
                    ) : (
                      <span className="text-muted-foreground">System</span>
                    ),
                  hideBelow: "md",
                },
                {
                  key: "branch",
                  header: "Branch",
                  cell: (l) =>
                    l.branch ? (
                      <span className="font-mono text-xs">{l.branch.code}</span>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    ),
                  hideBelow: "lg",
                },
                {
                  key: "ip",
                  header: "IP address",
                  cell: (l) => (
                    <span className="font-mono text-xs text-muted-foreground">
                      {l.ipAddress ?? "—"}
                    </span>
                  ),
                  hideBelow: "lg",
                },
              ]}
            />
            <DataPagination pagination={logs.data?.pagination} onPageChange={url.setPage} />
          </>
        )}
      </Card>

      <AuditLogSheet
        log={selected}
        onClose={() => setSelected(null)}
        onFilterRequest={(id) => {
          setSelected(null);
          url.set({ request: id, entityId: null });
        }}
        onFilterEntity={(type, id) => {
          setSelected(null);
          url.set({ entity: type, entityId: id, request: null, action: null });
        }}
      />
    </>
  );
}
