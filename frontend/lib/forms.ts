import type { FieldValues, Path, UseFormSetError } from "react-hook-form";
import { ApiError, errorMessage } from "@/lib/api/client";

/**
 * Maps an API error onto a react-hook-form: validation errors go to their
 * fields, anything else becomes the returned form-level message.
 */
export function applyApiError<T extends FieldValues>(
  error: unknown,
  setError: UseFormSetError<T>,
  fields: readonly Path<T>[],
): string | null {
  if (error instanceof ApiError && error.status === 422) {
    const fieldErrors = error.fieldErrors;
    let mapped = false;
    for (const field of fields) {
      const message = fieldErrors[field];
      if (message) {
        setError(field, { type: "server", message });
        mapped = true;
      }
    }
    if (mapped) return null;
  }
  if (error instanceof ApiError && error.status === 429) {
    return "Too many attempts. Please wait a moment and try again.";
  }
  return errorMessage(error);
}
