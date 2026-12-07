"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { MoreHorizontal, Pencil, Plus, Power, Tags, Trash2 } from "lucide-react";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { DataTable } from "@/components/data/data-table";
import { EmptyState, QueryError } from "@/components/data/query-state";
import { StatusBadge } from "@/components/data/status-badge";
import { TextField } from "@/components/forms/fields";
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { FieldGroup } from "@/components/ui/field";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Spinner } from "@/components/ui/spinner";
import { errorMessage } from "@/lib/api/client";
import { type ExpenseCategory, expensesApi } from "@/lib/api/expenses";
import { formatNumber } from "@/lib/format";
import { applyApiError } from "@/lib/forms";

const schema = z.object({
  name: z.string().trim().min(1, "Enter a name").max(100),
  description: z.string().trim().max(255),
});
type Values = z.infer<typeof schema>;
const EMPTY: Values = { name: "", description: "" };

/** Add, rename, deactivate and delete expense categories. */
export function ExpenseCategoriesSheet({
  open,
  onOpenChange,
  canManage,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  canManage: boolean;
}) {
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<ExpenseCategory | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [deleting, setDeleting] = useState<ExpenseCategory | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const categories = useQuery({
    queryKey: ["expense-categories"],
    queryFn: () => expensesApi.categories(),
    enabled: open,
  });

  const form = useForm<Values>({
    resolver: zodResolver(schema),
    values: editing ? { name: editing.name, description: editing.description ?? "" } : EMPTY,
  });

  const refresh = () => void queryClient.invalidateQueries({ queryKey: ["expense-categories"] });

  const save = useMutation({
    mutationFn: (v: Values) => {
      const body = { name: v.name, description: v.description || null };
      return editing
        ? expensesApi.updateCategory(editing.id, body)
        : expensesApi.createCategory(body);
    },
    meta: { silent: true },
    onSuccess: (c) => {
      refresh();
      if (editing) void queryClient.invalidateQueries({ queryKey: ["expenses"] });
      toast.success(editing ? "Category saved" : `${c.name} added`);
      closeForm();
    },
    onError: (e) => setFormError(applyApiError(e, form.setError, ["name", "description"])),
  });
  const toggle = useMutation({
    mutationFn: (c: ExpenseCategory) => expensesApi.updateCategory(c.id, { isActive: !c.isActive }),
    meta: { silent: true },
    onSuccess: (_d, c) => {
      refresh();
      toast.success(`${c.name} ${c.isActive ? "deactivated" : "activated"}`);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const remove = useMutation({
    mutationFn: (c: ExpenseCategory) => expensesApi.deleteCategory(c.id),
    meta: { silent: true },
    onSuccess: (_d, c) => {
      refresh();
      toast.success(`${c.name} deleted`);
      setDeleting(null);
    },
    onError: (e) => {
      toast.error(errorMessage(e));
      setDeleting(null);
    },
  });

  function openForm(c: ExpenseCategory | null) {
    setEditing(c);
    setFormError(null);
    setFormOpen(true);
  }
  function closeForm() {
    setFormOpen(false);
    setEditing(null);
    setFormError(null);
    form.reset(EMPTY);
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="w-full gap-0 overflow-y-auto sm:max-w-lg">
        <SheetHeader>
          <SheetTitle>Expense categories</SheetTitle>
          <SheetDescription>
            Group expenses for reports. Categories in use can be deactivated but not deleted.
          </SheetDescription>
        </SheetHeader>

        <div className="space-y-4 px-4 pb-6">
          {canManage &&
            (formOpen ? (
              <form
                noValidate
                className="space-y-4 rounded-lg border p-4"
                onSubmit={form.handleSubmit((v) => {
                  setFormError(null);
                  save.mutate(v);
                })}
              >
                <p className="text-sm font-medium">
                  {editing ? `Edit ${editing.name}` : "New category"}
                </p>
                <FormAlert message={formError} />
                <fieldset disabled={save.isPending}>
                  <FieldGroup className="gap-4">
                    <TextField
                      control={form.control}
                      name="name"
                      label="Name"
                      maxLength={100}
                      placeholder="e.g. Utilities"
                      autoFocus
                    />
                    <TextField
                      control={form.control}
                      name="description"
                      label="Description (optional)"
                      maxLength={255}
                    />
                  </FieldGroup>
                </fieldset>
                <div className="flex justify-end gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={closeForm}
                    disabled={save.isPending}
                  >
                    Cancel
                  </Button>
                  <Button type="submit" disabled={save.isPending}>
                    {save.isPending && <Spinner aria-hidden="true" />}
                    {editing ? "Save" : "Add category"}
                  </Button>
                </div>
              </form>
            ) : (
              <Button variant="outline" className="w-full" onClick={() => openForm(null)}>
                <Plus /> Add category
              </Button>
            ))}

          <div className="rounded-lg border">
            {categories.isError ? (
              <QueryError error={categories.error} onRetry={() => void categories.refetch()} />
            ) : (
              <DataTable<ExpenseCategory>
                caption="Expense categories"
                loading={categories.isPending}
                skeletonRows={4}
                rows={categories.data}
                rowKey={(c) => c.id}
                empty={
                  <EmptyState
                    icon={<Tags />}
                    title="No categories yet"
                    description="Add categories like Rent, Utilities or Transport."
                  />
                }
                columns={[
                  {
                    key: "name",
                    header: "Name",
                    cell: (c) => (
                      <div className="min-w-0">
                        <p className="font-medium">{c.name}</p>
                        {c.description && (
                          <p className="text-xs text-muted-foreground">{c.description}</p>
                        )}
                      </div>
                    ),
                  },
                  {
                    key: "count",
                    header: "Expenses",
                    align: "right",
                    cell: (c) => formatNumber(c.expenseCount),
                    hideBelow: "sm",
                  },
                  {
                    key: "status",
                    header: "Status",
                    cell: (c) => <StatusBadge status={c.isActive ? "ACTIVE" : "INACTIVE"} />,
                  },
                  ...(canManage
                    ? [
                        {
                          key: "actions",
                          header: <span className="sr-only">Actions</span>,
                          align: "right" as const,
                          cell: (c: ExpenseCategory) => (
                            <DropdownMenu>
                              <DropdownMenuTrigger asChild>
                                <Button
                                  variant="ghost"
                                  size="icon-sm"
                                  aria-label={`Actions for ${c.name}`}
                                >
                                  <MoreHorizontal />
                                </Button>
                              </DropdownMenuTrigger>
                              <DropdownMenuContent align="end">
                                <DropdownMenuItem onClick={() => openForm(c)}>
                                  <Pencil /> Edit
                                </DropdownMenuItem>
                                <DropdownMenuItem
                                  disabled={toggle.isPending}
                                  onClick={() => toggle.mutate(c)}
                                >
                                  <Power /> {c.isActive ? "Deactivate" : "Activate"}
                                </DropdownMenuItem>
                                <DropdownMenuSeparator />
                                <DropdownMenuItem
                                  variant="destructive"
                                  disabled={c.expenseCount > 0}
                                  onClick={() => setDeleting(c)}
                                >
                                  <Trash2 /> Delete
                                </DropdownMenuItem>
                              </DropdownMenuContent>
                            </DropdownMenu>
                          ),
                        },
                      ]
                    : []),
                ]}
              />
            )}
          </div>
        </div>

        <AlertDialog
          open={deleting !== null}
          onOpenChange={(o) => !o && !remove.isPending && setDeleting(null)}
        >
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Delete {deleting?.name}?</AlertDialogTitle>
              <AlertDialogDescription>
                This can&apos;t be undone. Only categories without expenses can be deleted.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel disabled={remove.isPending}>Keep</AlertDialogCancel>
              <AlertDialogAction
                variant="destructive"
                disabled={remove.isPending}
                onClick={(e) => {
                  e.preventDefault();
                  if (deleting) remove.mutate(deleting);
                }}
              >
                {remove.isPending && <Spinner aria-hidden="true" />}
                Delete
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </SheetContent>
    </Sheet>
  );
}
