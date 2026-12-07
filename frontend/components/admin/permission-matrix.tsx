"use client";

import { useMemo, useState } from "react";
import { SearchInput } from "@/components/data/search-input";
import { EmptyState } from "@/components/data/query-state";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldContent, FieldDescription, FieldLabel } from "@/components/ui/field";
import type { PermissionGroup } from "@/lib/api/admin";
import { fuzzyFilter } from "@/lib/fuzzy";
import { humanize } from "@/lib/format";
import { cn } from "@/lib/utils";

/** Builds groups from bare keys ("module:action") when the catalog isn't available. */
export function groupPermissionKeys(keys: Iterable<string>): PermissionGroup[] {
  const groups = new Map<string, PermissionGroup>();
  for (const key of new Set(keys)) {
    const [module = key, action = ""] = key.split(":");
    const group = groups.get(module) ?? { module, permissions: [] };
    group.permissions.push({ id: key, key, module, action, description: null });
    groups.set(module, group);
  }
  return [...groups.values()].sort((a, b) => a.module.localeCompare(b.module));
}

const permissionLabel = (p: { action: string; description: string | null }) =>
  p.description ?? humanize(p.action);

/**
 * Checkbox grid of permissions grouped by module, with a per-module
 * "select all" and a filter. `locked` keys can't be toggled (shown as-is).
 */
export function PermissionMatrix({
  groups,
  value,
  onChange,
  readOnly = false,
  locked,
  lockedHint,
}: {
  groups: PermissionGroup[];
  value: ReadonlySet<string>;
  onChange: (next: Set<string>) => void;
  readOnly?: boolean;
  locked?: ReadonlySet<string>;
  lockedHint?: string;
}) {
  const [filter, setFilter] = useState("");
  const total = groups.reduce((n, g) => n + g.permissions.length, 0);

  const visible = useMemo(() => {
    if (!filter.trim()) return groups;
    const rows = groups.flatMap((g) => g.permissions.map((p) => ({ g, p })));
    const shown = new Set(
      fuzzyFilter(rows, filter, ({ g, p }) => [p.key, permissionLabel(p), g.module]).map(
        (r) => r.p,
      ),
    );
    return groups
      .map((g) => ({ ...g, permissions: g.permissions.filter((p) => shown.has(p)) }))
      .filter((g) => g.permissions.length > 0);
  }, [filter, groups]);

  const isLocked = (key: string) => readOnly || Boolean(locked?.has(key));

  function set(keys: string[], checked: boolean) {
    const next = new Set(value);
    for (const key of keys) {
      if (isLocked(key)) continue;
      if (checked) next.add(key);
      else next.delete(key);
    }
    onChange(next);
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <SearchInput
          value={filter}
          onChange={setFilter}
          placeholder="Filter permissions"
          label="Filter permissions"
          delay={150}
        />
        <p className="text-sm text-muted-foreground" aria-live="polite">
          {value.size} of {total} selected
        </p>
      </div>
      {!readOnly && locked && locked.size > 0 && lockedHint && (
        <p className="text-sm text-muted-foreground">{lockedHint}</p>
      )}
      {visible.length === 0 ? (
        <EmptyState title="No permissions match" description="Try a different filter." />
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {visible.map((group) => {
            const keys = group.permissions.map((p) => p.key);
            const selected = keys.filter((k) => value.has(k)).length;
            const toggleable = keys.filter((k) => !isLocked(k));
            const allId = `perm-module-${group.module}`;
            return (
              <section
                key={group.module}
                aria-labelledby={`${allId}-label`}
                className="rounded-lg border"
              >
                <div className="flex items-center gap-3 border-b bg-muted/40 px-3 py-2.5">
                  <Checkbox
                    id={allId}
                    aria-label={`All ${humanize(group.module)} permissions`}
                    checked={
                      selected === keys.length ? true : selected > 0 ? "indeterminate" : false
                    }
                    disabled={toggleable.length === 0}
                    onCheckedChange={(c) => set(keys, c === true)}
                  />
                  <FieldLabel id={`${allId}-label`} htmlFor={allId} className="flex-1 font-medium">
                    {humanize(group.module)}
                  </FieldLabel>
                  <Badge variant="secondary" className="tabular-nums">
                    {selected}/{keys.length}
                  </Badge>
                </div>
                <div className="space-y-3 p-3">
                  {group.permissions.map((p) => {
                    const id = `perm-${p.key.replace(":", "-")}`;
                    const disabled = isLocked(p.key);
                    return (
                      <Field
                        key={p.key}
                        orientation="horizontal"
                        data-disabled={disabled || undefined}
                      >
                        <Checkbox
                          id={id}
                          checked={value.has(p.key)}
                          disabled={disabled}
                          onCheckedChange={(c) => set([p.key], c === true)}
                        />
                        <FieldContent>
                          <FieldLabel
                            htmlFor={id}
                            className={cn("font-normal", disabled && !readOnly && "opacity-70")}
                          >
                            {permissionLabel(p)}
                          </FieldLabel>
                          <FieldDescription className="font-mono text-xs">{p.key}</FieldDescription>
                        </FieldContent>
                      </Field>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
