import { z } from 'zod';
import { PAGINATION } from '../../config/constants';

// ---------------------------------------------------------------------------
// Users module – Zod schemas (runtime validation)
// ---------------------------------------------------------------------------


// ---------------------------------------------------------------------------
// tsoa-compatible interfaces (OpenAPI models)
// ---------------------------------------------------------------------------
// tsoa generates the Swagger/OpenAPI request models by introspecting these
// interfaces — it CANNOT resolve `z.infer<typeof ...>` aliases (that was the
// cause of the "No matching model found for referenced type createUserSchema"
// error). The zod schemas below are therefore annotated with
// `z.ZodType<XxxInput>` so the runtime validation can never drift away from
// the model tsoa exposes.

/** Query string for listing / paginating users. */
export interface ListUsersQuery {
  /** Page number (1-based). */
  page: number;
  /** Number of records returned per page. */
  limit: number;
  /** Optional free-text search term. */
  search?: string;
}

/** Request body for creating a user. */
export interface CreateUserInput {
  /** First name (1–100 characters). */
  firstName: string;
  /** Last name (1–100 characters). */
  lastName: string;
  /** A valid email address. */
  email: string;
}

/** Request body for updating a user (all fields optional). */
export interface UpdateUserInput {
  /** First name (1–100 characters). */
  firstName?: string;
  /** Last name (1–100 characters). */
  lastName?: string;
  /** A valid email address. */
  email?: string;
  /** Whether the user account is active. */
  isActive?: boolean;
}


// ---------------------------------------------------------------------------
// Zod schemas (runtime validation)
// ---------------------------------------------------------------------------

export const listUsersQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(PAGINATION.DEFAULT_PAGE),
  limit: z.coerce.number().int().min(1).max(PAGINATION.MAX_LIMIT).default(PAGINATION.DEFAULT_LIMIT),
  search: z.string().optional(),
});

export const createUserSchema: z.ZodType<CreateUserInput> = z.object({
  firstName: z.string().min(1, 'First name is required').max(100),
  lastName: z.string().min(1, 'Last name is required').max(100),
  email: z.string().email('A valid email is required'),
});

export const updateUserSchema: z.ZodType<UpdateUserInput> = z.object({
  firstName: z.string().min(1).max(100).optional(),
  lastName: z.string().min(1).max(100).optional(),
  email: z.string().email().optional(),
  isActive: z.boolean().optional(),
});

/** Convenience barrel of all schemas used by the validation middleware. */
export const usersSchemas = {
  create: createUserSchema,
  update: updateUserSchema,
  list: listUsersQuerySchema,
} as const;