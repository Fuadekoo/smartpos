"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { RichText } from "@/components/i18n/rich-text";
import { Button } from "@/components/ui/button";
import { useT } from "@/hooks/use-t";
import type { PaginationMeta } from "@/lib/api/types";
import { formatNumber } from "@/lib/format";

/** "Showing 21–40 of 312" with previous/next buttons. */
export function DataPagination({
  pagination,
  onPageChange,
}: {
  pagination: PaginationMeta | undefined;
  onPageChange: (page: number) => void;
}) {
  const t = useT();
  if (!pagination || pagination.total === 0) return null;
  const { page, limit, total, totalPages, hasPrevPage, hasNextPage } = pagination;
  const first = (page - 1) * limit + 1;
  const last = Math.min(page * limit, total);
  const strong = (value: number) => (
    <span className="font-medium text-foreground">{formatNumber(value)}</span>
  );

  return (
    <nav
      aria-label={t("common.pagination")}
      className="flex flex-col items-center justify-between gap-2 px-6 py-3 text-sm text-muted-foreground sm:flex-row"
    >
      <p>
        <RichText
          template={t("common.showingRange")}
          values={{ from: strong(first), to: strong(last), total: strong(total) }}
        />
      </p>
      <div className="flex items-center gap-2">
        <span className="mr-1">
          {t("common.pageOf", { page: formatNumber(page), pages: formatNumber(totalPages) })}
        </span>
        <Button
          variant="outline"
          size="icon-sm"
          aria-label={t("common.previousPage")}
          disabled={!hasPrevPage}
          onClick={() => onPageChange(page - 1)}
        >
          <ChevronLeft />
        </Button>
        <Button
          variant="outline"
          size="icon-sm"
          aria-label={t("common.nextPage")}
          disabled={!hasNextPage}
          onClick={() => onPageChange(page + 1)}
        >
          <ChevronRight />
        </Button>
      </div>
    </nav>
  );
}
