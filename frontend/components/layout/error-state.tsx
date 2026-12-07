"use client";

import { RefreshCw, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { useT } from "@/hooks/use-t";

/** Shown by error boundaries. Never displays raw error details to the user. */
export function ErrorState({
  error,
  retry,
  className,
}: {
  error: Error & { digest?: string };
  retry: () => void;
  className?: string;
}) {
  const t = useT();
  return (
    <Empty className={className}>
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <TriangleAlert />
        </EmptyMedia>
        <EmptyTitle>{t("common.somethingWrong")}</EmptyTitle>
        <EmptyDescription>
          {error.digest ? t("common.pageErrorRef", { ref: error.digest }) : t("common.pageError")}
        </EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button onClick={() => retry()}>
          <RefreshCw /> {t("common.retry")}
        </Button>
      </EmptyContent>
    </Empty>
  );
}
