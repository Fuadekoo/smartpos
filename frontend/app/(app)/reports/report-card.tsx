"use client";

import { Download } from "lucide-react";
import { type ReactNode, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Spinner } from "@/components/ui/spinner";
import { errorMessage } from "@/lib/api/client";

/** Card wrapper for a report section, with an optional CSV export button. */
export function ReportCard({
  title,
  description,
  onExport,
  action,
  children,
  flush,
}: {
  title: string;
  description?: ReactNode;
  onExport?: () => Promise<void>;
  action?: ReactNode;
  children: ReactNode;
  /** Remove side padding so tables run edge to edge. */
  flush?: boolean;
}) {
  const [exporting, setExporting] = useState(false);

  async function exportCsv() {
    if (!onExport) return;
    setExporting(true);
    try {
      await onExport();
    } catch (error) {
      toast.error(errorMessage(error, "Export failed"));
    } finally {
      setExporting(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        {description && <CardDescription>{description}</CardDescription>}
        {(onExport || action) && (
          <CardAction className="flex items-center gap-2">
            {action}
            {onExport && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => void exportCsv()}
                disabled={exporting}
              >
                {exporting ? <Spinner aria-hidden="true" /> : <Download />}
                Export CSV
              </Button>
            )}
          </CardAction>
        )}
      </CardHeader>
      <CardContent className={flush ? "px-0" : undefined}>{children}</CardContent>
    </Card>
  );
}
