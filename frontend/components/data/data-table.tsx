"use client";

import type { ReactNode } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useT } from "@/hooks/use-t";
import { cn } from "@/lib/utils";

export interface Column<Row> {
  key: string;
  header: ReactNode;
  cell: (row: Row, index: number) => ReactNode;
  /** Numbers are right-aligned and use tabular figures. */
  align?: "left" | "right" | "center";
  /** Optional footer cell (totals). */
  footer?: ReactNode;
  className?: string;
  /** Hide below this breakpoint to keep tables readable on phones. */
  hideBelow?: "sm" | "md" | "lg";
}

const HIDE = { sm: "hidden sm:table-cell", md: "hidden md:table-cell", lg: "hidden lg:table-cell" };

/** Simple, accessible table with loading skeletons, empty state, totals row and row clicks. */
export function DataTable<Row>({
  columns,
  rows,
  rowKey,
  loading,
  empty,
  caption,
  onRowClick,
  skeletonRows = 6,
  inset,
  className,
}: {
  columns: Column<Row>[];
  rows: Row[] | undefined;
  rowKey: (row: Row, index: number) => string;
  loading?: boolean;
  empty?: ReactNode;
  caption?: string;
  onRowClick?: (row: Row) => void;
  skeletonRows?: number;
  /** Pad the first and last columns to line up with card content. */
  inset?: boolean;
  className?: string;
}) {
  const t = useT();
  const hasFooter = columns.some((c) => c.footer !== undefined);
  const align = (c: Column<Row>) =>
    cn(
      c.align === "right" && "text-right tabular-nums",
      c.align === "center" && "text-center",
      c.hideBelow && HIDE[c.hideBelow],
      c.className,
    );

  return (
    <div
      className={cn(
        "overflow-x-auto",
        inset &&
          "[&_td:first-child]:pl-6 [&_td:last-child]:pr-6 [&_th:first-child]:pl-6 [&_th:last-child]:pr-6",
        className,
      )}
    >
      <Table>
        {caption && <caption className="sr-only">{caption}</caption>}
        <TableHeader>
          <TableRow>
            {columns.map((c) => (
              <TableHead key={c.key} className={align(c)}>
                {c.header}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {loading &&
            Array.from({ length: skeletonRows }, (_, i) => (
              <TableRow key={`skeleton-${i}`}>
                {columns.map((c) => (
                  <TableCell key={c.key} className={align(c)}>
                    <Skeleton
                      className={cn("h-4", c.align === "right" ? "ml-auto w-16" : "w-24")}
                    />
                  </TableCell>
                ))}
              </TableRow>
            ))}
          {!loading && rows?.length === 0 && (
            <TableRow className="hover:bg-transparent">
              <TableCell colSpan={columns.length} className="p-0">
                {empty ?? (
                  <p className="py-10 text-center text-sm text-muted-foreground">
                    {t("common.noData")}
                  </p>
                )}
              </TableCell>
            </TableRow>
          )}
          {!loading &&
            rows?.map((row, i) => (
              <TableRow
                key={rowKey(row, i)}
                onClick={onRowClick ? () => onRowClick(row) : undefined}
                onKeyDown={
                  onRowClick
                    ? (e) => {
                        if (e.key === "Enter") onRowClick(row);
                      }
                    : undefined
                }
                tabIndex={onRowClick ? 0 : undefined}
                className={cn(onRowClick && "cursor-pointer")}
              >
                {columns.map((c) => (
                  <TableCell key={c.key} className={align(c)}>
                    {c.cell(row, i)}
                  </TableCell>
                ))}
              </TableRow>
            ))}
        </TableBody>
        {hasFooter && !loading && rows && rows.length > 0 && (
          <TableFooter>
            <TableRow>
              {columns.map((c) => (
                <TableCell key={c.key} className={cn(align(c), "font-semibold")}>
                  {c.footer}
                </TableCell>
              ))}
            </TableRow>
          </TableFooter>
        )}
      </Table>
    </div>
  );
}
