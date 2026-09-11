import { z } from 'zod';
import { PAGINATION } from '../../config/constants';
import { MasterResourceKey } from './masters.config';

/** Query string for listing / paginating master rows. */
export interface ListMastersQuery {
  /** Page number (1-based). */
  page: number;
  /** Number of records returned per page. */
  limit: number;
  /** Optional free-text search on code or name. */
  search?: string;
  /** Optional active-flag filter. */
  isActive?: boolean;
}

/** Request body for creating a master row. Extra fields apply to specific resources. */
export interface CreateMasterInput {
  /** Unique code within the organization (1–50 characters). */
  code: string;
  /** Display name (1–255 characters). */
  name: string;
  /** Optional description. */
  description?: string | null;
  /** Sort order (>= 0). */
  displayOrder?: number;
  /** Optional hex or token color. */
  color?: string | null;
  /** Optional icon token. */
  icon?: string | null;
  /** Whether this row is the default choice. */
  isDefault?: boolean;
  /** Whether this row is active. */
  isActive?: boolean;
  /** Location main areas (locations only). */
  mainAreas?: string[] | null;
  /** Lead source reference person (lead-sources only). */
  referencePerson?: string | null;
  /** Lead source reference phone (lead-sources only). */
  referencePhone?: string | null;
}

/** Request body for updating a master row (all fields optional). */
export interface UpdateMasterInput {
  code?: string;
  name?: string;
  description?: string | null;
  displayOrder?: number;
  color?: string | null;
  icon?: string | null;
  isDefault?: boolean;
  isActive?: boolean;
  mainAreas?: string[] | null;
  referencePerson?: string | null;
  referencePhone?: string | null;
}

/** Path params for a single master row. */
export interface MasterIdParams {
  /** Row UUID. */
  id: string;
}

/** Tenant-scoped master row returned by CRUD endpoints. */
export interface MasterRecord {
  organizationId: string;
  code: string;
  name: string;
  description: string | null;
  displayOrder: number;
  color: string | null;
  icon: string | null;
  isDefault: boolean;
  isActive: boolean;
  createdDate: number;
  updatedDate: number;
  createdBy: string | null;
  updatedBy: string | null;
  locationId?: string;
  colorId?: string;
  customerCategoryId?: string;
  customerTypeId?: string;
  customerTagId?: string;
  leadSourceId?: string;
  leadStatusId?: string;
  followUpTypeId?: string;
  followUpResultId?: string;
  priorityId?: string;
  lostReasonId?: string;
  brandId?: string;
  unitId?: string;
  mainAreas?: string[] | null;
  referencePerson?: string | null;
  referencePhone?: string | null;
}

/** Paginated master list. */
export interface MasterListResult {
  totalPages: number;
  totalElements: number;
  pageOffset: number;
  pageSize: number;
  data: MasterRecord[];
}

/** One master_audit_log row. */
export interface MasterAuditRecord {
  auditId: string;
  organizationId: string;
  masterTable: string;
  recordId: string;
  action: 'INSERT' | 'UPDATE' | 'DELETE';
  fieldChanges: Record<string, { old: unknown; new: unknown }> | null;
  performedBy: string | null;
  performedDate: number;
}

const optionalBooleanQuery = z
  .union([z.literal(true), z.literal(false), z.enum(['true', 'false', '1', '0'])])
  .optional()
  .transform((value) => {
    if (value === undefined) {
      return undefined;
    }
    if (value === true || value === 'true' || value === '1') {
      return true;
    }
    return false;
  });

export const listMastersQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(PAGINATION.DEFAULT_PAGE),
  limit: z.coerce.number().int().min(1).max(PAGINATION.MAX_LIMIT).default(PAGINATION.DEFAULT_LIMIT),
  search: z.string().optional(),
  isActive: optionalBooleanQuery,
});

export const masterIdParamsSchema: z.ZodType<MasterIdParams> = z.object({
  id: z.string().uuid('A valid id is required'),
});

const genericCreateShape = {
  code: z.string().min(1, 'Code is required').max(50),
  name: z.string().min(1, 'Name is required').max(255),
  description: z.string().nullable().optional(),
  displayOrder: z.number().int().min(0).optional(),
  color: z.string().max(20).nullable().optional(),
  icon: z.string().max(50).nullable().optional(),
  isDefault: z.boolean().optional(),
  isActive: z.boolean().optional(),
};

const genericUpdateShape = {
  code: z.string().min(1).max(50).optional(),
  name: z.string().min(1).max(255).optional(),
  description: z.string().nullable().optional(),
  displayOrder: z.number().int().min(0).optional(),
  color: z.string().max(20).nullable().optional(),
  icon: z.string().max(50).nullable().optional(),
  isDefault: z.boolean().optional(),
  isActive: z.boolean().optional(),
};

export const createMasterSchema: z.ZodType<CreateMasterInput> = z.object(genericCreateShape);

export const updateMasterSchema: z.ZodType<UpdateMasterInput> = z.object(genericUpdateShape);

export const createLocationSchema: z.ZodType<CreateMasterInput> = z.object({
  ...genericCreateShape,
  mainAreas: z.array(z.string()).nullable().optional(),
});

export const updateLocationSchema: z.ZodType<UpdateMasterInput> = z.object({
  ...genericUpdateShape,
  mainAreas: z.array(z.string()).nullable().optional(),
});

export const createLeadSourceSchema: z.ZodType<CreateMasterInput> = z.object({
  ...genericCreateShape,
  referencePerson: z.string().max(150).nullable().optional(),
  referencePhone: z.string().max(20).nullable().optional(),
});

export const updateLeadSourceSchema: z.ZodType<UpdateMasterInput> = z.object({
  ...genericUpdateShape,
  referencePerson: z.string().max(150).nullable().optional(),
  referencePhone: z.string().max(20).nullable().optional(),
});

export interface MasterRouteSchemas {
  create: z.ZodType<CreateMasterInput>;
  update: z.ZodType<UpdateMasterInput>;
}

export function schemasForResource(resource: MasterResourceKey): MasterRouteSchemas {
  if (resource === 'locations') {
    return { create: createLocationSchema, update: updateLocationSchema };
  }
  if (resource === 'lead-sources') {
    return { create: createLeadSourceSchema, update: updateLeadSourceSchema };
  }
  return { create: createMasterSchema, update: updateMasterSchema };
}

export const mastersSchemas = {
  create: createMasterSchema,
  update: updateMasterSchema,
  list: listMastersQuerySchema,
  idParams: masterIdParamsSchema,
} as const;
