"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { MoreHorizontal, Pencil, Plus, Power, Trash2 } from "lucide-react";
import { type ReactNode, useState } from "react";
import { type DefaultValues, type FieldValues, type Path, useForm } from "react-hook-form";
import { toast } from "sonner";
import type { z } from "zod";
import { type Column, DataTable } from "@/components/data/data-table";
import { EmptyState, QueryError } from "@/components/data/query-state";
import { StatusBadge } from "@/components/data/status-badge";
import { type Option, SelectField, SwitchField, TextField } from "@/components/forms/fields";
import { FormAlert } from "@/components/forms/form-alert";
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
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { FieldGroup } from "@/components/ui/field";
import { Spinner } from "@/components/ui/spinner";
import { errorMessage } from "@/lib/api/client";
import { applyApiError } from "@/lib/forms";

export type FieldSpec<V extends FieldValues> =
  | {
      kind: "text";
      name: Path<V>;
      label: string;
      placeholder?: string;
      description?: string;
      inputMode?: "text" | "decimal" | "numeric";
      suffix?: string;
      full?: boolean;
      editable?: boolean;
    }
  | {
      kind: "select";
      name: Path<V>;
      label: string;
      options: Option[];
      description?: string;
      full?: boolean;
    }
  | { kind: "switch"; name: Path<V>; label: string; description?: string; full?: boolean };

interface Row {
  id: string;
  name: string;
  isActive: boolean;
  productCount: number;
}

/**
 * List + add/edit/activate/delete for a simple catalog resource. Each tab
 * supplies its columns, form fields, zod schema and API calls.
 */
export function ResourceManager<T extends Row, V extends FieldValues>({
  title,
  description,
  noun,
  rows,
  loading,
  error,
  onRetry,
  columns,
  fields,
  schema,
  empty,
  toValues,
  toBody,
  create,
  update,
  remove,
  canManage,
  invalidate,
}: {
  title: string;
  description: ReactNode;
  /** "brand", "unit"… used in buttons and messages. */
  noun: string;
  rows: T[] | undefined;
  loading: boolean;
  error: unknown;
  onRetry: () => void;
  columns: Column<T>[];
  fields: FieldSpec<V>[];
  schema: z.ZodType<V, V>;
  empty: V;
  toValues: (row: T) => V;
  toBody: (values: V, editing: boolean) => Record<string, unknown>;
  create: (body: Record<string, unknown>) => Promise<unknown>;
  update: (id: string, body: Record<string, unknown>) => Promise<unknown>;
  remove: (id: string) => Promise<unknown>;
  canManage: boolean;
  /** Query keys to refresh after a change. */
  invalidate: unknown[][];
}) {
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<T | null>(null);
  const [creating, setCreating] = useState(false);
  const [deleting, setDeleting] = useState<T | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const open = creating || editing !== null;

  const form = useForm<V>({
    resolver: zodResolver(schema),
    values: editing ? toValues(editing) : empty,
    defaultValues: empty as DefaultValues<V>,
  });

  const refresh = () =>
    invalidate.forEach((queryKey) => void queryClient.invalidateQueries({ queryKey }));

  const save = useMutation({
    mutationFn: (values: V) =>
      editing ? update(editing.id, toBody(values, true)) : create(toBody(values, false)),
    meta: { silent: true },
    onSuccess: () => {
      refresh();
      toast.success(editing ? `${capitalize(noun)} saved` : `${capitalize(noun)} added`);
      close();
    },
    onError: (e) =>
      setFormError(
        applyApiError(
          e,
          form.setError,
          fields.map((f) => f.name),
        ),
      ),
  });
  const toggle = useMutation({
    mutationFn: (row: T) => update(row.id, { isActive: !row.isActive }),
    onSuccess: (_d, row) => {
      refresh();
      toast.success(`${row.name} ${row.isActive ? "deactivated" : "activated"}`);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const del = useMutation({
    mutationFn: (row: T) => remove(row.id),
    onSuccess: (_d, row) => {
      refresh();
      toast.success(`${row.name} deleted`);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  function close() {
    setCreating(false);
    setEditing(null);
    setFormError(null);
    form.reset(empty);
  }

  const allColumns: Column<T>[] = [
    ...columns,
    {
      key: "products",
      header: "Products",
      align: "right",
      cell: (r) => r.productCount.toLocaleString(),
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
            cell: (r: T) => (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${r.name}`}>
                    <MoreHorizontal />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onClick={() => setEditing(r)}>
                    <Pencil /> Edit
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => toggle.mutate(r)}>
                    <Power /> {r.isActive ? "Deactivate" : "Activate"}
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    variant="destructive"
                    disabled={r.productCount > 0}
                    onClick={() => setDeleting(r)}
                  >
                    <Trash2 /> Delete
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            ),
          },
        ]
      : []),
  ];

  return (
    <Card className="gap-0 pb-0">
      <CardHeader className="pb-4">
        <CardTitle>{title}</CardTitle>
        <CardDescription>{description}</CardDescription>
        {canManage && (
          <CardAction>
            <Button onClick={() => setCreating(true)}>
              <Plus /> Add {noun}
            </Button>
          </CardAction>
        )}
      </CardHeader>
      {error ? (
        <QueryError error={error} onRetry={onRetry} />
      ) : (
        <DataTable<T>
          inset
          caption={title}
          loading={loading}
          rows={rows}
          rowKey={(r) => r.id}
          onRowClick={canManage ? setEditing : undefined}
          empty={<EmptyState title={`No ${noun}s yet`} />}
          columns={allColumns}
        />
      )}

      <Dialog open={open} onOpenChange={(o) => !o && !save.isPending && close()}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{editing ? `Edit ${noun}` : `Add ${noun}`}</DialogTitle>
            <DialogDescription>
              {editing ? editing.name : `A new ${noun} for your catalog.`}
            </DialogDescription>
          </DialogHeader>
          <form
            noValidate
            className="space-y-5"
            onSubmit={form.handleSubmit((v) => {
              setFormError(null);
              save.mutate(v);
            })}
          >
            <FormAlert message={formError} />
            <FieldGroup className="grid gap-4 sm:grid-cols-2">
              {fields.map((f) => {
                const span = f.full ? "sm:col-span-2" : undefined;
                if (f.kind === "select")
                  return (
                    <SelectField
                      key={f.name}
                      control={form.control}
                      name={f.name}
                      label={f.label}
                      options={f.options}
                      description={f.description}
                      className={span}
                    />
                  );
                if (f.kind === "switch")
                  return (
                    <SwitchField
                      key={f.name}
                      control={form.control}
                      name={f.name}
                      label={f.label}
                      description={f.description}
                      className={span}
                    />
                  );
                return (
                  <TextField
                    key={f.name}
                    control={form.control}
                    name={f.name}
                    label={f.label}
                    placeholder={f.placeholder}
                    description={f.description}
                    inputMode={f.inputMode}
                    suffix={f.suffix}
                    className={span}
                    disabled={editing !== null && f.editable === false}
                  />
                );
              })}
            </FieldGroup>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={close}>
                Cancel
              </Button>
              <Button type="submit" disabled={save.isPending}>
                {save.isPending && <Spinner aria-hidden="true" />}
                {editing ? "Save" : `Add ${noun}`}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <AlertDialog open={deleting !== null} onOpenChange={(o) => !o && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {deleting?.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              This can&apos;t be undone. To hide it without losing history, deactivate it instead.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep</AlertDialogCancel>
            <AlertDialogAction onClick={() => deleting && del.mutate(deleting)}>
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}

function capitalize(s: string) {
  return s.charAt(0).toUpperCase() + s.slice(1);
}
