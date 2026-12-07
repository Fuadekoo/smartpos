"use client";

import { Filter } from "lucide-react";
import type { ReactNode } from "react";
import { AuditActionBadge } from "@/components/admin/audit-action-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { type AuditLog, entityLabel } from "@/lib/api/admin";
import { formatDateTime, humanize } from "@/lib/format";
import { cn } from "@/lib/utils";

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const isEmpty = (v: unknown) =>
  v === null || v === undefined || (isObject(v) && Object.keys(v).length === 0);

function show(value: unknown): string {
  if (value === undefined) return "";
  if (value === null) return "—";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "string") return value === "" ? '""' : value;
  if (typeof value === "number") return String(value);
  return JSON.stringify(value, null, 2);
}

/** "defaultBranchId" → "Default branch id". */
const fieldLabel = (key: string) => humanize(key.replace(/([a-z0-9])([A-Z])/g, "$1_$2"));

/** Rows of a before/after comparison: every field present on either side. */
function diffRows(oldValues: unknown, newValues: unknown) {
  const before = isObject(oldValues) ? oldValues : oldValues == null ? {} : { value: oldValues };
  const after = isObject(newValues) ? newValues : newValues == null ? {} : { value: newValues };
  const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])];
  return keys.map((key) => ({
    key,
    before: before[key],
    after: after[key],
    changed: JSON.stringify(before[key]) !== JSON.stringify(after[key]),
  }));
}

function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid gap-1 sm:grid-cols-3 sm:gap-4">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-sm break-words sm:col-span-2">{children}</dd>
    </div>
  );
}

function ValueCell({ value, tone }: { value: unknown; tone?: "old" | "new" }) {
  const text = show(value);
  if (value === undefined) return <span className="text-muted-foreground">—</span>;
  return (
    <span
      className={cn(
        "font-mono text-xs break-all whitespace-pre-wrap",
        tone === "old" && "text-destructive",
        tone === "new" && "text-emerald-700 dark:text-emerald-400",
      )}
    >
      {text}
    </span>
  );
}

/** Full details of one audit entry: who, what, when and the before/after values. */
export function AuditLogSheet({
  log,
  onClose,
  onFilterRequest,
  onFilterEntity,
}: {
  log: AuditLog | null;
  onClose: () => void;
  onFilterRequest: (requestId: string) => void;
  onFilterEntity: (entityType: string, entityId: string) => void;
}) {
  const rows = log ? diffRows(log.oldValues, log.newValues) : [];
  const changedOnly = rows.filter((r) => r.changed);
  const hasBoth = log ? !isEmpty(log.oldValues) && !isEmpty(log.newValues) : false;

  return (
    <Sheet open={log !== null} onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="w-full overflow-y-auto data-[side=right]:sm:max-w-2xl">
        {log && (
          <>
            <SheetHeader>
              <SheetTitle>{humanize(log.action)}</SheetTitle>
              <SheetDescription>
                {entityLabel(log.entityType)} · {formatDateTime(log.createdAt)}
              </SheetDescription>
            </SheetHeader>
            <div className="space-y-6 px-4 pb-6">
              <dl className="space-y-3">
                <Detail label="When">{formatDateTime(log.createdAt)}</Detail>
                <Detail label="Who">
                  {log.user ? (
                    <>
                      {log.user.name}{" "}
                      <span className="text-muted-foreground">({log.user.email})</span>
                    </>
                  ) : (
                    <span className="text-muted-foreground">System</span>
                  )}
                </Detail>
                <Detail label="Action">
                  <span className="flex flex-wrap items-center gap-2">
                    <AuditActionBadge action={log.action} />
                    <Badge variant="outline" className="font-mono font-normal">
                      {log.action}
                    </Badge>
                  </span>
                </Detail>
                <Detail label="Record">
                  <span className="flex flex-wrap items-center gap-2">
                    {entityLabel(log.entityType)}
                    {log.entityId && (
                      <>
                        <span className="font-mono text-xs text-muted-foreground">
                          {log.entityId}
                        </span>
                        <Button
                          variant="ghost"
                          size="xs"
                          onClick={() => onFilterEntity(log.entityType, log.entityId!)}
                        >
                          <Filter /> History
                        </Button>
                      </>
                    )}
                  </span>
                </Detail>
                <Detail label="Branch">{log.branch?.code ?? "—"}</Detail>
                <Detail label="IP address">{log.ipAddress ?? "—"}</Detail>
                {log.userAgent && (
                  <Detail label="Device">
                    <span className="text-xs text-muted-foreground">{log.userAgent}</span>
                  </Detail>
                )}
                {log.requestId && (
                  <Detail label="Request">
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs">{log.requestId}</span>
                      <Button
                        variant="ghost"
                        size="xs"
                        onClick={() => onFilterRequest(log.requestId!)}
                      >
                        <Filter /> Same request
                      </Button>
                    </span>
                  </Detail>
                )}
              </dl>

              <Separator />

              <section className="space-y-3" aria-labelledby="audit-changes">
                <h3 id="audit-changes" className="font-medium">
                  {hasBoth
                    ? "Changes"
                    : !isEmpty(log.newValues)
                      ? "Recorded values"
                      : "Previous values"}
                </h3>
                {rows.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No values were recorded.</p>
                ) : hasBoth ? (
                  <>
                    {changedOnly.length === 0 && (
                      <p className="text-sm text-muted-foreground">Nothing changed.</p>
                    )}
                    {changedOnly.length > 0 && (
                      <div className="overflow-x-auto rounded-lg border">
                        <Table>
                          <TableHeader>
                            <TableRow>
                              <TableHead>Field</TableHead>
                              <TableHead>Before</TableHead>
                              <TableHead>After</TableHead>
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {changedOnly.map((r) => (
                              <TableRow key={r.key} className="align-top">
                                <TableCell className="font-medium whitespace-normal">
                                  {fieldLabel(r.key)}
                                </TableCell>
                                <TableCell className="whitespace-normal">
                                  <ValueCell value={r.before} tone="old" />
                                </TableCell>
                                <TableCell className="whitespace-normal">
                                  <ValueCell value={r.after} tone="new" />
                                </TableCell>
                              </TableRow>
                            ))}
                          </TableBody>
                        </Table>
                      </div>
                    )}
                    {rows.length > changedOnly.length && (
                      <p className="text-xs text-muted-foreground">
                        {rows.length - changedOnly.length} unchanged{" "}
                        {rows.length - changedOnly.length === 1 ? "field" : "fields"} hidden.
                      </p>
                    )}
                  </>
                ) : (
                  <div className="overflow-x-auto rounded-lg border">
                    <Table>
                      <TableBody>
                        {rows.map((r) => (
                          <TableRow key={r.key} className="align-top">
                            <TableCell className="w-1/3 font-medium whitespace-normal">
                              {fieldLabel(r.key)}
                            </TableCell>
                            <TableCell className="whitespace-normal">
                              <ValueCell value={r.after ?? r.before} />
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                )}
              </section>

              {!isEmpty(log.metadata) && (
                <section className="space-y-3" aria-labelledby="audit-metadata">
                  <h3 id="audit-metadata" className="font-medium">
                    Details
                  </h3>
                  <pre className="overflow-x-auto rounded-lg border bg-muted/40 p-3 font-mono text-xs whitespace-pre-wrap">
                    {JSON.stringify(log.metadata, null, 2)}
                  </pre>
                </section>
              )}
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}
