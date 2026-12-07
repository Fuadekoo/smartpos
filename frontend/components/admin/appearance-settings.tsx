"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Check, Palette, RotateCcw, TriangleAlert } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { FormAlert } from "@/components/forms/form-alert";
import { APPEARANCE_QUERY_KEY } from "@/components/providers/appearance-sync";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { type Setting, settingsApi } from "@/lib/api/admin";
import { errorMessage } from "@/lib/api/client";
import {
  APPEARANCE_PRESETS,
  type Appearance,
  type AppearancePreset,
  cacheAppearance,
  DEFAULT_APPEARANCE,
  isHexColor,
  normalizeAppearance,
  readableTextOn,
  sameAppearance,
  textContrastOn,
} from "@/lib/appearance";
import { cn } from "@/lib/utils";
import { useAppearanceStore } from "@/stores/appearance-store";

const KEY = "appearance";

/**
 * Settings → Appearance: store-wide colours and layout. Changes preview live
 * on this screen and apply to every user once saved.
 */
export function AppearanceSettings({
  setting,
  canManage,
}: {
  setting: Setting | undefined;
  canManage: boolean;
}) {
  const queryClient = useQueryClient();
  const setSaved = useAppearanceStore((s) => s.setSaved);
  const setPreview = useAppearanceStore((s) => s.setPreview);

  const saved = useMemo(() => normalizeAppearance(setting?.value), [setting?.value]);
  const [draft, setDraft] = useState<Appearance>(saved);
  const [error, setError] = useState<string | null>(null);

  // Follow a refetch (e.g. another admin saved) while nothing is being edited.
  const [lastSaved, setLastSaved] = useState(saved);
  if (!sameAppearance(saved, lastSaved)) {
    setLastSaved(saved);
    setDraft(saved);
  }

  const dirty = !sameAppearance(draft, saved);
  const isDefault = sameAppearance(draft, DEFAULT_APPEARANCE);

  // Live preview of unsaved changes; leaving the page restores the saved look.
  useEffect(() => {
    setPreview(dirty ? draft : null);
  }, [dirty, draft, setPreview]);
  useEffect(() => () => setPreview(null), [setPreview]);

  const save = useMutation({
    mutationFn: (value: Appearance) => settingsApi.update(KEY, value),
    meta: { silent: true },
    onSuccess: (_res, value) => {
      setSaved(value);
      cacheAppearance(value);
      setPreview(null);
      queryClient.setQueryData(APPEARANCE_QUERY_KEY, value);
      void queryClient.invalidateQueries({ queryKey: ["settings"] });
      toast.success("Appearance saved. Everyone now sees the new look.");
    },
    onError: (e) => setError(errorMessage(e)),
  });

  const update = (patch: Partial<Appearance>) => {
    setError(null);
    setDraft((d) => ({ ...d, ...patch }));
  };
  const disabled = !canManage || save.isPending;
  const activePreset = APPEARANCE_PRESETS.find((p) => sameAppearance(p.value, draft));
  const lowContrastBackground =
    draft.backgroundColor !== null && textContrastOn(draft.backgroundColor) < 7;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Palette className="size-4 text-muted-foreground" aria-hidden="true" />
          Appearance
          {dirty && <Badge variant="secondary">Previewing unsaved changes</Badge>}
        </CardTitle>
        <CardDescription>
          Colours and layout for everyone using the app, including the sign-in page. Changes preview
          here as you make them and apply to all users when you save. Each person can still switch
          between light and dark mode.
        </CardDescription>
      </CardHeader>

      <CardContent>
        <form
          id="appearance-form"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            if (dirty && canManage) save.mutate(draft);
          }}
        >
          <FieldGroup>
            <FormAlert message={error} />

            <FieldSet>
              <FieldLegend variant="label">Themes</FieldLegend>
              <FieldDescription>
                Start from a ready-made theme, then fine-tune below.
              </FieldDescription>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                {APPEARANCE_PRESETS.map((preset) => (
                  <PresetButton
                    key={preset.id}
                    preset={preset}
                    selected={activePreset?.id === preset.id}
                    disabled={disabled}
                    onSelect={() => update(preset.value)}
                  />
                ))}
              </div>
            </FieldSet>

            <FieldSet>
              <FieldLegend variant="label">Colours</FieldLegend>
              <div className="grid gap-4 md:grid-cols-3">
                <ColorField
                  id="appearance-brand"
                  label="Brand colour"
                  description="Buttons, links, the active menu item and charts."
                  value={draft.brandColor}
                  onChange={(brandColor) => brandColor && update({ brandColor })}
                  disabled={disabled}
                />
                <ColorField
                  id="appearance-sidebar"
                  label="Sidebar colour"
                  description="Dark colours are kept in dark mode; light ones switch to dark there."
                  value={draft.sidebarColor}
                  fallback="#fafafa"
                  onChange={(sidebarColor) => update({ sidebarColor })}
                  disabled={disabled}
                  optional
                />
                <ColorField
                  id="appearance-background"
                  label="Page background"
                  description="Light mode only. Cards stay white so content keeps its contrast."
                  value={draft.backgroundColor}
                  fallback="#ffffff"
                  onChange={(backgroundColor) => update({ backgroundColor })}
                  disabled={disabled}
                  optional
                />
              </div>
              {lowContrastBackground && (
                <Alert>
                  <TriangleAlert />
                  <AlertDescription>
                    This background is quite strong. Light, soft tints keep text easiest to read.
                  </AlertDescription>
                </Alert>
              )}
            </FieldSet>

            <FieldSet>
              <FieldLegend variant="label">Menu and layout</FieldLegend>
              <div className="grid gap-4 md:grid-cols-2">
                <Field>
                  <FieldLabel id="appearance-active-label">Active menu item</FieldLabel>
                  <ToggleGroup
                    type="single"
                    variant="outline"
                    value={draft.activeItem}
                    onValueChange={(v) =>
                      v && update({ activeItem: v as Appearance["activeItem"] })
                    }
                    disabled={disabled}
                    aria-labelledby="appearance-active-label"
                  >
                    <ToggleGroupItem value="subtle">Subtle</ToggleGroupItem>
                    <ToggleGroupItem value="solid">Solid brand colour</ToggleGroupItem>
                  </ToggleGroup>
                  <FieldDescription>How the page you&apos;re on is highlighted.</FieldDescription>
                </Field>
                <Field>
                  <FieldLabel id="appearance-layout-label">Layout</FieldLabel>
                  <ToggleGroup
                    type="single"
                    variant="outline"
                    value={draft.layout}
                    onValueChange={(v) => v && update({ layout: v as Appearance["layout"] })}
                    disabled={disabled}
                    aria-labelledby="appearance-layout-label"
                  >
                    <ToggleGroupItem value="inset">Framed</ToggleGroupItem>
                    <ToggleGroupItem value="floating">Floating</ToggleGroupItem>
                    <ToggleGroupItem value="sidebar">Classic</ToggleGroupItem>
                  </ToggleGroup>
                  <FieldDescription>
                    Framed puts pages in a rounded panel on the sidebar colour.
                  </FieldDescription>
                </Field>
              </div>
              <Field orientation="horizontal">
                <FieldContent>
                  <FieldLabel htmlFor="appearance-group-icons">Coloured group icons</FieldLabel>
                  <FieldDescription>
                    A coloured badge next to each menu section (Selling, Buying…).
                  </FieldDescription>
                </FieldContent>
                <Switch
                  id="appearance-group-icons"
                  checked={draft.groupIcons}
                  onCheckedChange={(groupIcons) => update({ groupIcons })}
                  disabled={disabled}
                />
              </Field>
            </FieldSet>
          </FieldGroup>
        </form>
      </CardContent>

      {canManage && (
        <CardFooter className="flex flex-col-reverse gap-2 border-t sm:flex-row sm:justify-end">
          {!isDefault && (
            <Button
              type="button"
              variant="ghost"
              className="sm:mr-auto"
              onClick={() => update(DEFAULT_APPEARANCE)}
              disabled={save.isPending}
            >
              <RotateCcw /> Default theme
            </Button>
          )}
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              setError(null);
              setDraft(saved);
            }}
            disabled={!dirty || save.isPending}
          >
            Discard changes
          </Button>
          <Button type="submit" form="appearance-form" disabled={!dirty || save.isPending}>
            {save.isPending && <Spinner aria-hidden="true" />}
            Save appearance
          </Button>
        </CardFooter>
      )}
    </Card>
  );
}

/** A preset rendered as a miniature app window: sidebar, active item, page. */
function PresetButton({
  preset,
  selected,
  disabled,
  onSelect,
}: {
  preset: AppearancePreset;
  selected: boolean;
  disabled: boolean;
  onSelect: () => void;
}) {
  const v = preset.value;
  const sidebar = v.sidebarColor ?? "#fafafa";
  const sidebarText = readableTextOn(sidebar);
  const page = v.backgroundColor ?? "#ffffff";
  const framed = v.layout !== "sidebar";

  return (
    <Button
      type="button"
      variant="outline"
      onClick={onSelect}
      disabled={disabled}
      aria-pressed={selected}
      className={cn(
        "relative h-auto flex-col items-stretch gap-2 p-2 text-left whitespace-normal",
        selected && "border-primary ring-2 ring-primary/30",
      )}
    >
      <span
        aria-hidden="true"
        className="flex h-16 overflow-hidden rounded-md border"
        style={{ backgroundColor: framed ? sidebar : page }}
      >
        <span className="flex w-1/3 flex-col gap-1 p-1.5" style={{ backgroundColor: sidebar }}>
          <span
            className="h-1 w-3/4 rounded-full opacity-40"
            style={{ backgroundColor: sidebarText }}
          />
          <span
            className="h-2 rounded-sm"
            style={{
              backgroundColor:
                v.activeItem === "solid"
                  ? v.brandColor
                  : `color-mix(in oklch, ${sidebar}, ${sidebarText} 14%)`,
            }}
          />
          <span
            className="h-1 w-2/3 rounded-full opacity-40"
            style={{ backgroundColor: sidebarText }}
          />
          <span
            className="h-1 w-1/2 rounded-full opacity-40"
            style={{ backgroundColor: sidebarText }}
          />
        </span>
        <span
          className={cn("flex flex-1 flex-col gap-1 p-1.5", framed && "m-1 ml-0 rounded-sm")}
          style={{ backgroundColor: page }}
        >
          <span className="h-1.5 w-1/2 rounded-full bg-neutral-300" />
          <span className="flex flex-1 gap-1">
            <span className="flex-1 rounded-sm border border-neutral-200 bg-white" />
            <span className="flex-1 rounded-sm border border-neutral-200 bg-white" />
          </span>
          <span className="h-1.5 w-1/3 rounded-full" style={{ backgroundColor: v.brandColor }} />
        </span>
      </span>
      <span className="flex items-start justify-between gap-2">
        <span className="min-w-0">
          <span className="block truncate text-sm font-medium">{preset.name}</span>
          <span className="block text-xs font-normal text-muted-foreground">
            {preset.description}
          </span>
        </span>
        {selected && <Check className="mt-0.5 shrink-0 text-primary" aria-label="Selected" />}
      </span>
    </Button>
  );
}

/** Colour swatch picker plus a hex text box; optional colours can return to the default. */
function ColorField({
  id,
  label,
  description,
  value,
  fallback = "#000000",
  onChange,
  disabled,
  optional,
}: {
  id: string;
  label: string;
  description: string;
  value: string | null;
  fallback?: string;
  onChange: (value: string | null) => void;
  disabled: boolean;
  optional?: boolean;
}) {
  const [text, setText] = useState(value ?? "");
  const [lastValue, setLastValue] = useState(value);
  if (value !== lastValue) {
    setLastValue(value);
    setText(value ?? "");
  }
  const invalid = text !== "" && !isHexColor(text);

  return (
    <Field data-invalid={invalid}>
      <div className="flex items-center justify-between gap-2">
        <FieldLabel htmlFor={id}>{label}</FieldLabel>
        {optional &&
          (value ? (
            <Button
              type="button"
              variant="link"
              size="xs"
              className="h-auto p-0"
              onClick={() => onChange(null)}
              disabled={disabled}
            >
              Use default
            </Button>
          ) : (
            <Badge variant="secondary">Default</Badge>
          ))}
      </div>
      <InputGroup>
        <InputGroupAddon>
          <Input
            type="color"
            aria-label={`${label} picker`}
            value={value ?? fallback}
            onChange={(e) => onChange(e.target.value.toLowerCase())}
            disabled={disabled}
            className="size-6 cursor-pointer rounded-md border-0 p-0 shadow-none [&::-webkit-color-swatch]:rounded-md [&::-webkit-color-swatch]:border-0 [&::-webkit-color-swatch-wrapper]:p-0"
          />
        </InputGroupAddon>
        <InputGroupInput
          id={id}
          value={text}
          placeholder={optional ? "Default" : "#16a34a"}
          maxLength={7}
          spellCheck={false}
          autoCapitalize="none"
          className="font-mono"
          aria-invalid={invalid}
          disabled={disabled}
          onChange={(e) => {
            const next = e.target.value.trim();
            setText(next);
            if (isHexColor(next)) onChange(next.toLowerCase());
            else if (next === "" && optional) onChange(null);
          }}
        />
      </InputGroup>
      <FieldDescription>
        {invalid ? "Use a hex colour like #4f46e5." : description}
      </FieldDescription>
    </Field>
  );
}
