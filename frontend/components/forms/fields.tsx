"use client";

import type { ComponentProps, ReactNode } from "react";
import {
  type Control,
  Controller,
  type FieldError as FormError,
  type FieldPath,
  type FieldValues,
} from "react-hook-form";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  InputGroupText,
} from "@/components/ui/input-group";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useT, useTDynamic } from "@/hooks/use-t";

interface BaseProps<T extends FieldValues> {
  control: Control<T>;
  name: FieldPath<T>;
  label: string;
  description?: ReactNode;
  className?: string;
}

const fieldId = (name: string) => `field-${name.replaceAll(".", "-")}`;

/**
 * Field error in the interface language. Validation messages may be translation
 * keys (see lib/validation); anything else (e.g. API messages) is shown as is.
 */
export function FormFieldError({ error }: { error?: Pick<FormError, "message"> }) {
  const tDynamic = useTDynamic();
  const message = error?.message;
  return <FieldError errors={[message ? { message: tDynamic(message, message) } : undefined]} />;
}

function ChoosePlaceholder({ placeholder }: { placeholder?: string }) {
  const t = useT();
  return <SelectValue placeholder={placeholder ?? t("common.choose")} />;
}

/** Text input bound to react-hook-form, with label, help text and error. */
export function TextField<T extends FieldValues>({
  control,
  name,
  label,
  description,
  className,
  prefix,
  suffix,
  multiline,
  ...input
}: BaseProps<T> &
  Omit<ComponentProps<"input">, "name" | "prefix"> & {
    /** Shown inside the input before the value (e.g. currency). */
    prefix?: string;
    suffix?: string;
    multiline?: boolean;
  }) {
  return (
    <Controller
      control={control}
      name={name}
      render={({ field, fieldState }) => {
        const id = fieldId(name);
        const common = {
          ...field,
          value: (field.value as string | undefined) ?? "",
          id,
          "aria-invalid": fieldState.invalid,
        };
        return (
          <Field data-invalid={fieldState.invalid} className={className}>
            <FieldLabel htmlFor={id}>{label}</FieldLabel>
            {multiline ? (
              <Textarea
                {...common}
                rows={3}
                placeholder={input.placeholder}
                maxLength={input.maxLength}
              />
            ) : prefix || suffix ? (
              <InputGroup>
                {prefix && (
                  <InputGroupAddon>
                    <InputGroupText>{prefix}</InputGroupText>
                  </InputGroupAddon>
                )}
                <InputGroupInput {...input} {...common} />
                {suffix && (
                  <InputGroupAddon align="inline-end">
                    <InputGroupText>{suffix}</InputGroupText>
                  </InputGroupAddon>
                )}
              </InputGroup>
            ) : (
              <Input {...input} {...common} />
            )}
            {description && <FieldDescription>{description}</FieldDescription>}
            <FormFieldError error={fieldState.error} />
          </Field>
        );
      }}
    />
  );
}

export interface Option {
  value: string;
  label: ReactNode;
  disabled?: boolean;
}

/** Select bound to react-hook-form. */
export function SelectField<T extends FieldValues>({
  control,
  name,
  label,
  description,
  className,
  options,
  placeholder,
  disabled,
}: BaseProps<T> & { options: Option[]; placeholder?: string; disabled?: boolean }) {
  return (
    <Controller
      control={control}
      name={name}
      render={({ field, fieldState }) => {
        const id = fieldId(name);
        return (
          <Field data-invalid={fieldState.invalid} className={className}>
            <FieldLabel htmlFor={id}>{label}</FieldLabel>
            <Select
              value={(field.value as string) || undefined}
              onValueChange={field.onChange}
              disabled={disabled}
            >
              <SelectTrigger
                id={id}
                className="w-full"
                aria-invalid={fieldState.invalid}
                onBlur={field.onBlur}
              >
                <ChoosePlaceholder placeholder={placeholder} />
              </SelectTrigger>
              <SelectContent>
                {options.map((o) => (
                  <SelectItem key={o.value} value={o.value} disabled={o.disabled}>
                    {o.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {description && <FieldDescription>{description}</FieldDescription>}
            <FormFieldError error={fieldState.error} />
          </Field>
        );
      }}
    />
  );
}

/** On/off setting with a title and explanation. */
export function SwitchField<T extends FieldValues>({
  control,
  name,
  label,
  description,
  className,
  disabled,
}: BaseProps<T> & { disabled?: boolean }) {
  return (
    <Controller
      control={control}
      name={name}
      render={({ field }) => {
        const id = fieldId(name);
        return (
          <Field orientation="horizontal" className={className}>
            <FieldContent>
              <FieldLabel htmlFor={id}>{label}</FieldLabel>
              {description && <FieldDescription>{description}</FieldDescription>}
            </FieldContent>
            <Switch
              id={id}
              checked={Boolean(field.value)}
              onCheckedChange={field.onChange}
              disabled={disabled}
            />
          </Field>
        );
      }}
    />
  );
}
