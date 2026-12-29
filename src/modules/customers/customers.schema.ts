import { z } from 'zod';
import {
  optionalTenDigitPhoneSchema,
  requiredTenDigitPhoneSchema,
} from '../../utils/phone.utils';
import { PAGINATION } from '../../config/constants';

// ---------------------------------------------------------------------------
// Customers module — tsoa-compatible interfaces (OpenAPI models) + zod schemas
// (runtime validation). tsoa cannot resolve `z.infer` aliases, so the zod
// schemas are annotated with `z.ZodType<XxxInput>` to stay in sync.
// ---------------------------------------------------------------------------

export type CustomerStatus = 'Active' | 'Inactive' | 'Blocked';
export type CustomerSortBy = 'createdAt' | 'name' | 'code' | 'totalSpent' | 'customerSegment';
export type CustomerSortOrder = 'asc' | 'desc';
/** Sort options accepted by GET /api/customers/options. */
export type CustomerOptionOrderBy = 'name' | 'createdDate';

/** Default number of rows returned by GET /api/customers/options. */
export const CUSTOMER_OPTIONS_DEFAULT_LIMIT = 20;

/** Query string for listing customers (shape after zod coercion/defaults). */
export interface ListCustomersQuery {
  /** Page number (1-based). */
  page: number;
  /** Number of records returned per page. */
  limit: number;
  /** Free-text search across name, phone, code, email and contact person. */
  search?: string;
  /** Filter by customer status (Active / Inactive / Blocked). */
  status?: CustomerStatus;
  /** Filter by customer segment (B2B / B2C). */
  customerSegment?: 'B2B' | 'B2C';
  /** Filter by customer type. */
  typeId?: string;
  /** Filter by customer category. */
  categoryId?: string;
  /** Filter by customer tag. */
  tagId?: string;
  /** Filter by zone (locations master). */
  zoneId?: string;
  /** Filter by customer source (lead_sources master). */
  sourceId?: string;
  /** Filter customers who own at least one product in this product category. */
  productCategoryId?: string;
  /** Filter customers who own at least one unit of this catalog product. */
  productId?: string;
  /** Filter customers who have at least one completed service call in this service category. */
  serviceCategory?: string;
  /** Filter by guest customer flag (true = guest only, false = regular only). Default is false. */
  isGuest?: boolean;
  sortBy: CustomerSortBy;
  sortOrder: CustomerSortOrder;
}

/** Tenant-scoped list filter handed to the repository. */
export type CustomerListFilter = ListCustomersQuery & { organizationId: string };

/** Query string for GET /api/customers/options (shape after zod coercion/defaults). */
export interface CustomerOptionsQuery {
  /** Free-text search across name, code and phone. */
  search?: string;
  /**
   * Filter customers by active lifecycle status:
   * - `true`: Returns only customers with status = 'Active'.
   * - `false`: Returns non-active customers (status IN ('Inactive', 'Blocked')).
   * - `undefined` / omitted: Returns all non-deleted customers regardless of active status.
   */
  isActive?: boolean;
  orderBy?: CustomerOptionOrderBy;
  /** When true, includes Guest customers (is_guest = true) alongside regular customers. */
  includeGuests?: boolean;
  /** Max rows returned (1–100, default 20). */
  limit: number;
}

/**
 * Minimal row used to populate customer dropdowns. Only Active, non-deleted
 * customers are returned. Same field names as the supplier `MasterOption`.
 */
export interface CustomerOption {
  id: string;
  code: string;
  name: string;
  phone: string | null;
  isGuest?: boolean;
}

/**
 * Request body for creating a customer (staff or lead conversion). Code
 * (CUS00001 style), totalSpent and productsCount are never accepted - they
 * are allocated/maintained by the system.
 */
export interface CreateCustomerInput {
  /** Customer name (1–255 characters). */
  name: string;
  /** Contact phone (max 20 characters). */
  phone: string;
  /** Customer classification segment: B2C or B2B. */
  customerSegment?: 'B2C' | 'B2B' | string | null;
  /** Trade name / Brand name for B2B commercial entities. */
  tradeName?: string | null;
  contactPerson?: string | null;
  /** Designation / Role for contact person in B2B entity. */
  designation?: string | null;
  /** 10-character PAN number for tax & business compliance. */
  pan?: string | null;
  email?: string | null;
  whatsapp?: string | null;
  gstin?: string | null;
  /** Date of birth (unix seconds). */
  dob?: number | null;
  /** Memorable occasion label; required when specialDate is set. */
  specialDay?: string | null;
  /** Epoch date of the memorable occasion; requires specialDay. */
  specialDate?: number | null;
  notes?: string | null;
  customerTypeId?: string | null;
  customerCategoryId?: string | null;
  customerTagId?: string | null;
  /** Zone (locations master); required when mainArea is set. */
  zoneId?: string | null;
  /** One of the selected zone's main_areas. */
  mainArea?: string | null;
  /** Reuses the lead_sources master. */
  customerSourceId?: string | null;
  customerSourceType?: 'lead_source' | 'referral';
  referralId?: string | null;
  houseNumber?: string | null;
  buildingName?: string | null;
  landmark?: string | null;
  addressArea?: string | null;
  /** 6-digit Indian pincode. */
  pincode?: string | null;
  city?: string | null;
  mapLink?: string | null;
  address?: string | null;
  /** Separate delivery site / plant / warehouse address. */
  siteAddress?: string | null;
  /** Defaults to 'Active' when omitted. */
  status?: CustomerStatus;
  /** Converting lead, when the customer came from the CRM. */
  sourceLeadId?: string | null;
  /** When true, marks the customer as a shadow Guest client (e.g. from Schedule Service Call). */
  isGuest?: boolean;
}

/** Request body for editing a customer (all fields optional; null clears). */
export interface UpdateCustomerInput {
  name?: string;
  phone?: string;
  customerSegment?: 'B2C' | 'B2B';
  tradeName?: string | null;
  contactPerson?: string | null;
  designation?: string | null;
  pan?: string | null;
  email?: string | null;
  whatsapp?: string | null;
  gstin?: string | null;
  dob?: number | null;
  specialDay?: string | null;
  specialDate?: number | null;
  notes?: string | null;
  customerTypeId?: string | null;
  customerCategoryId?: string | null;
  customerTagId?: string | null;
  zoneId?: string | null;
  mainArea?: string | null;
  customerSourceId?: string | null;
  customerSourceType?: 'lead_source' | 'referral';
  referralId?: string | null;
  houseNumber?: string | null;
  buildingName?: string | null;
  landmark?: string | null;
  addressArea?: string | null;
  pincode?: string | null;
  city?: string | null;
  mapLink?: string | null;
  address?: string | null;
  siteAddress?: string | null;
  status?: CustomerStatus;
}

/** Light reference to a customer master (type / category / tag / source). */
export interface CustomerMasterRef {
  id: string;
  name: string;
  color: string | null;
}

/** Zone reference resolved from the locations master. */
export interface CustomerZoneRef {
  id: string;
  name: string;
}

/** Light reference to an attribution referral profile. */
export interface CustomerReferralRef {
  id: string;
  code: string;
  name: string;
}

/**
 * Row returned by GET /api/customers. The list returns the full profile (same
 * shape as the detail response) with all master references resolved via typeorm
 * relations, so nothing is missing from list rows.
 */
export interface CustomerListDto extends CustomerDetailDto {}

/** Paginated customer list (same envelope as the leads/masters lists). */
export interface CustomerListResult {
  totalPages: number;
  totalElements: number;
  pageOffset: number;
  pageSize: number;
  data: CustomerListDto[];
}

/** Full customer profile returned by create/update. */
export interface CustomerDetailDto {
  id: string;
  code: string;
  name: string;
  customerSegment: string | null;
  tradeName: string | null;
  contactPerson: string | null;
  designation: string | null;
  pan: string | null;
  customerType: CustomerMasterRef | null;
  customerCategory: CustomerMasterRef | null;
  customerTag: CustomerMasterRef | null;
  phone: string;
  whatsapp: string | null;
  email: string | null;
  dob: number | null;
  specialDay: string | null;
  specialDate: number | null;
  notes: string | null;
  gstin: string | null;
  zone: CustomerZoneRef | null;
  mainArea: string | null;
  customerSourceType: 'lead_source' | 'referral';
  customerSource: CustomerMasterRef | null;
  referral: CustomerReferralRef | null;
  houseNumber: string | null;
  buildingName: string | null;
  landmark: string | null;
  addressArea: string | null;
  pincode: string | null;
  city: string | null;
  mapLink: string | null;
  address: string | null;
  siteAddress: string | null;
  status: CustomerStatus;
  sourceLeadId: string | null;
  sourceLeadCode?: string | null;
  totalSpent: number;
  productsCount: number;
  isGuest?: boolean;
  productCategoryNames?: string[];
  nextServiceDate?: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface CustomerStatusCount {
  status: CustomerStatus;
  count: number;
}

export interface CustomerTypeCount {
  id: string;
  name: string;
  count: number;
}

/** Payload returned by GET /api/customers/stats. */
export interface CustomerStats {
  /** Non-deleted customers in the organization. */
  total: number;
  /** Total guest customers in the organization. */
  guestTotal?: number;
  byStatus: CustomerStatusCount[];
  byType: CustomerTypeCount[];
  /** SUM(customers.total_spent) across non-deleted customers. */
  totalSpent: number;
  /** SUM(customers.products_count) across non-deleted customers. */
  productsSold: number;
  /** Customers created in the last 30 days. */
  newThisMonth: number;
}

// ---------------------------------------------------------------------------
// Zod schemas (runtime validation used by the validate() middleware)
// ---------------------------------------------------------------------------

const optionalNullableText = (max?: number) =>
  max === undefined ? z.string().nullable().optional() : z.string().max(max).nullable().optional();

const optionalNullableEpoch = z.number().int().min(0).nullable().optional();

export const listCustomersQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(PAGINATION.DEFAULT_PAGE),
    limit: z.coerce
      .number()
      .int()
      .min(1)
      .max(PAGINATION.MAX_LIMIT)
      .default(PAGINATION.DEFAULT_LIMIT),
    search: z.string().min(1).max(255).optional(),
    status: z.enum(['Active', 'Inactive', 'Blocked']).optional(),
    customerSegment: z.enum(['B2B', 'B2C']).optional(),
    typeId: z.string().uuid().optional(),
    categoryId: z.string().uuid().optional(),
    tagId: z.string().uuid().optional(),
    zoneId: z.string().uuid().optional(),
    sourceId: z.string().uuid().optional(),
    productCategoryId: z.string().uuid().optional(),
    productId: z.string().uuid().optional(),
    serviceCategory: z.string().trim().min(1).max(120).optional(),
    isGuest: z
      .union([
        z.boolean(),
        z.enum(['true', 'false']).transform((val) => val === 'true'),
      ])
      .optional(),
    sortBy: z
      .enum(['createdAt', 'name', 'code', 'totalSpent', 'customerSegment'])
      .default('createdAt'),
    sortOrder: z.enum(['asc', 'desc']).default('desc'),
  })
  .strict();

export const customerOptionsQuerySchema = z
  .object({
    search: z.string().max(255).optional(),
    isActive: z
      .union([
        z.boolean(),
        z.enum(['true', 'false']).transform((val) => val === 'true'),
      ])
      .optional(),
    orderBy: z.enum(['name', 'createdDate']).optional(),
    includeGuests: z
      .union([
        z.boolean(),
        z.enum(['true', 'false']).transform((val) => val === 'true'),
      ])
      .optional(),
    limit: z.coerce
      .number()
      .int()
      .min(1)
      .max(PAGINATION.MAX_LIMIT)
      .default(CUSTOMER_OPTIONS_DEFAULT_LIMIT),
  })
  .strip();

export const createCustomerSchema: z.ZodType<CreateCustomerInput> = z
  .object({
    name: z.string().min(1, 'Customer name is required').max(255),
    phone: requiredTenDigitPhoneSchema('Phone'),
    customerSegment: z.enum(['B2C', 'B2B']).nullable().optional(),
    tradeName: optionalNullableText(255),
    contactPerson: optionalNullableText(255),
    designation: optionalNullableText(255),
    pan: z.string().max(10).nullable().optional(),
    email: optionalNullableText(255),
    whatsapp: optionalTenDigitPhoneSchema('WhatsApp number'),
    gstin: z.string().max(15).nullable().optional(),
    dob: optionalNullableEpoch,
    specialDay: optionalNullableText(255),
    specialDate: optionalNullableEpoch,
    notes: optionalNullableText(),
    customerTypeId: z.string().uuid().nullable().optional(),
    customerCategoryId: z.string().uuid().nullable().optional(),
    customerTagId: z.string().uuid().nullable().optional(),
    zoneId: z.string().uuid().nullable().optional(),
    mainArea: optionalNullableText(),
    customerSourceId: z.string().uuid().nullable().optional(),
    customerSourceType: z.enum(['lead_source', 'referral']).optional(),
    referralId: z.string().uuid().nullable().optional(),
    houseNumber: optionalNullableText(),
    buildingName: optionalNullableText(),
    landmark: optionalNullableText(),
    addressArea: optionalNullableText(),
    pincode: z
      .string()
      .regex(/^[0-9]{6}$/, 'Pincode must be exactly 6 digits')
      .nullable()
      .optional(),
    city: optionalNullableText(),
    mapLink: optionalNullableText(),
    address: optionalNullableText(),
    siteAddress: optionalNullableText(),
    status: z.enum(['Active', 'Inactive', 'Blocked']).optional(),
    sourceLeadId: z.string().uuid().nullable().optional(),
    isGuest: z.boolean().optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.specialDate !== undefined && value.specialDate !== null && !value.specialDay) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['specialDay'],
        message: 'specialDay is required when specialDate is set',
      });
    }
    if (value.mainArea !== undefined && value.mainArea !== null && !value.zoneId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['zoneId'],
        message: 'zoneId is required when mainArea is set',
      });
    }
  }) as z.ZodType<CreateCustomerInput>;

export const updateCustomerSchema: z.ZodType<UpdateCustomerInput> = z
  .object({
    name: z.string().min(1).max(255).optional(),
    phone: requiredTenDigitPhoneSchema('Phone').optional(),
    customerSegment: z.enum(['B2C', 'B2B']).optional(),
    tradeName: optionalNullableText(255),
    contactPerson: optionalNullableText(255),
    designation: optionalNullableText(255),
    pan: z.string().max(10).nullable().optional(),
    email: optionalNullableText(255),
    whatsapp: optionalTenDigitPhoneSchema('WhatsApp number'),
    gstin: z.string().max(15).nullable().optional(),
    dob: optionalNullableEpoch,
    specialDay: optionalNullableText(255),
    specialDate: optionalNullableEpoch,
    notes: optionalNullableText(),
    customerTypeId: z.string().uuid().nullable().optional(),
    customerCategoryId: z.string().uuid().nullable().optional(),
    customerTagId: z.string().uuid().nullable().optional(),
    zoneId: z.string().uuid().nullable().optional(),
    mainArea: optionalNullableText(),
    customerSourceId: z.string().uuid().nullable().optional(),
    customerSourceType: z.enum(['lead_source', 'referral']).optional(),
    referralId: z.string().uuid().nullable().optional(),
    houseNumber: optionalNullableText(),
    buildingName: optionalNullableText(),
    landmark: optionalNullableText(),
    addressArea: optionalNullableText(),
    pincode: z
      .string()
      .regex(/^[0-9]{6}$/, 'Pincode must be exactly 6 digits')
      .nullable()
      .optional(),
    city: optionalNullableText(),
    mapLink: optionalNullableText(),
    address: optionalNullableText(),
    siteAddress: optionalNullableText(),
    status: z.enum(['Active', 'Inactive', 'Blocked']).optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.specialDate !== undefined && value.specialDate !== null && !value.specialDay) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['specialDay'],
        message: 'specialDay is required when specialDate is set',
      });
    }
  }) as z.ZodType<UpdateCustomerInput>;

export const customerIdParamsSchema = z
  .object({
    id: z.string().uuid('A valid customer id is required'),
  })
  .strict();

/** Convenience barrel of all schemas used by the validation middleware. */
export const customersSchemas = {
  list: listCustomersQuerySchema,
  options: customerOptionsQuerySchema,
  create: createCustomerSchema,
  update: updateCustomerSchema,
  idParams: customerIdParamsSchema,
} as const;
