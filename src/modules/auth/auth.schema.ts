import { z } from 'zod';
import { optionalTenDigitPhoneSchema } from '../../utils/phone.utils';

/** Request body for creating an organization and its first admin user. */
export interface RegisterInput {
  /** Full name (1–200 characters). */
  fullName: string;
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

export interface AuthSecurityRole {
  id: string;
  code: string;
  name: string;
  isPermanent: boolean;
}

export interface AuthStaffContext {
  staffMemberId: string;
  code: string;
  name: string;
  staffType: string;
}

export type PortalAccessMode = 'staff_only' | 'erp_only' | 'both';

/** Public user fields returned from auth endpoints (never includes password). */
export interface AuthUser {
  userId: string;
  fullName: string;
  email: string;
  organizationId: string;
  organizationName?: string;
  roleId: string;
  securityRole?: AuthSecurityRole | null;
  permissions: string[];
  staffContext?: AuthStaffContext | null;
  portalAccess?: PortalAccessMode;
  mustChangePassword?: boolean;
}

/** Successful register or login payload. */
export interface AuthResponse {
  token: string;
  user: AuthUser;
}

export const registerSchema: z.ZodType<RegisterInput> = z
  .object({
    fullName: z.string().min(1, 'Full name is required').max(200),
    email: z.string().email('A valid email is required'),
    password: z.string().min(8, 'Password must be at least 8 characters').max(128),
    organizationName: z.string().min(1, 'Organization name is required').max(255),
    mobileNumber: optionalTenDigitPhoneSchema('Mobile number'),
  })
  .strict() as z.ZodType<RegisterInput>;

export const loginSchema: z.ZodType<LoginInput> = z
  .object({
    email: z.string().email('A valid email is required'),
    password: z.string().min(1, 'Password is required'),
  })
  .strict() as z.ZodType<LoginInput>;

export const authSchemas = {
  register: registerSchema,
  login: loginSchema,
} as const;
