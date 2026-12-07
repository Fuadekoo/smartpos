"use client";

import { FileQuestion } from "lucide-react";
import Link from "next/link";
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

/** "Page not found" notice with a link back to the start page. */
export function NotFoundState() {
  const t = useT();
  return (
    <Empty>
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <FileQuestion />
        </EmptyMedia>
        <EmptyTitle>{t("common.notFound")}</EmptyTitle>
        <EmptyDescription>{t("common.notFoundHint")}</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button asChild>
          <Link href="/">{t("common.goHome")}</Link>
        </Button>
      </EmptyContent>
    </Empty>
  );
}
