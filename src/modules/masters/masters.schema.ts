import { z } from 'zod';
import { optionalTenDigitPhoneSchema } from '../../utils/phone.utils';
import { PAGINATION } from '../../config/constants';
import { MasterResourceKey } from './masters.config';

/** Query string for listing / paginating master rows. */
export interface ListMastersQuery {
  page: number;
  limit: number;
  search?: string;
  isActive?: boolean;
}

export type BarcodeOption = 'auto' | 'manual';
export type ReferralRewardType = 'Fixed Amount' | 'Percentage';
export type AmcCoverage = 'Spare Parts' | 'Labor' | 'Both';
export type PaymentType = 'Cash' | 'UPI' | 'Bank' | 'Card';
export type RenewalType = 'Time-based' | 'Usage-based' | 'None';
export type SupplierType =
  'Manufacturer' | 'Distributor' | 'Wholesaler' | 'Importer' | 'Sub-contractor';

/** Request body for creating a 13-column lookup master. */
export interface CreateSimpleMasterInput {
  /** Display name (1–255 characters). */
  name: string;
  /** Optional description. */
  description?: string | null;
  /** Sort order (>= 0). */
  displayOrder?: number;
  /** Optional hex or token color. */
  color?: string | null;
  /** Whether this row is the default choice. */
  isDefault?: boolean;
  /** Whether this row is active. */
  isActive?: boolean;
}

/** Request body for updating a 13-column lookup master (all fields optional). */
export interface UpdateSimpleMasterInput {
  name?: string;
  description?: string | null;
  displayOrder?: number;
  color?: string | null;
  isDefault?: boolean;
  isActive?: boolean;
}

/**
 * Internal create payload used by the service/mapper. Swagger uses
 * CreateSimpleMasterInput for common tables and dedicated DTOs for extras.
 */
export interface CreateMasterInput extends CreateSimpleMasterInput {
  mainAreas?: string[] | null;
  referencePerson?: string | null;
  referencePhone?: string | null;
  hsn?: string | null;
  taxName?: string | null;
  taxRate?: number | null;
  price?: number;
  rate?: number;
  cgst?: number;
  sgst?: number;
  igst?: number;
  sku?: string;
  brandId?: string | null;
  categoryId?: string | null;
  colorId?: string | null;
  mrp?: number;
  sellPrice?: number;
  cost?: number;
  taxId?: string | null;
  unitId?: string;
  stock?: number;
  reorderLevel?: number;
  negativeStockAllowed?: boolean;
  specs?: unknown[] | null;
  spares?: unknown[] | null;
  warrantyMonths?: number | null;
  installationRequired?: boolean;
  serviceRequired?: boolean;
  warrantyTypeId?: string | null;
  warrantyId?: string | null;
  barcodeOption?: BarcodeOption;
  barcode?: string | null;
  referralCommissionEnabled?: boolean;
  referralRewardType?: ReferralRewardType | null;
  referralRewardValue?: number | null;
  renewalMonths?: number | null;
  renewalType?: RenewalType | null;
  visits?: number | null;
  coverage?: string | null;
  validityMonths?: number;
  includeUnderWarranty?: boolean;
  duration?: string | null;
  contactPerson?: string | null;
  phone?: string | null;
  reasonCategory?: string | null;
  email?: string | null;
  address?: string | null;
  gstin?: string | null;
  supplierType?: string | null;
  paymentType?: PaymentType;
  currency?: string;
  upiId?: string | null;
  bankName?: string | null;
  accountNo?: string | null;
  ifsc?: string | null;
  gateway?: string | null;
  charge?: number;
  ledgerAccount?: string | null;
  instantSettlement?: boolean;
}

/** Internal update payload used by the service/mapper. */
export interface UpdateMasterInput extends UpdateSimpleMasterInput {
  mainAreas?: string[] | null;
  referencePerson?: string | null;
  referencePhone?: string | null;
  hsn?: string | null;
  taxName?: string | null;
  taxRate?: number | null;
  price?: number;
  rate?: number;
  cgst?: number;
  sgst?: number;
  igst?: number;
  sku?: string;
  brandId?: string | null;
  categoryId?: string | null;
  colorId?: string | null;
  mrp?: number;
  sellPrice?: number;
  cost?: number;
  taxId?: string | null;
  unitId?: string;
  stock?: number;
  reorderLevel?: number;
  negativeStockAllowed?: boolean;
  specs?: unknown[] | null;
  spares?: unknown[] | null;
  warrantyMonths?: number | null;
  installationRequired?: boolean;
  serviceRequired?: boolean;
  warrantyTypeId?: string | null;
  warrantyId?: string | null;
  barcodeOption?: BarcodeOption;
  barcode?: string | null;
  referralCommissionEnabled?: boolean;
  referralRewardType?: ReferralRewardType | null;
  referralRewardValue?: number | null;
  renewalMonths?: number | null;
  renewalType?: RenewalType | null;
  visits?: number | null;
  coverage?: string | null;
  validityMonths?: number;
  includeUnderWarranty?: boolean;
  duration?: string | null;
  contactPerson?: string | null;
  phone?: string | null;
  reasonCategory?: string | null;
  email?: string | null;
  address?: string | null;
  gstin?: string | null;
  supplierType?: string | null;
  paymentType?: PaymentType;
  currency?: string;
  upiId?: string | null;
  bankName?: string | null;
  accountNo?: string | null;
  ifsc?: string | null;
  gateway?: string | null;
  charge?: number;
  ledgerAccount?: string | null;
  instantSettlement?: boolean;
}

/** Path params for a single master row. */
export interface MasterIdParams {
  id: string;
}

/** Tenant-scoped 13-column lookup row returned by the common master API. */
export interface SimpleMasterRecord {
  organizationId: string;
  code: string;
  name: string;
  description: string | null;
  displayOrder: number;
  color: string | null;
  isDefault: boolean;
  isActive: boolean;
  createdDate: number;
  updatedDate: number;
  createdBy: string | null;
  updatedBy: string | null;
  colorId?: string;
  customerCategoryId?: string;
  customerTypeId?: string;
  customerTagId?: string;
  leadStatusId?: string;
  followUpTypeId?: string;
  followUpResultId?: string;
  priorityId?: string;
  lostReasonId?: string;
  brandId?: string;
  unitId?: string;
  warrantyTypeId?: string;
  complaintTypeId?: string;
  serviceStatusId?: string;
  skillId?: string;
  visitTypeId?: string;
  stockAdjustmentReasonId?: string;
  quotationStatusId?: string;
  salesStatusId?: string;
  expenseCategoryId?: string;
  expenseForPersonId?: string;
}

/** Internal wide record used by the service layer. */
export interface MasterRecord {
  organizationId: string;
  code: string;
  name: string;
  description: string | null;
  isActive: boolean;
  createdDate: number;
  updatedDate: number;
  createdBy: string | null;
  updatedBy: string | null;
  displayOrder?: number;
  color?: string | null;
  isDefault?: boolean;
  locationId?: string;
  leadSourceId?: string;
  productCategoryId?: string;
  serviceTypeId?: string;
  taxId?: string | null;
  productId?: string;
  sparePartId?: string;
  amcPlanId?: string;
  warrantyId?: string | null;
  supplierId?: string;
  paymentModeId?: string;
  mainAreas?: string[] | null;
  referencePerson?: string | null;
  referencePhone?: string | null;
  hsn?: string | null;
  taxName?: string | null;
  taxRate?: number | null;
  price?: number;
  rate?: number;
  cgst?: number;
  sgst?: number;
  igst?: number;
  sku?: string;
  categoryId?: string | null;
  colorId?: string | null;
  customerCategoryId?: string;
  customerTypeId?: string;
  customerTagId?: string;
  leadStatusId?: string;
  followUpTypeId?: string;
  followUpResultId?: string;
  priorityId?: string;
  lostReasonId?: string;
  brandId?: string | null;
  unitId?: string;
  warrantyTypeId?: string | null;
  complaintTypeId?: string;
  serviceStatusId?: string;
  skillId?: string;
  visitTypeId?: string;
  stockAdjustmentReasonId?: string;
  quotationStatusId?: string;
  salesStatusId?: string;
  expenseCategoryId?: string;
  expenseForPersonId?: string;
  mrp?: number;
  sellPrice?: number;
  cost?: number;
  stock?: number;
  reorderLevel?: number;
  negativeStockAllowed?: boolean;
  specs?: unknown[] | null;
  spares?: unknown[] | null;
  warrantyMonths?: number | null;
  installationRequired?: boolean;
  serviceRequired?: boolean;
  barcodeOption?: BarcodeOption;
  barcode?: string | null;
  referralCommissionEnabled?: boolean;
  referralRewardType?: ReferralRewardType | null;
  referralRewardValue?: number | null;
  renewalMonths?: number | null;
  renewalType?: RenewalType | null;
  visits?: number | null;
  coverage?: string | null;
  validityMonths?: number;
  includeUnderWarranty?: boolean;
  duration?: string | null;
  contactPerson?: string | null;
  phone?: string | null;
  reasonCategory?: string | null;
  email?: string | null;
  address?: string | null;
  gstin?: string | null;
  supplierType?: string | null;
  paymentType?: PaymentType;
  currency?: string;
  upiId?: string | null;
  bankName?: string | null;
  accountNo?: string | null;
  ifsc?: string | null;
  gateway?: string | null;
  charge?: number;
  ledgerAccount?: string | null;
  instantSettlement?: boolean;
}

/** Paginated 13-column master list. */
export interface SimpleMasterListResult {
  totalPages: number;
  totalElements: number;
  pageOffset: number;
  pageSize: number;
  data: SimpleMasterRecord[];
}

/** Paginated master list (service layer). */
export interface MasterListResult {
  totalPages: number;
  totalElements: number;
  pageOffset: number;
  pageSize: number;
  data: MasterRecord[];
}

/**
 * Minimal, unpaginated row used to populate UI dropdowns. Only active records
 * are ever returned by the `/options` endpoints, so `isActive` is intentionally
 * omitted to keep the payload small. `isDefault`, `displayOrder`, and `color`
 * are included when the underlying table has those columns. `phone` is
 * included for suppliers.
 */
export interface MasterOption {
  id: string;
  code: string;
  name: string;
  isDefault?: boolean;
  displayOrder?: number;
  color?: string | null;
  phone?: string | null;
  reasonCategory?: string | null;
  mainAreas?: string[] | null;
  rate?: number;
  duration?: string | null;
  stock?: number;
  reorderLevel?: number;
  negativeStockAllowed?: boolean;
  mrp?: number;
  sellPrice?: number;
  cost?: number;
  sku?: string;
  hsn?: string | null;
  taxRate?: number | null;
  taxName?: string | null;
  categoryId?: string | null;
  categoryName?: string | null;
  warrantyMonths?: number | null;
  taxId?: string | null;
  visits?: number;
  price?: number;
  coverage?: string | null;
  validityMonths?: number;
  description?: string | null;
}



/** Sort options accepted by the `/options` endpoints. */
export type MasterOptionOrderBy = 'displayOrder' | 'name' | 'createdDate';

/**
 * Single master-table row count returned by the aggregate
 * `GET /api/masters/counts` endpoint. `count` is the total number of rows for
 * the caller's organization with no active/inactive or other filters.
 */
export interface MasterTableCount {
  /** API resource key (e.g. 'brands', 'product-categories'). */
  resource: string;
  /** Physical database table name (e.g. 'brands', 'product_categories'). */
  tableName: string;
  count: number;
}

/** Aggregate counts for a single master resource within an organization. */
export interface MasterCounts {
  /** Total number of rows for the organization. */
  total: number;
  /** Rows where `is_active` is true. */
  active: number;
  /** Rows where `is_active` is false. */
  inactive: number;
  /** Rows where `is_default` is true (always 0 for tables without the column). */
  default: number;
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
  /** Display name ("First Last") of the user who performed the action, or null when unknown/deleted. */
  performedByName: string | null;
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

export const listMastersQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(PAGINATION.DEFAULT_PAGE),
    limit: z.coerce.number().int().min(1).max(PAGINATION.MAX_LIMIT).default(PAGINATION.DEFAULT_LIMIT),
    search: z.string().optional(),
    isActive: optionalBooleanQuery,
  })
  .strict();

/**
 * Query string for the lightweight `/options` endpoints. Returns only active
 * rows (server-enforced), so there is no `isActive` filter here. `orderBy`
 * defaults to `displayOrder` (falling back to `name` for tables that lack a
 * display_order column) and can be overridden to `name` or `createdDate`.
 */
export const masterOptionsQuerySchema = z
  .object({
    search: z.string().optional(),
    orderBy: z.enum(['displayOrder', 'name', 'createdDate']).optional(),
  })
  .strict();

export const masterIdParamsSchema: z.ZodType<MasterIdParams> = z
  .object({
    id: z.string().uuid('A valid id is required'),
  })
  .strict() as z.ZodType<MasterIdParams>;

const optionalUuid = z.string().uuid().nullable().optional();

const genericCreateShape = {
  name: z.string().min(1, 'Name is required').max(255),
  description: z.string().nullable().optional(),
  displayOrder: z.coerce.number().int().min(0).optional(),
  color: z.string().max(20).nullable().optional(),
  isDefault: z.boolean().optional(),
  isActive: z.boolean().optional(),
};

const genericUpdateShape = {
  name: z.string().min(1).max(255).optional(),
  description: z.string().nullable().optional(),
  displayOrder: z.number().int().min(0).optional(),
  color: z.string().max(20).nullable().optional(),
  isDefault: z.boolean().optional(),
  isActive: z.boolean().optional(),
};

const productLikeCreateBase = {
  name: z.string().min(1, 'Name is required').max(255),
  description: z.string().nullable().optional(),
  isActive: z.boolean().optional(),
};

const productLikeUpdateBase = {
  name: z.string().min(1).max(255).optional(),
  description: z.string().nullable().optional(),
  isActive: z.boolean().optional(),
};

export const createMasterSchema: z.ZodType<CreateSimpleMasterInput> = z
  .object(genericCreateShape)
  .strict() as z.ZodType<CreateSimpleMasterInput>;
export const updateMasterSchema: z.ZodType<UpdateSimpleMasterInput> = z
  .object(genericUpdateShape)
  .strict() as z.ZodType<UpdateSimpleMasterInput>;

export const createLocationSchema: z.ZodType<CreateMasterInput> = z
  .object({
    ...genericCreateShape,
    mainAreas: z.array(z.string()).nullable().optional(),
  })
  .strict() as z.ZodType<CreateMasterInput>;
export const updateLocationSchema: z.ZodType<UpdateMasterInput> = z
  .object({
    ...genericUpdateShape,
    mainAreas: z.array(z.string()).nullable().optional(),
  })
  .strict() as z.ZodType<UpdateMasterInput>;

export const createLeadSourceSchema: z.ZodType<CreateMasterInput> = z
  .object({
    ...genericCreateShape,
    referencePerson: z.string().max(150).nullable().optional(),
    referencePhone: optionalTenDigitPhoneSchema('Reference phone'),
  })
  .strict() as z.ZodType<CreateMasterInput>;
export const updateLeadSourceSchema: z.ZodType<UpdateMasterInput> = z
  .object({
    ...genericUpdateShape,
    referencePerson: z.string().max(150).nullable().optional(),
    referencePhone: optionalTenDigitPhoneSchema('Reference phone'),
  })
  .strict() as z.ZodType<UpdateMasterInput>;

export const createProductCategorySchema: z.ZodType<CreateMasterInput> = z
  .object({
    ...genericCreateShape,
    hsn: z.string().max(15).nullable().optional(),
    taxId: z.string().uuid().nullable().optional(),
  })
  .strict() as z.ZodType<CreateMasterInput>;
export const updateProductCategorySchema: z.ZodType<UpdateMasterInput> = z
  .object({
    ...genericUpdateShape,
    hsn: z.string().max(15).nullable().optional(),
    taxId: z.string().uuid().nullable().optional(),
  })
  .strict() as z.ZodType<UpdateMasterInput>;

export const createServiceTypeSchema: z.ZodType<CreateMasterInput> = z
  .object({
    ...genericCreateShape,
    price: z.number().min(0).optional(),
  })
  .strict() as z.ZodType<CreateMasterInput>;
export const updateServiceTypeSchema: z.ZodType<UpdateMasterInput> = z
  .object({
    ...genericUpdateShape,
    price: z.number().min(0).optional(),
  })
  .strict() as z.ZodType<UpdateMasterInput>;

export const createTaxSchema: z.ZodType<CreateMasterInput> = z
  .object({
    ...genericCreateShape,
    rate: z.number().min(0).optional(),
    cgst: z.number().min(0).optional(),
    sgst: z.number().min(0).optional(),
    igst: z.number().min(0).optional(),
  })
  .strict() as z.ZodType<CreateMasterInput>;
export const updateTaxSchema: z.ZodType<UpdateMasterInput> = z
  .object({
    ...genericUpdateShape,
    rate: z.number().min(0).optional(),
    cgst: z.number().min(0).optional(),
    sgst: z.number().min(0).optional(),
    igst: z.number().min(0).optional(),
  })
  .strict() as z.ZodType<UpdateMasterInput>;

const productFields = {
  sku: z.string().max(100).nullable().optional(),
  brandId: z.string({ required_error: 'Brand is required' }).uuid('Brand is required'),
  categoryId: z.string({ required_error: 'Category is required' }).uuid('Category is required'),
  colorId: optionalUuid,
  mrp: z
    .number({
      invalid_type_error: 'Invalid MRP',
    })
    .finite('Invalid MRP')
    .min(0, 'Must be 0 or greater')
    .optional(),
  sellPrice: z
    .number({
      invalid_type_error: 'Invalid price',
    })
    .finite('Invalid price')
    .min(0, 'Must be 0 or greater')
    .optional(),
  cost: z.number().min(0).optional(),
  taxId: optionalUuid,
  hsn: z.string().max(15).nullable().optional(),
  unitId: z.string().uuid('A valid unitId is required'),
  stock: z.number().int().min(0).optional(),
  reorderLevel: z.number().int().min(0).optional(),
  negativeStockAllowed: z.boolean().optional(),
  specs: z.array(z.unknown()).nullable().optional(),
  spares: z.array(z.unknown()).nullable().optional(),
  warrantyMonths: z.number().int().min(0).nullable().optional(),
  installationRequired: z.boolean().optional(),
  serviceRequired: z.boolean().optional(),
  warrantyTypeId: optionalUuid,
  warrantyId: optionalUuid,
  barcodeOption: z.enum(['auto', 'manual']).optional(),
  barcode: z.string().max(50).nullable().optional(),
  referralCommissionEnabled: z.boolean().optional(),
  referralRewardType: z.enum(['Fixed Amount', 'Percentage']).nullable().optional(),
  referralRewardValue: z.number().min(0).nullable().optional(),
};

export const createProductSchema: z.ZodType<CreateMasterInput> = z
  .object({
    ...productLikeCreateBase,
    ...productFields,
  })
  .strict()
  .superRefine((data, ctx) => {
    if (data.barcodeOption === 'manual' && !String(data.barcode ?? '').trim()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['barcode'],
        message: 'Barcode is required',
      });
    }
  }) as z.ZodType<CreateMasterInput>;
export const updateProductSchema: z.ZodType<UpdateMasterInput> = z
  .object({
    ...productLikeUpdateBase,
    sku: z.string().min(1).max(100).optional(),
    brandId: optionalUuid,
    categoryId: optionalUuid,
    colorId: optionalUuid,
    mrp: z.number().finite('Invalid MRP').min(0, 'Must be 0 or greater').optional(),
    sellPrice: z.number().finite('Invalid price').min(0, 'Must be 0 or greater').optional(),
    cost: z.number().min(0).optional(),
    taxId: optionalUuid,
    hsn: z.string().max(15).nullable().optional(),
    unitId: z.string().uuid().optional(),
    stock: z.number().int().min(0).optional(),
    reorderLevel: z.number().int().min(0).optional(),
    negativeStockAllowed: z.boolean().optional(),
    specs: z.array(z.unknown()).nullable().optional(),
    spares: z.array(z.unknown()).nullable().optional(),
    warrantyMonths: z.number().int().min(0).nullable().optional(),
    installationRequired: z.boolean().optional(),
    serviceRequired: z.boolean().optional(),
    warrantyTypeId: optionalUuid,
    warrantyId: optionalUuid,
    barcodeOption: z.enum(['auto', 'manual']).optional(),
    barcode: z.string().max(50).nullable().optional(),
    referralCommissionEnabled: z.boolean().optional(),
    referralRewardType: z.enum(['Fixed Amount', 'Percentage']).nullable().optional(),
    referralRewardValue: z.number().min(0).nullable().optional(),
  })
  .strict() as z.ZodType<UpdateMasterInput>;

export const createSparePartSchema: z.ZodType<CreateMasterInput> = z
  .object({
    ...productLikeCreateBase,
    sku: z.string().max(100).nullable().optional(),
    brandId: optionalUuid,
    categoryId: z.string().uuid('Category is required'),
    colorId: optionalUuid,
    mrp: z
      .number({
        invalid_type_error: 'Invalid MRP',
      })
      .finite('Invalid MRP')
      .min(0, 'Must be 0 or greater')
      .optional(),
    sellPrice: z
      .number({
        invalid_type_error: 'Invalid price',
      })
      .finite('Invalid price')
      .min(0, 'Must be 0 or greater')
      .optional(),
    cost: z.number().min(0).optional(),
    stock: z.number().int().min(0).optional(),
    reorderLevel: z.number().int().min(0).optional(),
    negativeStockAllowed: z.boolean().optional(),
    unitId: z.string().uuid('A valid unitId is required'),
    taxId: optionalUuid,
    hsn: z.string().max(15).nullable().optional(),
    barcodeOption: z.enum(['auto', 'manual']).optional(),
    barcode: z.string().max(50).nullable().optional(),
    specs: z.array(z.unknown()).nullable().optional(),
    renewalMonths: z.number().int().min(0).nullable().optional(),
    renewalType: z.enum(['Time-based', 'Usage-based', 'None']).nullable().optional(),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (data.barcodeOption === 'manual' && !String(data.barcode ?? '').trim()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['barcode'],
        message: 'Barcode is required',
      });
    }
  }) as z.ZodType<CreateMasterInput>;
export const updateSparePartSchema: z.ZodType<UpdateMasterInput> = z
  .object({
    ...productLikeUpdateBase,
    sku: z.string().min(1).max(100).optional(),
    brandId: optionalUuid,
    categoryId: optionalUuid,
    colorId: optionalUuid,
    mrp: z.number().finite('Invalid MRP').min(0, 'Must be 0 or greater').optional(),
    sellPrice: z.number().finite('Invalid price').min(0, 'Must be 0 or greater').optional(),
    cost: z.number().min(0).optional(),
    stock: z.number().int().min(0).optional(),
    reorderLevel: z.number().int().min(0).optional(),
    negativeStockAllowed: z.boolean().optional(),
    unitId: z.string().uuid().optional(),
    taxId: optionalUuid,
    hsn: z.string().max(15).nullable().optional(),
    barcodeOption: z.enum(['auto', 'manual']).optional(),
    barcode: z.string().max(50).nullable().optional(),
    specs: z.array(z.unknown()).nullable().optional(),
    renewalMonths: z.number().int().min(0).nullable().optional(),
    renewalType: z.enum(['Time-based', 'Usage-based', 'None']).nullable().optional(),
  })
  .strict() as z.ZodType<UpdateMasterInput>;

export const createAmcPlanSchema: z.ZodType<CreateMasterInput> = z
  .object({
    ...genericCreateShape,
    visits: z.number().int().min(0).optional(),
    price: z.number().min(0).optional(),
    coverage: z.enum(['Spare Parts', 'Labor', 'Both']).nullable().optional(),
    validityMonths: z.number().int().min(1).optional(),
    includeUnderWarranty: z.boolean().optional(),
  })
  .strict() as z.ZodType<CreateMasterInput>;
export const updateAmcPlanSchema: z.ZodType<UpdateMasterInput> = z
  .object({
    ...genericUpdateShape,
    visits: z.number().int().min(0).optional(),
    price: z.number().min(0).optional(),
    coverage: z.enum(['Spare Parts', 'Labor', 'Both']).nullable().optional(),
    validityMonths: z.number().int().min(1).optional(),
    includeUnderWarranty: z.boolean().optional(),
  })
  .strict() as z.ZodType<UpdateMasterInput>;

export const createWarrantySchema: z.ZodType<CreateMasterInput> = z
  .object({
    ...genericCreateShape,
    duration: z.string().max(30).nullable().optional(),
    coverage: z.string().max(50).nullable().optional(),
    visits: z.number().int().min(0).nullable().optional(),
  })
  .strict() as z.ZodType<CreateMasterInput>;
export const updateWarrantySchema: z.ZodType<UpdateMasterInput> = z
  .object({
    ...genericUpdateShape,
    duration: z.string().max(30).nullable().optional(),
    coverage: z.string().max(50).nullable().optional(),
    visits: z.number().int().min(0).nullable().optional(),
  })
  .strict() as z.ZodType<UpdateMasterInput>;

export const createSupplierSchema: z.ZodType<CreateMasterInput> = z
  .object({
    ...genericCreateShape,
    contactPerson: z.string().max(150).nullable().optional(),
    phone: optionalTenDigitPhoneSchema('Phone'),
    email: z.union([z.string().email().max(255), z.null()]).optional(),
    address: z.string().nullable().optional(),
    gstin: z.string().max(15).nullable().optional(),
    supplierType: z
      .enum(['Manufacturer', 'Distributor', 'Wholesaler', 'Importer', 'Sub-contractor'])
      .nullable()
      .optional(),
  })
  .strict() as z.ZodType<CreateMasterInput>;
export const updateSupplierSchema: z.ZodType<UpdateMasterInput> = z
  .object({
    ...genericUpdateShape,
    contactPerson: z.string().max(150).nullable().optional(),
    phone: optionalTenDigitPhoneSchema('Phone'),
    email: z.union([z.string().email().max(255), z.null()]).optional(),
    address: z.string().nullable().optional(),
    gstin: z.string().max(15).nullable().optional(),
    supplierType: z
      .enum(['Manufacturer', 'Distributor', 'Wholesaler', 'Importer', 'Sub-contractor'])
      .nullable()
      .optional(),
  })
  .strict() as z.ZodType<UpdateMasterInput>;

export const createPaymentModeSchema: z.ZodType<CreateMasterInput> = z
  .object({
    ...genericCreateShape,
    paymentType: z.enum(['Cash', 'UPI', 'Bank', 'Card']),
    currency: z.string().max(10).optional(),
    upiId: z.string().max(100).nullable().optional(),
    bankName: z.string().max(150).nullable().optional(),
    accountNo: z.string().max(50).nullable().optional(),
    ifsc: z.string().max(20).nullable().optional(),
    gateway: z.string().max(50).nullable().optional(),
    charge: z.number().min(0).optional(),
    ledgerAccount: z.string().max(100).nullable().optional(),
    instantSettlement: z.boolean().optional(),
  })
  .strict() as z.ZodType<CreateMasterInput>;
export const updatePaymentModeSchema: z.ZodType<UpdateMasterInput> = z
  .object({
    ...genericUpdateShape,
    paymentType: z.enum(['Cash', 'UPI', 'Bank', 'Card']).optional(),
    currency: z.string().max(10).optional(),
    upiId: z.string().max(100).nullable().optional(),
    bankName: z.string().max(150).nullable().optional(),
    accountNo: z.string().max(50).nullable().optional(),
    ifsc: z.string().max(20).nullable().optional(),
    gateway: z.string().max(50).nullable().optional(),
    charge: z.number().min(0).optional(),
    ledgerAccount: z.string().max(100).nullable().optional(),
    instantSettlement: z.boolean().optional(),
  })
  .strict() as z.ZodType<UpdateMasterInput>;

export const createExpenseForPersonSchema: z.ZodType<CreateMasterInput> = z
  .object({
    ...genericCreateShape,
    phone: optionalTenDigitPhoneSchema('Phone'),
    reasonCategory: z.string().max(120).nullable().optional(),
  })
  .strict() as z.ZodType<CreateMasterInput>;

export const updateExpenseForPersonSchema: z.ZodType<UpdateMasterInput> = z
  .object({
    ...genericUpdateShape,
    phone: optionalTenDigitPhoneSchema('Phone'),
    reasonCategory: z.string().max(120).nullable().optional(),
  })
  .strict() as z.ZodType<UpdateMasterInput>;

export interface MasterRouteSchemas {
  create: z.ZodTypeAny;
  update: z.ZodTypeAny;
}

export function schemasForResource(resource: MasterResourceKey): MasterRouteSchemas {
  switch (resource) {
    case 'locations':
      return { create: createLocationSchema, update: updateLocationSchema };
    case 'lead-sources':
      return { create: createLeadSourceSchema, update: updateLeadSourceSchema };
    case 'product-categories':
      return { create: createProductCategorySchema, update: updateProductCategorySchema };
    case 'service-types':
      return { create: createServiceTypeSchema, update: updateServiceTypeSchema };
    case 'taxes':
      return { create: createTaxSchema, update: updateTaxSchema };
    case 'products':
      return { create: createProductSchema, update: updateProductSchema };
    case 'spare-parts':
      return { create: createSparePartSchema, update: updateSparePartSchema };
    case 'amc-plans':
      return { create: createAmcPlanSchema, update: updateAmcPlanSchema };
    case 'warranties':
      return { create: createWarrantySchema, update: updateWarrantySchema };
    case 'suppliers':
      return { create: createSupplierSchema, update: updateSupplierSchema };
    case 'payment-modes':
      return { create: createPaymentModeSchema, update: updatePaymentModeSchema };
    case 'expense-for-persons':
      return { create: createExpenseForPersonSchema, update: updateExpenseForPersonSchema };
    default:
      return { create: createMasterSchema, update: updateMasterSchema };
  }
}

export const mastersSchemas = {
  create: createMasterSchema,
  update: updateMasterSchema,
  list: listMastersQuerySchema,
  options: masterOptionsQuerySchema,
  idParams: masterIdParamsSchema,
} as const;
