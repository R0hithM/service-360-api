import { z } from 'zod';
import { PAGINATION } from '../../config/constants';

export interface ListUsersQuery {
  page: number;
  limit: number;
  search?: string;
}

export interface UserSecurityRoleRef {
  id: string;
  code: string;
  name: string;
  color: string;
  isPermanent: boolean;
}

export interface UserDto {
  id: string;
  userId: string;
  fullName: string;
  email: string;
  mobileNumber: string | null;
  staffMemberId: string | null;
  staffCode: string | null;
  staffPhone: string | null;
  securityRoleId: string | null;
  securityRole: UserSecurityRoleRef | null;
  isActive: boolean;
  lastLoginDate: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface CreateUserInput {
  fullName: string;
  email: string;
  password?: string;
  securityRoleId: string;
  staffMemberId?: string | null;
  isActive?: boolean;
}

export interface UpdateUserInput {
  fullName?: string;
  email?: string;
  securityRoleId?: string;
  isActive?: boolean;
}

export interface ResetUserPasswordInput {
  password: string;
}

export const listUsersQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(PAGINATION.DEFAULT_PAGE),
    limit: z.coerce.number().int().min(1).max(PAGINATION.MAX_LIMIT).default(PAGINATION.DEFAULT_LIMIT),
    search: z.string().optional(),
  })
  .strict();

export const createUserSchema: z.ZodType<CreateUserInput> = z
  .object({
    fullName: z.string().trim().min(1, 'Full name is required').max(200),
    email: z.string().trim().email('A valid email is required'),
    password: z.string().min(6, 'Password must be at least 6 characters').max(128).optional(),
    securityRoleId: z.string().uuid('Valid securityRoleId is required'),
    staffMemberId: z.string().uuid().nullable().optional(),
    isActive: z.boolean().optional(),
  })
  .strict() as z.ZodType<CreateUserInput>;

export const updateUserSchema: z.ZodType<UpdateUserInput> = z
  .object({
    fullName: z.string().trim().min(1).max(200).optional(),
    email: z.string().trim().email().optional(),
    securityRoleId: z.string().uuid().optional(),
    isActive: z.boolean().optional(),
  })
  .strict() as z.ZodType<UpdateUserInput>;

export const resetUserPasswordSchema: z.ZodType<ResetUserPasswordInput> = z
  .object({
    password: z.string().min(6, 'Password must be at least 6 characters').max(128),
  })
  .strict() as z.ZodType<ResetUserPasswordInput>;

export const usersSchemas = {
  create: createUserSchema,
  update: updateUserSchema,
  resetPassword: resetUserPasswordSchema,
  list: listUsersQuerySchema,
} as const;
