"use client";

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDownUp, Banknote, Lock, Pencil, Plus, Power, Printer } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { CloseShiftDialog, CashMovementDialog } from "@/components/cash/shift-dialogs";
import { RegisterDialog } from "@/components/cash/register-dialog";
import { ShiftReportView } from "@/components/cash/shift-report-view";
import { DataPagination } from "@/components/data/data-pagination";
import { DataTable } from "@/components/data/data-table";
import { EmptyState, QueryError } from "@/components/data/query-state";
import { StatusBadge } from "@/components/data/status-badge";
import { PageHeader } from "@/components/layout/page-header";
import { OpenShiftDialog } from "@/components/pos/open-shift-dialog";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useActiveBranch } from "@/hooks/use-active-branch";
import { useUrlState } from "@/hooks/use-url-state";
import { errorMessage } from "@/lib/api/client";
import { cashApi, type ShiftSummary } from "@/lib/api/cash";
import { type CashRegister, posApi } from "@/lib/api/pos";
import { formatDateTime, formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useAuthStore } from "@/stores/auth-store";

export function CashShiftsView() {
  const url = useUrlState();
  const permissions = useAuthStore((s) => s.permissions);
  const canOperate =
    permissions.has("cash_shifts:operate") || permissions.has("cash_shifts:manage");
  const canViewRegisters = permissions.has("cash_registers:view");
  const tab = url.get("tab") ?? (canOperate ? "mine" : "history");

  return (
    <>
      <PageHeader
        title="Cash shifts"
        description="Open and close tills, count the drawer, and review past shifts."
      />
      <Tabs value={tab} onValueChange={(v) => url.set({ tab: v })} className="gap-4">
        <TabsList>
          {canOperate && <TabsTrigger value="mine">My shift</TabsTrigger>}
          <TabsTrigger value="history">History</TabsTrigger>
          {canViewRegisters && <TabsTrigger value="registers">Registers</TabsTrigger>}
        </TabsList>
        {canOperate && (
          <TabsContent value="mine">
            <MyShift />
          </TabsContent>
        )}
        <TabsContent value="history">
          <ShiftHistory />
        </TabsContent>
        {canViewRegisters && (
          <TabsContent value="registers">
            <Registers />
          </TabsContent>
        )}
      </Tabs>
    </>
  );
}

// ---------------------------------------------------------------------------
function MyShift() {
  const { branchId } = useActiveBranch();
  const [openDialog, setOpenDialog] = useState(false);
  const [movement, setMovement] = useState(false);
  const [closing, setClosing] = useState(false);
  const [closedId, setClosedId] = useState<string | null>(null);
  const current = useQuery({
    queryKey: ["cash-shifts", "current"],
    queryFn: posApi.currentShift,
    refetchInterval: 60_000,
  });

  if (current.isError)
    return <QueryError error={current.error} onRetry={() => void current.refetch()} />;
  if (current.isPending) return <Skeleton className="h-96 w-full" />;

  const shift = current.data;
  if (!shift) {
    return (
      <Card>
        <EmptyState
          icon={<Banknote />}
          title="You have no open shift"
          description="Open a shift and count the float before taking cash at the till."
          action={
            branchId ? (
              <Button onClick={() => setOpenDialog(true)}>
                <Banknote /> Open shift
              </Button>
            ) : (
              <p className="text-sm text-muted-foreground">Choose a branch in the sidebar first.</p>
            )
          }
        />
        {branchId && (
          <OpenShiftDialog open={openDialog} onOpenChange={setOpenDialog} branchId={branchId} />
        )}
        <ShiftSheet shiftId={closedId} onClose={() => setClosedId(null)} />
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Shift {shift.shiftNumber}</CardTitle>
        <CardDescription>Live figures for your open shift (X report).</CardDescription>
        <CardAction className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => setMovement(true)}>
            <ArrowDownUp /> Cash in / out
          </Button>
          <Button onClick={() => setClosing(true)}>
            <Lock /> Close shift
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent>
        <ShiftReportView report={shift} />
      </CardContent>
      <CashMovementDialog shift={shift} open={movement} onOpenChange={setMovement} />
      <CloseShiftDialog
        shift={shift}
        open={closing}
        onOpenChange={setClosing}
        onClosed={(r) => setClosedId(r.id)}
      />
    </Card>
  );
}

// ---------------------------------------------------------------------------
function ShiftHistory() {
  const url = useUrlState();
  const { branchId } = useActiveBranch();
  const [selected, setSelected] = useState<string | null>(null);
  const status = url.get("status") ?? "all";
  const query = {
    page: url.page,
    branchId,
    status: status === "all" ? undefined : (status as "OPEN" | "CLOSED"),
  };
  const shifts = useQuery({
    queryKey: ["cash-shifts", "list", query],
    queryFn: () => cashApi.shifts(query),
    placeholderData: keepPreviousData,
  });

  return (
    <div className="space-y-3">
      <Select value={status} onValueChange={(v) => url.set({ status: v === "all" ? null : v })}>
        <SelectTrigger className="w-44" aria-label="Status">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="all">All shifts</SelectItem>
          <SelectItem value="OPEN">Open</SelectItem>
          <SelectItem value="CLOSED">Closed</SelectItem>
        </SelectContent>
      </Select>
      <Card className="gap-0 py-0">
        {shifts.isError ? (
          <QueryError error={shifts.error} onRetry={() => void shifts.refetch()} />
        ) : (
          <>
            <DataTable<ShiftSummary>
              inset
              caption="Cash shifts"
              loading={shifts.isPending}
              rows={shifts.data?.items}
              rowKey={(s) => s.id}
              onRowClick={(s) => setSelected(s.id)}
              empty={<EmptyState title="No shifts yet" />}
              columns={[
                {
                  key: "number",
                  header: "Shift",
                  cell: (s) => <span className="font-mono text-xs">{s.shiftNumber}</span>,
                },
                {
                  key: "register",
                  header: "Register",
                  cell: (s) => s.register.name,
                  hideBelow: "sm",
                },
                { key: "cashier", header: "Cashier", cell: (s) => s.cashier.name, hideBelow: "md" },
                { key: "opened", header: "Opened", cell: (s) => formatDateTime(s.openedAt) },
                { key: "status", header: "Status", cell: (s) => <StatusBadge status={s.status} /> },
                {
                  key: "expected",
                  header: "Expected",
                  align: "right",
                  cell: (s) => (s.expectedCash ? formatMoney(s.expectedCash) : "—"),
                  hideBelow: "lg",
                },
                {
                  key: "difference",
                  header: "Difference",
                  align: "right",
                  cell: (s) =>
                    s.difference === null ? (
                      "—"
                    ) : (
                      <span
                        className={cn(
                          "font-medium",
                          Number(s.difference) < 0 && "text-destructive",
                          Number(s.difference) > 0 && "text-amber-700 dark:text-amber-400",
                        )}
                      >
                        {formatMoney(s.difference)}
                      </span>
                    ),
                },
              ]}
            />
            <DataPagination pagination={shifts.data?.pagination} onPageChange={url.setPage} />
          </>
        )}
      </Card>
      <ShiftSheet shiftId={selected} onClose={() => setSelected(null)} />
    </div>
  );
}

function ShiftSheet({ shiftId, onClose }: { shiftId: string | null; onClose: () => void }) {
  const report = useQuery({
    queryKey: ["cash-shift", shiftId],
    queryFn: () => cashApi.report(shiftId!),
    enabled: Boolean(shiftId),
  });
  return (
    <Sheet open={Boolean(shiftId)} onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-lg">
        <SheetHeader>
          <SheetTitle>Shift report</SheetTitle>
          <SheetDescription>Cash, takings and drawer activity for the shift.</SheetDescription>
        </SheetHeader>
        <div className="px-4">
          {report.isError ? (
            <QueryError error={report.error} onRetry={() => void report.refetch()} />
          ) : report.data ? (
            <div className="print-area">
              <ShiftReportView report={report.data} />
            </div>
          ) : (
            <Skeleton className="h-96 w-full" />
          )}
        </div>
        <SheetFooter>
          <Button variant="outline" onClick={() => window.print()} disabled={!report.data}>
            <Printer /> Print report
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}

// ---------------------------------------------------------------------------
function Registers() {
  const queryClient = useQueryClient();
  const { branchId } = useActiveBranch();
  const canManage = useAuthStore((s) => s.permissions.has("cash_registers:manage"));
  const [editing, setEditing] = useState<CashRegister | null>(null);
  const [creating, setCreating] = useState(false);
  const registers = useQuery({
    queryKey: ["cash-registers", "all", branchId],
    queryFn: () => cashApi.registers(branchId),
  });
  const toggle = useMutation({
    mutationFn: (r: CashRegister) => cashApi.updateRegister(r.id, { isActive: !r.isActive }),
    onSuccess: (r) => {
      void queryClient.invalidateQueries({ queryKey: ["cash-registers"] });
      toast.success(`${r.name} ${r.isActive ? "activated" : "deactivated"}`);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  return (
    <Card className="gap-0 pb-0">
      <CardHeader className="pb-4">
        <CardTitle>Registers</CardTitle>
        <CardDescription>Tills in {branchId ? "this branch" : "all branches"}.</CardDescription>
        {canManage && branchId && (
          <CardAction>
            <Button onClick={() => setCreating(true)}>
              <Plus /> Add register
            </Button>
          </CardAction>
        )}
      </CardHeader>
      {registers.isError ? (
        <QueryError error={registers.error} onRetry={() => void registers.refetch()} />
      ) : (
        <DataTable<CashRegister>
          inset
          caption="Registers"
          loading={registers.isPending}
          rows={registers.data?.items}
          rowKey={(r) => r.id}
          empty={
            <EmptyState
              title="No registers yet"
              description={canManage ? "Add a register to start taking cash." : undefined}
            />
          }
          columns={[
            {
              key: "code",
              header: "Code",
              cell: (r) => <span className="font-mono text-xs">{r.code}</span>,
            },
            {
              key: "name",
              header: "Name",
              cell: (r) => <span className="font-medium">{r.name}</span>,
            },
            { key: "branch", header: "Branch", cell: (r) => r.branch.name, hideBelow: "md" },
            {
              key: "shift",
              header: "Current shift",
              cell: (r) =>
                r.openShift
                  ? `${r.openShift.cashier.name} · since ${formatDateTime(r.openShift.openedAt)}`
                  : "—",
              hideBelow: "sm",
            },
            {
              key: "status",
              header: "Status",
              cell: (r) => <StatusBadge status={r.isActive ? "ACTIVE" : "INACTIVE"} />,
            },
            ...(canManage
              ? [
                  {
                    key: "actions",
                    header: <span className="sr-only">Actions</span>,
                    align: "right" as const,
                    cell: (r: CashRegister) => (
                      <div className="flex justify-end gap-1">
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label={`Edit ${r.name}`}
                          onClick={() => setEditing(r)}
                        >
                          <Pencil />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label={r.isActive ? `Deactivate ${r.name}` : `Activate ${r.name}`}
                          disabled={toggle.isPending || Boolean(r.openShift)}
                          onClick={() => toggle.mutate(r)}
                        >
                          <Power />
                        </Button>
                      </div>
                    ),
                  },
                ]
              : []),
          ]}
        />
      )}
      {branchId && (
        <RegisterDialog
          open={creating || Boolean(editing)}
          onOpenChange={(o) => {
            if (!o) {
              setCreating(false);
              setEditing(null);
            }
          }}
          branchId={branchId}
          register={editing}
        />
      )}
    </Card>
  );
}
