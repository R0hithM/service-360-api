import { z } from 'zod';

export interface SecurityRoleDto {
  id: string;
  code: string;
  name: string;
  description: string | null;
  color: string;
  isPermanent: boolean;
  isActive: boolean;
  userCount: number;
  permissions: string[];
  createdAt: number;
  updatedAt: number;
}

export interface SecurityRoleOptionDto {
  id: string;
  code: string;
  name: string;
  color: string;
  isPermanent: boolean;
}

export interface PermissionCatalogItemDto {
  id: string;
  code: string;
  name: string;
  description: string | null;
  module: string;
}

export interface CreateSecurityRoleInput {
  name: string;
  description?: string | null;
  color?: string;
  permissions: string[];
}

export interface UpdateSecurityRoleInput {
  name?: string;
  description?: string | null;
  color?: string;
  isActive?: boolean;
}

export interface UpdateSecurityRolePermissionsInput {
  permissions: string[];
}

export const createSecurityRoleSchema: z.ZodType<CreateSecurityRoleInput> = z
  .object({
    name: z.string().trim().min(1, 'Role name is required').max(100),
    description: z.string().max(1000).nullable().optional(),
    color: z.string().regex(/^#[0-9A-Fa-f]{6}$/, 'Invalid hex color').optional(),
    permissions: z.array(z.string().min(1)).default([]),
  })
  .strict() as z.ZodType<CreateSecurityRoleInput>;

export const updateSecurityRoleSchema: z.ZodType<UpdateSecurityRoleInput> = z
  .object({
    name: z.string().trim().min(1).max(100).optional(),
    description: z.string().max(1000).nullable().optional(),
    color: z.string().regex(/^#[0-9A-Fa-f]{6}$/, 'Invalid hex color').optional(),
    isActive: z.boolean().optional(),
  })
  .strict() as z.ZodType<UpdateSecurityRoleInput>;

export const updateSecurityRolePermissionsSchema: z.ZodType<UpdateSecurityRolePermissionsInput> = z
  .object({
    permissions: z.array(z.string().min(1)),
  })
  .strict() as z.ZodType<UpdateSecurityRolePermissionsInput>;

export const securityRolesSchemas = {
  create: createSecurityRoleSchema,
  update: updateSecurityRoleSchema,
  updatePermissions: updateSecurityRolePermissionsSchema,
} as const;
