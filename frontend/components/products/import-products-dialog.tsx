"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CircleCheck, Download, FileSpreadsheet, Upload } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { FormAlert } from "@/components/forms/form-alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Spinner } from "@/components/ui/spinner";
import { ApiError, errorMessage } from "@/lib/api/client";
import {
  type ImportOptions,
  type ImportResult,
  type ImportRowError,
  productsApi,
} from "@/lib/api/catalog";
import { formatNumber } from "@/lib/format";

const MAX_BYTES = 5 * 1024 * 1024;

/** Pulls row errors out of an IMPORT_VALIDATION_FAILED response. */
export function importErrors(error: unknown): ImportRowError[] {
  if (!(error instanceof ApiError)) return [];
  const details = error.details as { errors?: ImportRowError[] } | undefined;
  return Array.isArray(details?.errors) ? details.errors : [];
}

/**
 * Two-step CSV import: "Check file" validates every row without saving
 * (all problems at once, by row), then "Import" saves in one transaction.
 */
export function ImportProductsDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const inputRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<{ name: string; text: string } | null>(null);
  const [mode, setMode] = useState<ImportOptions["mode"]>("create");
  const [createMissing, setCreateMissing] = useState(true);
  const [checked, setChecked] = useState<ImportResult | null>(null);
  const [rowErrors, setRowErrors] = useState<ImportRowError[]>([]);
  const [error, setError] = useState<string | null>(null);

  function reset() {
    setFile(null);
    setChecked(null);
    setRowErrors([]);
    setError(null);
    if (inputRef.current) inputRef.current.value = "";
  }

  async function chooseFile(f: File | undefined) {
    reset();
    if (!f) return;
    if (f.size > MAX_BYTES) {
      setError("The file is larger than 5 MB. Split it into smaller files.");
      return;
    }
    setFile({ name: f.name, text: await f.text() });
  }

  const run = useMutation({
    mutationFn: (dryRun: boolean) =>
      productsApi.importCsv(file!.text, { mode, createMissing, dryRun }),
    meta: { silent: true },
    onMutate: () => {
      setError(null);
      setRowErrors([]);
    },
    onSuccess: (result) => {
      if (result.dryRun) {
        setChecked(result);
        return;
      }
      void queryClient.invalidateQueries({ queryKey: ["products"] });
      void queryClient.invalidateQueries({ queryKey: ["catalog"] });
      toast.success(`Import complete: ${result.created} added, ${result.updated} updated`);
      reset();
      onOpenChange(false);
    },
    onError: (e) => {
      setChecked(null);
      setRowErrors(importErrors(e));
      setError(errorMessage(e));
    },
  });

  const optionsChanged = () => setChecked(null);

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (run.isPending) return;
        if (!o) reset();
        onOpenChange(o);
      }}
    >
      <DialogContent className="max-h-[92svh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Import products</DialogTitle>
          <DialogDescription>
            Upload a CSV file. Use the template so the columns match; categories can be nested with
            “Parent &gt; Child”.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-5">
          <Button
            variant="link"
            className="h-auto px-0"
            onClick={() => void productsApi.downloadTemplate()}
          >
            <Download /> Download the CSV template
          </Button>

          <label
            htmlFor="import-file"
            className="flex cursor-pointer flex-col items-center gap-2 rounded-xl border-2 border-dashed p-6 text-center hover:bg-accent/50"
          >
            {file ? (
              <>
                <FileSpreadsheet className="size-8 text-primary" aria-hidden="true" />
                <span className="font-medium">{file.name}</span>
                <span className="text-xs text-muted-foreground">
                  {formatNumber(Math.max(file.text.trim().split(/\r?\n/).length - 1, 0))} data rows
                  · click to choose another file
                </span>
              </>
            ) : (
              <>
                <Upload className="size-8 text-muted-foreground" aria-hidden="true" />
                <span className="font-medium">Choose a CSV file</span>
                <span className="text-xs text-muted-foreground">Up to 5 MB</span>
              </>
            )}
            <input
              ref={inputRef}
              id="import-file"
              type="file"
              accept=".csv,text/csv"
              className="sr-only"
              onChange={(e) => void chooseFile(e.target.files?.[0])}
            />
          </label>

          <div className="space-y-3">
            <p className="text-sm font-medium">When a SKU already exists</p>
            <RadioGroup
              value={mode}
              onValueChange={(v) => {
                setMode(v as ImportOptions["mode"]);
                optionsChanged();
              }}
            >
              <div className="flex items-start gap-2">
                <RadioGroupItem value="create" id="mode-create" />
                <Label htmlFor="mode-create" className="leading-snug font-normal">
                  Stop with an error (only add new products)
                </Label>
              </div>
              <div className="flex items-start gap-2">
                <RadioGroupItem value="upsert" id="mode-upsert" />
                <Label htmlFor="mode-upsert" className="leading-snug font-normal">
                  Update the existing product (prices, names, settings)
                </Label>
              </div>
            </RadioGroup>
            <div className="flex items-start gap-2">
              <Checkbox
                id="create-missing"
                checked={createMissing}
                onCheckedChange={(v) => {
                  setCreateMissing(v === true);
                  optionsChanged();
                }}
              />
              <Label htmlFor="create-missing" className="leading-snug font-normal">
                Create categories and brands that don&apos;t exist yet
              </Label>
            </div>
          </div>

          <FormAlert message={error} />
          {rowErrors.length > 0 && (
            <div className="max-h-56 overflow-y-auto rounded-lg border">
              <table className="w-full text-sm">
                <caption className="sr-only">Problems found in the file</caption>
                <thead className="sticky top-0 bg-muted text-left text-xs text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2 font-medium">Row</th>
                    <th className="px-3 py-2 font-medium">Column</th>
                    <th className="px-3 py-2 font-medium">Problem</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {rowErrors.map((e, i) => (
                    <tr key={i}>
                      <td className="px-3 py-1.5 tabular-nums">{e.row}</td>
                      <td className="px-3 py-1.5 font-mono text-xs">{e.field ?? "—"}</td>
                      <td className="px-3 py-1.5">{e.message}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {checked && (
            <div
              className="flex items-start gap-3 rounded-lg border border-primary/30 bg-primary/5 p-4 text-sm"
              role="status"
            >
              <CircleCheck className="mt-0.5 size-5 shrink-0 text-primary" aria-hidden="true" />
              <div>
                <p className="font-medium">The file looks good. Nothing has been saved yet.</p>
                <p className="text-muted-foreground">
                  {formatNumber(checked.created)} new and {formatNumber(checked.updated)} updated
                  products
                  {checked.categoriesCreated.length > 0 &&
                    `; new categories: ${checked.categoriesCreated.join(", ")}`}
                  {checked.brandsCreated.length > 0 &&
                    `; new brands: ${checked.brandsCreated.join(", ")}`}
                  .
                </p>
              </div>
            </div>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={run.isPending}>
            Cancel
          </Button>
          {checked ? (
            <Button onClick={() => run.mutate(false)} disabled={run.isPending}>
              {run.isPending && <Spinner aria-hidden="true" />}
              Import {formatNumber(checked.created + checked.updated)} products
            </Button>
          ) : (
            <Button onClick={() => run.mutate(true)} disabled={!file || run.isPending}>
              {run.isPending && <Spinner aria-hidden="true" />}
              Check file
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
