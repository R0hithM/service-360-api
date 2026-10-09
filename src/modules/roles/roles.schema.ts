import { z } from 'zod';

// ---------------------------------------------------------------------------
// Roles module – tsoa-compatible interfaces (OpenAPI models) + zod schemas
// (runtime validation). tsoa cannot resolve `z.infer` aliases, so the zod
// schemas are annotated with `z.ZodType<XxxInput>` to stay in sync.
//
// NOTE: `isSystem` is intentionally NOT accepted in create/update payloads.
// System roles are only seeded at organization creation (auth register flow)
// or set manually in the database; the API always creates non-system roles.
// ---------------------------------------------------------------------------

/** Request body for creating a custom (non-system) role. */
export interface CreateRoleInput {
  /** Role name (1–100 characters, unique per organization). */
  name: string;
  description?: string | null;
  /** Defaults to true when omitted. */
  isActive?: boolean;
}

/** Request body for editing a custom role (all fields optional). */
export interface UpdateRoleInput {
  name?: string;
  description?: string | null;
  isActive?: boolean;
}

/** Row returned by GET /api/roles and the create/update endpoints. */
export interface RoleDto {
  id: string;
  name: string;
  description: string | null;
  /** True for roles seeded at organization creation (not editable via API). */
  isSystem: boolean;
  isActive: boolean;
  createdAt: number;
  updatedAt: number;
}

export const createRoleSchema: z.ZodType<CreateRoleInput> = z
  .object({
    name: z
      .string()
      .min(1, 'Role name is required')
      .max(100, 'Role name must be at most 100 characters'),
    description: z.string().nullable().optional(),
    isActive: z.boolean().optional(),
  })
  .strict() as z.ZodType<CreateRoleInput>;

export const updateRoleSchema: z.ZodType<UpdateRoleInput> = z
  .object({
    name: z
      .string()
      .min(1, 'Role name cannot be empty')
      .max(100, 'Role name must be at most 100 characters')
      .optional(),
    description: z.string().nullable().optional(),
    isActive: z.boolean().optional(),
  })
  .strict() as z.ZodType<UpdateRoleInput>;

export const roleIdParamsSchema = z
  .object({
    id: z.string().uuid('A valid role id is required'),
  })
  .strict();

/** Convenience barrel of all schemas used by the validation middleware. */
export const rolesSchemas = {
  create: createRoleSchema,
  update: updateRoleSchema,
  idParams: roleIdParamsSchema,
} as const;
