import { z } from 'zod';
import {
  optionalTenDigitPhoneSchema,
  requiredTenDigitPhoneSchema,
} from '../../utils/phone.utils';
import { PAGINATION } from '../../config/constants';

// ---------------------------------------------------------------------------
// Staff module – tsoa-compatible interfaces (OpenAPI models) + zod schemas
// (runtime validation). tsoa cannot resolve `z.infer` aliases, so the zod
// schemas are annotated with `z.ZodType<XxxInput>` to stay in sync.
// ---------------------------------------------------------------------------

export type StaffType = 'Field Agent' | 'Office / Sales Staff';
export type StaffSortBy = 'createdAt' | 'name' | 'code' | 'joiningDate' | 'monthlyBaseSalary';
export type StaffSortOrder = 'asc' | 'desc';

/** Query string for listing staff (shape after zod coercion/defaults). */
export interface ListStaffQuery {
  /** Page number (1-based). */
  page: number;
  /** Number of records returned per page. */
  limit: number;
  /** Free-text search across name, phone, code and email. */
  search?: string;
  /** Filter by staff type. */
  staffType?: StaffType;
  /** Filter by role. */
  roleId?: string;
  /** Filter by active flag. */
  isActive?: boolean;
  sortBy: StaffSortBy;
  sortOrder: StaffSortOrder;
}

/** Tenant-scoped list filter handed to the repository. */
export type StaffListFilter = ListStaffQuery & { organizationId: string };

/**
 * Request body for creating a staff member. Code (STF00001 style) is never
 * accepted - it is allocated by the system.
 */
export interface CreateStaffInput {
  /** Staff name (1–255 characters). */
  name: string;
  /** Contact phone (max 20 characters). Unique per organization. */
  phone: string;
  email?: string | null;
  /** Emergency contact phone (max 20 characters). */
  emergencyContact?: string | null;
  residentialAddress?: string | null;
  /** Defaults to 'Field Agent' when omitted. */
  staffType?: StaffType;
  /** Role belonging to the same organization. */
  roleId: string;
  /** Joining date (unix seconds). */
  joiningDate?: number | null;
  /** Years of experience (0–999.9). */
  experienceYears?: number | null;
  /** Monthly base salary in INR. Defaults to 0. */
  monthlyBaseSalary?: number;
  /** Daily shift start, HH:mm or HH:mm:ss. Defaults to 09:00:00. */
  shiftStartTime?: string | null;
  /** Daily shift end, HH:mm or HH:mm:ss. Defaults to 18:00:00. */
  shiftEndTime?: string | null;
  /** Defaults to 8. */
  dailyWorkingHours?: number | null;
  /** Defaults to 4. */
  monthlyWeekOffs?: number;
  notes?: string | null;
  reportsTo?: string | null;
  bloodGroup?: string | null;
  skills?: string[] | null;
  /** Defaults to true when omitted. */
  isActive?: boolean;
  /** Optional initial Staff Portal password (auto-generated if omitted). */
  portalPassword?: string | null;
  /** Attendance geofencing policy: 'everywhere' (default) or 'restricted'. */
  geofenceMode?: 'everywhere' | 'restricted';
  /** Assigned geofence location IDs when geofenceMode === 'restricted'. */
  geofenceLocationIds?: string[];
}

/** Request body for editing a staff member (all fields optional; null clears). */
export interface UpdateStaffInput {
  name?: string;
  phone?: string;
  email?: string | null;
  emergencyContact?: string | null;
  residentialAddress?: string | null;
  staffType?: StaffType;
  roleId?: string;
  joiningDate?: number | null;
  experienceYears?: number | null;
  monthlyBaseSalary?: number;
  shiftStartTime?: string | null;
  shiftEndTime?: string | null;
  dailyWorkingHours?: number | null;
  monthlyWeekOffs?: number;
  notes?: string | null;
  reportsTo?: string | null;
  bloodGroup?: string | null;
  skills?: string[] | null;
  isActive?: boolean;
  geofenceMode?: 'everywhere' | 'restricted';
  geofenceLocationIds?: string[];
}

/** Role reference resolved from the roles table. */
export interface StaffRoleRef {
  id: string;
  name: string;
}

/**
 * Row returned by GET /api/staff. The list returns the full profile (same
 * shape as the detail response) with the role resolved via a typeorm relation.
 */
export interface StaffListDto extends StaffDetailDto {}

/** Paginated staff list (same envelope as the customers/quotations lists). */
export interface StaffListResult {
  totalPages: number;
  totalElements: number;
  pageOffset: number;
  pageSize: number;
  data: StaffListDto[];
}

/** Full staff profile returned by get/create/update. */
export interface StaffDetailDto {
  id: string;
  code: string;
  name: string;
  phone: string;
  email: string | null;
  emergencyContact: string | null;
  residentialAddress: string | null;
  staffType: StaffType;
  role: StaffRoleRef;
  joiningDate: number | null;
  experienceYears: number | null;
  monthlyBaseSalary: number;
  /** HH:mm:ss, or null when cleared. */
  shiftStartTime: string | null;
  /** HH:mm:ss, or null when cleared. */
  shiftEndTime: string | null;
  isOnDuty?: boolean;
  todayDutyStatus?: 'On Duty' | 'On Break' | 'Off Duty';
  dailyWorkingHours: number | null;
  monthlyWeekOffs: number;
  notes: string | null;
  reportsTo: string | null;
  bloodGroup: string | null;
  skills: string[];
  isActive: boolean;
  geofenceMode?: 'everywhere' | 'restricted';
  geofenceLocations?: Array<{
    id: string;
    code: string;
    name: string;
    radiusMeters: number;
    isEverywhere: boolean;
  }>;
  portalCredentials?: { email: string; password: string } | null;
  createdAt: number;
  updatedAt: number;
}

export interface StaffTypeCount {
  staffType: StaffType;
  count: number;
}

/**
 * Minimal, unpaginated row used to populate UI staff dropdowns. Only active,
 * non-deleted staff are ever returned by the options endpoint, so `isActive`
 * is intentionally omitted to keep the payload small.
 */
export interface StaffOption {
  id: string;
  /** Staff code (STF00001 style) so the UI can label options like "STF00001 — Name". */
  code: string;
  name: string;
  /** Contact phone, included to disambiguate duplicate names. */
  phone: string;
  /** Staff email address, when configured, for pre-filling user registration. */
  email: string | null;
  staffType: StaffType;
  /** Role reference so the UI can group or badge the options. */
  role: StaffRoleRef;
  hasPortalAccount?: boolean;
  hasErpAccess?: boolean;
}

/** Query string for the lightweight staff options endpoint (no pagination). */
export interface StaffOptionsQuery {
  /** Free-text search across name, phone, code and email. */
  search?: string;
  /** Filter by staff type. */
  staffType?: StaffType;
  /** Filter by role. */
  roleId?: string;
  /** When true, returns only active staff not yet assigned an ERP security role. */
  forErpRegistration?: boolean;
}

/** Tenant-scoped options filter handed to the repository. */
export type StaffOptionsFilter = StaffOptionsQuery & { organizationId: string };

/** Payload returned by GET /api/staff/stats. */
export interface StaffStats {
  /** Non-deleted staff in the organization. */
  total: number;
  /** Non-deleted staff with is_active = true. */
  active: number;
  /** Non-deleted staff with is_active = false. */
  inactive: number;
  byStaffType: StaffTypeCount[];
  /** Staff created in the last 30 days. */
  newThisMonth: number;
}

// ---------------------------------------------------------------------------
// Zod schemas (runtime validation used by the validate() middleware)
// ---------------------------------------------------------------------------

const STAFF_TYPES = ['Field Agent', 'Office / Sales Staff'] as const;

/** HH:mm or HH:mm:ss (24-hour). Stored as HH:mm:ss. */
const SHIFT_TIME = /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/;

const optionalNullableText = (max?: number) =>
  max === undefined ? z.string().nullable().optional() : z.string().max(max).nullable().optional();

const optionalNullableEpoch = z.number().int().min(0).nullable().optional();

const optionalShiftTime = z
  .string()
  .regex(SHIFT_TIME, 'Time must be HH:mm or HH:mm:ss')
  .nullable()
  .optional();

const experienceYears = z.number().min(0).max(999.9).nullable().optional();

const dailyWorkingHours = z.number().min(0).max(99.99).nullable().optional();

const monthlyBaseSalary = z.number().min(0);

const monthlyWeekOffs = z.number().int().min(0);

export const listStaffQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(PAGINATION.DEFAULT_PAGE),
    limit: z.coerce
      .number()
      .int()
      .min(1)
      .max(PAGINATION.MAX_LIMIT)
      .default(PAGINATION.DEFAULT_LIMIT),
    search: z.string().min(1).max(255).optional(),
    staffType: z.enum(STAFF_TYPES).optional(),
    roleId: z.string().uuid().optional(),
    isActive: z
      .enum(['true', 'false'])
      .optional()
      .transform((value) => (value === undefined ? undefined : value === 'true')),
    sortBy: z
      .enum(['createdAt', 'name', 'code', 'joiningDate', 'monthlyBaseSalary'])
      .default('createdAt'),
    sortOrder: z.enum(['asc', 'desc']).default('desc'),
  })
  .strict();

/**
 * Query string for the lightweight `/options` endpoint. Returns only active,
 * non-deleted staff (server-enforced), so there is no `isActive` filter here.
 * Results are always ordered by name, so there are no sort params either.
 */
export const staffOptionsQuerySchema = z
  .object({
    search: z.string().min(1).max(255).optional(),
    staffType: z.enum(STAFF_TYPES).optional(),
    roleId: z.string().uuid().optional(),
    forErpRegistration: z
      .enum(['true', 'false'])
      .optional()
      .transform((value) => (value === undefined ? undefined : value === 'true')),
  })
  .strict();

export const createStaffSchema: z.ZodType<CreateStaffInput> = z
  .object({
    name: z.string().min(1, 'Staff name is required').max(255),
    phone: requiredTenDigitPhoneSchema('Phone'),
    email: optionalNullableText(255),
    emergencyContact: optionalTenDigitPhoneSchema('Emergency contact'),
    residentialAddress: optionalNullableText(),
    staffType: z.enum(STAFF_TYPES).optional(),
    roleId: z.string().uuid('A valid role id is required'),
    joiningDate: optionalNullableEpoch,
    experienceYears,
    monthlyBaseSalary: monthlyBaseSalary.optional(),
    shiftStartTime: optionalShiftTime,
    shiftEndTime: optionalShiftTime,
    dailyWorkingHours,
    monthlyWeekOffs: monthlyWeekOffs.optional(),
    notes: optionalNullableText(),
    reportsTo: optionalNullableText(200),
    bloodGroup: optionalNullableText(20),
    skills: z.array(z.string().trim().min(1).max(100)).max(50).nullable().optional(),
    isActive: z.boolean().optional(),
    portalPassword: z.string().min(6, 'Password must be at least 6 characters').max(128).nullable().optional(),
    geofenceMode: z.enum(['everywhere', 'restricted']).optional().default('everywhere'),
    geofenceLocationIds: z.array(z.string().uuid()).max(50).optional().default([]),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (data.geofenceMode === 'restricted' && (!data.geofenceLocationIds || data.geofenceLocationIds.length === 0)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['geofenceLocationIds'],
        message: 'Select at least one geofence location when restricted mode is enabled.',
      });
    }
  }) as z.ZodType<CreateStaffInput>;

export const updateStaffSchema: z.ZodType<UpdateStaffInput> = z
  .object({
    name: z.string().min(1).max(255).optional(),
    phone: requiredTenDigitPhoneSchema('Phone').optional(),
    email: optionalNullableText(255),
    emergencyContact: optionalTenDigitPhoneSchema('Emergency contact'),
    residentialAddress: optionalNullableText(),
    staffType: z.enum(STAFF_TYPES).optional(),
    roleId: z.string().uuid().optional(),
    joiningDate: optionalNullableEpoch,
    experienceYears,
    monthlyBaseSalary: monthlyBaseSalary.optional(),
    shiftStartTime: optionalShiftTime,
    shiftEndTime: optionalShiftTime,
    dailyWorkingHours,
    monthlyWeekOffs: monthlyWeekOffs.optional(),
    notes: optionalNullableText(),
    reportsTo: optionalNullableText(200),
    bloodGroup: optionalNullableText(20),
    skills: z.array(z.string().trim().min(1).max(100)).max(50).nullable().optional(),
    isActive: z.boolean().optional(),
    geofenceMode: z.enum(['everywhere', 'restricted']).optional(),
    geofenceLocationIds: z.array(z.string().uuid()).max(50).optional(),
  })
  .strict() as z.ZodType<UpdateStaffInput>;

export const staffIdParamsSchema = z
  .object({
    id: z.string().uuid('A valid staff member id is required'),
  })
  .strict();

export const settleStaffCashSchema = z
  .object({
    submittedCash: z.coerce.number().min(0).default(0),
    submittedUpi: z.coerce.number().min(0).default(0),
    shortfallReason: optionalNullableText(255),
    settlementNotes: optionalNullableText(1000),
    allocations: z
      .array(
        z
          .object({
            serviceRequestId: z.string().uuid(),
            amount: z.coerce.number().positive(),
          })
          .strict(),
      )
      .optional(),
  })
  .strict();

/** Convenience barrel of all schemas used by the validation middleware. */
export const staffSchemas = {
  list: listStaffQuerySchema,
  options: staffOptionsQuerySchema,
  create: createStaffSchema,
  update: updateStaffSchema,
  idParams: staffIdParamsSchema,
  settleCash: settleStaffCashSchema,
} as const;
