import { z } from "zod";
import type { MessageKey } from "@/lib/i18n";

/**
 * Validation messages are translation keys; form fields translate them when
 * shown (see FormFieldError), so errors follow the interface language.
 */
const msg = (key: MessageKey) => key;

/** Mirrors the API password policy so users get feedback before submitting. */
export const passwordSchema = z
  .string()
  .min(8, msg("auth.validation.passwordMin"))
  .refine((v) => new TextEncoder().encode(v).length <= 72, msg("auth.validation.passwordTooLong"))
  .refine((v) => /[A-Za-z]/.test(v), msg("auth.validation.passwordLetter"))
  .refine((v) => /\d/.test(v), msg("auth.validation.passwordNumber"));

export const loginSchema = z.object({
  identifier: z
    .string()
    .trim()
    .min(3, msg("auth.validation.identifierRequired"))
    .max(255, msg("auth.validation.tooLong")),
  password: z.string().min(1, msg("auth.validation.passwordRequired")).max(200),
});
export type LoginValues = z.infer<typeof loginSchema>;

const passwordsMatch = {
  check: (v: { newPassword: string; confirmPassword: string }) =>
    v.newPassword === v.confirmPassword,
  error: { message: msg("auth.validation.passwordsMismatch"), path: ["confirmPassword"] },
};

export const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, msg("auth.validation.currentPasswordRequired")).max(200),
    newPassword: passwordSchema,
    confirmPassword: z.string(),
  })
  .refine(passwordsMatch.check, passwordsMatch.error)
  .refine((v) => v.currentPassword !== v.newPassword, {
    message: msg("auth.validation.passwordSameAsCurrent"),
    path: ["newPassword"],
  });
export type ChangePasswordValues = z.infer<typeof changePasswordSchema>;

export const forgotPasswordSchema = z.object({
  email: z.email(msg("auth.validation.emailInvalid")).max(255),
});
export type ForgotPasswordValues = z.infer<typeof forgotPasswordSchema>;

export const resetPasswordSchema = z
  .object({ newPassword: passwordSchema, confirmPassword: z.string() })
  .refine(passwordsMatch.check, passwordsMatch.error);
export type ResetPasswordValues = z.infer<typeof resetPasswordSchema>;

/** Rough strength score 0–4 for the meter (length and character variety). */
export function passwordStrength(value: string): number {
  if (!value) return 0;
  let score = 0;
  if (value.length >= 8) score++;
  if (value.length >= 12) score++;
  if (/[a-z]/.test(value) && /[A-Z]/.test(value)) score++;
  if (/\d/.test(value) && /[^A-Za-z0-9]/.test(value)) score++;
  return Math.min(score, 4);
}
