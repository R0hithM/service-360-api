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
  /** 6-digit code emailed by `POST /api/auth/register/request-otp`. */
  otp: string;
}

/** Request body for emailing a registration code. */
export interface RegistrationOtpInput {
  /** The email address that will own the organization. */
  email: string;
  /** Used to greet the recipient. */
  fullName: string;
  /** Checked early so the user is not sent a code they cannot use. */
  mobileNumber?: string;
}

/** Request body for email/password login. */
export interface LoginInput {
  /** A valid email address. */
  email: string;
  /** Account password. */
  password: string;
}

/** Request body for `POST /api/auth/refresh`. */
export interface RefreshInput {
  /** The latest refresh token returned by login, register or refresh. */
  refreshToken: string;
}

/** Request body for `POST /api/auth/logout`. */
export interface LogoutInput {
  /** Lets a client log out after its access token expired. Without it, the Bearer token is used. */
  refreshToken?: string;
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
  /** Access token (JWT, Bearer). Valid 1 hour; renew it with `POST /api/auth/refresh`. */
  token: string;
  /** Opaque. Works once: every refresh returns a new one. Expires after 7 days without use. */
  refreshToken: string;
  user: AuthUser;
}

export const registerSchema: z.ZodType<RegisterInput> = z
  .object({
    fullName: z.string().min(1, 'Full name is required').max(200),
    email: z.string().email('A valid email is required'),
    password: z.string().min(8, 'Password must be at least 8 characters').max(128),
    organizationName: z.string().min(1, 'Organization name is required').max(255),
    mobileNumber: optionalTenDigitPhoneSchema('Mobile number'),
    otp: z
      .string({ required_error: 'Verification code is required' })
      .trim()
      .regex(/^\d{6}$/, 'Enter the 6-digit code'),
  })
  .strict() as z.ZodType<RegisterInput>;

export const registrationOtpSchema: z.ZodType<RegistrationOtpInput> = z
  .object({
    email: z.string().email('A valid email is required').max(255),
    fullName: z.string().min(1, 'Full name is required').max(200),
    mobileNumber: optionalTenDigitPhoneSchema('Mobile number'),
  })
  .strict() as z.ZodType<RegistrationOtpInput>;

export const loginSchema: z.ZodType<LoginInput> = z
  .object({
    email: z.string().email('A valid email is required'),
    password: z.string().min(1, 'Password is required'),
  })
  .strict() as z.ZodType<LoginInput>;

export const refreshSchema: z.ZodType<RefreshInput> = z
  .object({
    refreshToken: z.string().min(1, 'refreshToken is required').max(256),
  })
  .strict() as z.ZodType<RefreshInput>;

export interface ForgotPasswordOtpInput {
  email: string;
}

export interface ForgotPasswordResetInput {
  email: string;
  otp: string;
  newPassword: string;
}

export interface ActivatePasswordInput {
  token: string;
  newPassword: string;
}

export interface LoginOtpRequestInput {
  email: string;
}

export interface LoginOtpVerifyInput {
  email: string;
  otp: string;
}

export const loginOtpRequestSchema: z.ZodType<LoginOtpRequestInput> = z
  .object({
    email: z.string().trim().email('A valid email is required').max(255),
  })
  .strict() as z.ZodType<LoginOtpRequestInput>;

export const loginOtpVerifySchema: z.ZodType<LoginOtpVerifyInput> = z
  .object({
    email: z.string().trim().email('A valid email is required').max(255),
    otp: z
      .string({ required_error: 'Verification code is required' })
      .trim()
      .regex(/^\d{6}$/, 'Enter the 6-digit code'),
  })
  .strict() as z.ZodType<LoginOtpVerifyInput>;

export const forgotPasswordOtpSchema: z.ZodType<ForgotPasswordOtpInput> = z
  .object({
    email: z.string().trim().email('A valid email is required').max(255),
  })
  .strict() as z.ZodType<ForgotPasswordOtpInput>;

export const forgotPasswordResetSchema: z.ZodType<ForgotPasswordResetInput> = z
  .object({
    email: z.string().trim().email('A valid email is required').max(255),
    otp: z
      .string({ required_error: 'Verification code is required' })
      .trim()
      .regex(/^\d{6}$/, 'Enter the 6-digit code'),
    newPassword: z.string().min(8, 'Password must be at least 8 characters').max(128),
  })
  .strict() as z.ZodType<ForgotPasswordResetInput>;

export const activatePasswordSchema: z.ZodType<ActivatePasswordInput> = z
  .object({
    token: z.string().trim().min(16, 'Invalid activation link').max(256),
    newPassword: z.string().min(8, 'Password must be at least 8 characters').max(128),
  })
  .strict() as z.ZodType<ActivatePasswordInput>;

export const authSchemas = {
  refresh: refreshSchema,
  register: registerSchema,
  registrationOtp: registrationOtpSchema,
  login: loginSchema,
  loginOtpRequest: loginOtpRequestSchema,
  loginOtpVerify: loginOtpVerifySchema,
  forgotPasswordOtp: forgotPasswordOtpSchema,
  forgotPasswordReset: forgotPasswordResetSchema,
  activatePassword: activatePasswordSchema,
} as const;
