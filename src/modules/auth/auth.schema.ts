import { z } from 'zod';

/** Request body for creating an organization and its first admin user. */
export interface RegisterInput {
  /** First name (1–100 characters). */
  firstName: string;
  /** Last name (1–100 characters). */
  lastName: string;
  /** A valid email address (globally unique). */
  email: string;
  /** Password (8–128 characters). */
  password: string;
  /** Organization display name. */
  organizationName: string;
  /** Optional mobile number (E.164, max 20). */
  mobileNumber?: string;
}

/** Request body for email/password login. */
export interface LoginInput {
  /** A valid email address. */
  email: string;
  /** Account password. */
  password: string;
}

/** Public user fields returned from auth endpoints (never includes password). */
export interface AuthUser {
  userId: string;
  firstName: string;
  lastName: string;
  email: string;
  organizationId: string;
  roleId: string;
}

/** Successful register or login payload. */
export interface AuthResponse {
  token: string;
  user: AuthUser;
}

export const registerSchema: z.ZodType<RegisterInput> = z.object({
  firstName: z.string().min(1, 'First name is required').max(100),
  lastName: z.string().min(1, 'Last name is required').max(100),
  email: z.string().email('A valid email is required'),
  password: z.string().min(8, 'Password must be at least 8 characters').max(128),
  organizationName: z.string().min(1, 'Organization name is required').max(255),
  mobileNumber: z.string().min(8).max(20).optional(),
});

export const loginSchema: z.ZodType<LoginInput> = z.object({
  email: z.string().email('A valid email is required'),
  password: z.string().min(1, 'Password is required'),
});

export const authSchemas = {
  register: registerSchema,
  login: loginSchema,
} as const;
