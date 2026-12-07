import { z } from 'zod';
import '../docs/registry.js';
import { passwordSchema } from '../utils/password.js';
import { userResponseSchema } from './user.validator.js';

export const loginSchema = z
  .object({
    identifier: z
      .string()
      .trim()
      .min(3)
      .max(255)
      .openapi({ description: 'Email address or username', example: 'admin@supermarket.local' }),
    password: z.string().min(1).max(200),
  })
  .openapi('LoginRequest');

/** Refresh token may come from the body (mobile/POS clients) or the httpOnly cookie (web). */
export const refreshSchema = z
  .object({ refreshToken: z.string().min(20).max(2000).optional() })
  .openapi('RefreshRequest');

export const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1).max(200),
    newPassword: passwordSchema,
  })
  .openapi('ChangePasswordRequest');

export const forgotPasswordSchema = z
  .object({ email: z.email().max(255) })
  .openapi('ForgotPasswordRequest');

export const resetPasswordSchema = z
  .object({
    token: z.string().min(20).max(200),
    newPassword: passwordSchema,
  })
  .openapi('ResetPasswordRequest');

export const profileResponseSchema = userResponseSchema
  .extend({ permissions: z.array(z.string()) })
  .openapi('Profile');

export const tokenResponseSchema = z
  .object({
    accessToken: z.string(),
    accessTokenExpiresIn: z.number().int().openapi({ description: 'Seconds until expiry' }),
    refreshToken: z.string(),
    refreshTokenExpiresAt: z.iso.datetime(),
    tokenType: z.literal('Bearer'),
  })
  .openapi('TokenResponse');

export const loginResponseSchema = tokenResponseSchema
  .extend({ user: profileResponseSchema })
  .openapi('LoginResponse');

export type LoginInput = z.infer<typeof loginSchema>;

export const demoAccountsResponseSchema = z
  .array(
    z.object({
      username: z.string(),
      email: z.string(),
      name: z.string(),
      role: z.string(),
      roleName: z.string(),
      password: z.string(),
    }),
  )
  .openapi('DemoAccounts');
