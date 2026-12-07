"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { RotateCcw, Save } from "lucide-react";
import { useMemo, useState } from "react";
import { type Resolver, useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import type { SettingField, SettingSection } from "@/components/admin/settings-config";
import { SelectField, SwitchField, TextField } from "@/components/forms/fields";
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
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { FieldGroup } from "@/components/ui/field";
import { Spinner } from "@/components/ui/spinner";
import { adminErrorMessage, type Setting, settingsApi } from "@/lib/api/admin";
import { ApiError } from "@/lib/api/client";
import { cn } from "@/lib/utils";

type FormValues = Record<string, string | boolean>;
type Json = Record<string, unknown>;

function fieldSchema(f: SettingField): z.ZodType {
  switch (f.type) {
    case "switch":
      return z.boolean();
    case "email":
      return z.union([z.literal(""), z.email("Enter a valid email address")]);
    case "integer":
      return z
        .string()
        .trim()
        .regex(/^\d+$/, "Enter a whole number")
        .refine((v) => Number(v) >= f.min && Number(v) <= f.max, `Between ${f.min} and ${f.max}`);
    case "decimal":
      return z
        .string()
        .trim()
        .regex(/^\d{1,10}(\.\d{1,4})?$/, "Enter a number with up to 4 decimals");
    case "select":
      return z.string().min(1, "Choose an option");
    case "text": {
      let s = z.string().trim().max(f.max, `At most ${f.max} characters`);
      if (f.required) s = s.min(1, "Required");
      if (f.pattern) {
        const { regex, message } = f.pattern;
        return s.refine((v) => v === "" || regex.test(v), message);
      }
      return s;
    }
  }
}

function toFormValue(f: SettingField, keyValue: unknown): string | boolean {
  const raw = f.prop ? (keyValue as Json | null)?.[f.prop] : keyValue;
  if (f.type === "switch") return Boolean(raw);
  return raw === null || raw === undefined ? "" : String(raw);
}

function fromFormValue(f: SettingField, v: string | boolean): unknown {
  if (f.type === "switch") return Boolean(v);
  const text = String(v).trim();
  switch (f.type) {
    case "integer":
    case "select":
      return Number(text);
    case "decimal":
      return text;
    case "email":
      return text === "" ? null : text;
    case "text": {
      const value = f.uppercase ? text.toUpperCase() : text;
      return f.nullable && value === "" ? null : value;
    }
  }
}

/** The value of `setting` that applies in scope: the branch override if any, else global. */
export function effectiveValue(setting: Setting, branchId: string | null): unknown {
  if (!branchId) return setting.value;
  const override = setting.overrides.find((o) => o.branchId === branchId);
  return override ? override.value : setting.value;
}

/** One card of related settings with its own save and reset. */
export function SettingsSectionCard({
  section,
  settings,
  branchId,
  branchName,
  canManage,
}: {
  section: SettingSection;
  settings: Map<string, Setting>;
  branchId: string | null;
  branchName?: string;
  canManage: boolean;
}) {
  const queryClient = useQueryClient();
  const [formError, setFormError] = useState<string | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);

  // Only settings the API knows about (keeps the page working if the registry changes).
  const fields = useMemo(
    () => section.fields.filter((f) => settings.has(f.key)),
    [section.fields, settings],
  );
  const keys = [...new Set(fields.map((f) => f.key))];
  const overridable = keys.every((k) => settings.get(k)?.branchOverride);
  const editable = canManage && (!branchId || overridable);
  const overriddenKeys = branchId
    ? keys.filter((k) => settings.get(k)?.overrides.some((o) => o.branchId === branchId))
    : [];
  const customizedKeys = keys.filter((k) => settings.get(k)?.isDefault === false);
  const resetKeys = branchId ? overriddenKeys : customizedKeys;

  const schema = useMemo(
    () => z.object(Object.fromEntries(fields.map((f) => [f.id, fieldSchema(f)]))),
    [fields],
  );
  const initial = useMemo<FormValues>(
    () =>
      Object.fromEntries(
        fields.map((f) => [f.id, toFormValue(f, effectiveValue(settings.get(f.key)!, branchId))]),
      ),
    [branchId, fields, settings],
  );

  const form = useForm<FormValues>({
    resolver: zodResolver(schema) as unknown as Resolver<FormValues>,
    values: initial,
  });

  /** New value per key from the form, keeping object properties the form doesn't edit. */
  function buildChanges(values: FormValues): Array<[string, unknown]> {
    const out: Array<[string, unknown]> = [];
    for (const key of keys) {
      const current = effectiveValue(settings.get(key)!, branchId);
      const keyFields = fields.filter((f) => f.key === key);
      let next: unknown;
      if (keyFields.some((f) => f.prop)) {
        const obj: Json = { ...((current as Json | null) ?? {}) };
        for (const f of keyFields) obj[f.prop!] = fromFormValue(f, values[f.id]);
        next = obj;
      } else {
        next = fromFormValue(keyFields[0], values[keyFields[0].id]);
      }
      if (JSON.stringify(next) !== JSON.stringify(current)) out.push([key, next]);
    }
    return out;
  }

  const refresh = () => queryClient.invalidateQueries({ queryKey: ["settings"] });

  const save = useMutation({
    mutationFn: async (changes: Array<[string, unknown]>) => {
      for (const [key, value] of changes) {
        try {
          await settingsApi.update(key, value, branchId ?? undefined);
        } catch (error) {
          throw Object.assign(new Error("save failed"), { key, cause: error });
        }
      }
    },
    meta: { silent: true },
    onSuccess: () => {
      void refresh();
      toast.success(
        branchId
          ? `${section.title} saved for ${branchName ?? "this branch"}`
          : `${section.title} saved`,
      );
    },
    onError: (e) => {
      void refresh();
      const { key, cause } = e as Error & { key?: string; cause?: unknown };
      if (cause instanceof ApiError && cause.status === 422 && key) {
        let mapped = false;
        for (const [path, message] of Object.entries(cause.fieldErrors)) {
          const prop = path.replace(/^value\.?/, "");
          const field = fields.find((f) => f.key === key && (f.prop ?? "") === prop);
          if (field) {
            form.setError(field.id, { type: "server", message });
            mapped = true;
          }
        }
        if (mapped) return;
      }
      setFormError(adminErrorMessage(cause ?? e));
    },
  });

  const reset = useMutation({
    mutationFn: async () => {
      for (const key of resetKeys) await settingsApi.reset(key, branchId ?? undefined);
    },
    meta: { silent: true },
    onSuccess: () => {
      void refresh();
      toast.success(
        branchId
          ? `${section.title} now follows the global settings`
          : `${section.title} reset to defaults`,
      );
      setConfirmReset(false);
    },
    onError: (e) => {
      void refresh();
      toast.error(adminErrorMessage(e));
      setConfirmReset(false);
    },
  });

  const submit = form.handleSubmit((values) => {
    setFormError(null);
    const changes = buildChanges(values);
    if (!changes.length) {
      toast.info("No changes to save");
      form.reset(initial);
      return;
    }
    save.mutate(changes);
  });

  const Icon = section.icon;
  const busy = save.isPending || reset.isPending;

  return (
    <Card id={section.id} className="scroll-mt-20">
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2">
          <Icon className="size-4 text-muted-foreground" aria-hidden="true" />
          {section.title}
          {branchId &&
            (overridable ? (
              overriddenKeys.length > 0 ? (
                <Badge variant="secondary" className="font-normal">
                  Branch override
                </Badge>
              ) : (
                <Badge variant="outline" className="font-normal">
                  Inherited from global
                </Badge>
              )
            ) : (
              <Badge variant="outline" className="font-normal">
                All branches
              </Badge>
            ))}
        </CardTitle>
        <CardDescription>
          {branchId && !overridable
            ? `${section.description} These apply to every branch; switch to global settings to change them.`
            : section.description}
        </CardDescription>
        {editable && resetKeys.length > 0 && (
          <CardAction>
            <Button variant="ghost" size="sm" onClick={() => setConfirmReset(true)} disabled={busy}>
              <RotateCcw /> {branchId ? "Use global" : "Reset"}
            </Button>
          </CardAction>
        )}
      </CardHeader>
      <form noValidate onSubmit={submit}>
        <CardContent className="space-y-4">
          <FormAlert message={formError} />
          <fieldset disabled={!editable || busy}>
            <FieldGroup className="grid gap-4 sm:grid-cols-2">
              {fields.map((f) => {
                const span = f.full ? "sm:col-span-2" : undefined;
                if (f.type === "switch")
                  return (
                    <SwitchField
                      key={f.id}
                      control={form.control}
                      name={f.id}
                      label={f.label}
                      description={f.description}
                      className={span}
                      disabled={!editable || busy}
                    />
                  );
                if (f.type === "select")
                  return (
                    <SelectField
                      key={f.id}
                      control={form.control}
                      name={f.id}
                      label={f.label}
                      description={f.description}
                      options={f.options}
                      className={span}
                      disabled={!editable || busy}
                    />
                  );
                return (
                  <TextField
                    key={f.id}
                    control={form.control}
                    name={f.id}
                    label={f.label}
                    description={f.description}
                    placeholder={f.placeholder}
                    className={cn(span, f.type === "text" && f.uppercase && "[&_input]:uppercase")}
                    type={f.type === "email" ? "email" : "text"}
                    inputMode={
                      f.type === "integer"
                        ? "numeric"
                        : f.type === "decimal"
                          ? "decimal"
                          : undefined
                    }
                    suffix={f.type === "integer" ? f.suffix : undefined}
                    multiline={f.type === "text" && f.multiline}
                    maxLength={f.type === "text" ? f.max : undefined}
                  />
                );
              })}
            </FieldGroup>
          </fieldset>
        </CardContent>
        {editable && (
          <CardFooter className="mt-4 justify-end gap-2 border-t">
            {form.formState.isDirty && (
              <Button
                type="button"
                variant="ghost"
                disabled={busy}
                onClick={() => {
                  form.reset(initial);
                  setFormError(null);
                }}
              >
                Discard
              </Button>
            )}
            <Button type="submit" disabled={busy || !form.formState.isDirty}>
              {save.isPending ? <Spinner aria-hidden="true" /> : <Save />}
              Save
            </Button>
          </CardFooter>
        )}
      </form>

      <AlertDialog open={confirmReset} onOpenChange={(o) => !reset.isPending && setConfirmReset(o)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {branchId
                ? `Remove ${branchName ?? "branch"} overrides?`
                : `Reset ${section.title.toLowerCase()}?`}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {branchId
                ? `${branchName ?? "This branch"} will follow the global ${section.title.toLowerCase()} settings again.`
                : `The ${section.title.toLowerCase()} settings go back to their built-in defaults. Branch overrides are kept.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={reset.isPending}
              onClick={(e) => {
                e.preventDefault();
                reset.mutate();
              }}
            >
              {reset.isPending && <Spinner aria-hidden="true" />}
              {branchId ? "Use global settings" : "Reset to defaults"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}
