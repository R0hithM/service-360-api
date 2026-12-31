import { z } from 'zod';
import { PAGINATION } from '../../config/constants';

export type CustomerProductType = 'catalog' | 'existing';

export interface CustomerProductDto {
  id: string;
  customerId: string;
  customerName?: string;
  customerPhone?: string;
  productType: CustomerProductType;
  productId: string | null;
  categoryId?: string | null;
  productCategoryName?: string | null;
  productName: string;
  brand: string | null;
  modelName: string | null;
  sku?: string | null;
  quantity?: number;
  price?: number;
  invoiceNumber?: string | null;
  serialNumber: string | null;
  purchaseYear: string | null;
  purchaseDate: string | null;
  sourceType: 'lead_source' | 'referral';
  leadSourceId: string | null;
  referralId: string | null;
  referenceBy: string | null;
  warrantyCode: string | null;
  warrantyTimeline: string | null;
  warrantyStartDate: string | null;
  warrantyEndDate: string | null;
  firstServiceDate: string | null;
  serviceIntervalMonths: number | null;
  installationRequired: boolean;
  serviceRequired: boolean;
  installationDate: string | null;
  installationTimeSlot: string | null;
  installationTechnicianId: string | null;
  installationTechnicianName: string | null;
  installationNote: string | null;
  installationStatus: string;
  registrationStatus: string;
  salesOrderId: string | null;
  salesOrderItemId?: string | null;
  unitIndex?: number;
  status: string;
  notes: string | null;
  imageUrl: string | null;
  installedImageUrl?: string | null;
  createdDate: number;
  updatedDate: number;
}

export interface CreateCustomerProductInput {
  customerId: string;
  productType?: CustomerProductType;
  productId?: string | null;
  categoryId?: string | null;
  productName?: string;
  brand?: string | null;
  modelName?: string | null;
  sku?: string | null;
  quantity?: number;
  price?: number;
  invoiceNumber?: string | null;
  serialNumber?: string | null;
  purchaseYear?: string | null;
  purchaseDate?: string | null;
  sourceType?: 'lead_source' | 'referral';
  leadSourceId?: string | null;
  referralId?: string | null;
  referenceBy?: string | null;
  warrantyCode?: string | null;
  warrantyTimeline?: string | null;
  warrantyStartDate?: string | null;
  warrantyEndDate?: string | null;
  firstServiceDate?: string | null;
  serviceIntervalMonths?: number | null;
  installationRequired?: boolean;
  serviceRequired?: boolean;
  installationDate?: string | null;
  installationTimeSlot?: string | null;
  installationTechnicianId?: string | null;
  installationTechnicianName?: string | null;
  installationNote?: string | null;
  installationStatus?: string;
  registrationStatus?: string;
  salesOrderId?: string | null;
  salesOrderItemId?: string | null;
  unitIndex?: number;
  status?: string;
  notes?: string | null;
  imageUrl?: string | null;
  installedImageUrl?: string | null;
}

export interface UpdateCustomerProductInput {
  productType?: CustomerProductType;
  productId?: string | null;
  categoryId?: string | null;
  productName?: string;
  brand?: string | null;
  modelName?: string | null;
  sku?: string | null;
  quantity?: number;
  price?: number;
  invoiceNumber?: string | null;
  serialNumber?: string | null;
  purchaseYear?: string | null;
  purchaseDate?: string | null;
  sourceType?: 'lead_source' | 'referral';
  leadSourceId?: string | null;
  referralId?: string | null;
  referenceBy?: string | null;
  warrantyCode?: string | null;
  warrantyTimeline?: string | null;
  warrantyStartDate?: string | null;
  warrantyEndDate?: string | null;
  firstServiceDate?: string | null;
  serviceIntervalMonths?: number | null;
  installationRequired?: boolean;
  serviceRequired?: boolean;
  installationDate?: string | null;
  installationTimeSlot?: string | null;
  installationTechnicianId?: string | null;
  installationTechnicianName?: string | null;
  installationNote?: string | null;
  installationStatus?: string;
  registrationStatus?: string;
  salesOrderId?: string | null;
  salesOrderItemId?: string | null;
  unitIndex?: number;
  status?: string;
  notes?: string | null;
  imageUrl?: string | null;
  installedImageUrl?: string | null;
}

export interface CustomerProductListResult {
  data: CustomerProductDto[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface ListCustomerProductsQuery {
  page: number;
  limit: number;
  customerId?: string;
  productType?: CustomerProductType;
  search?: string;
  status?: string;
}

export const customerProductSchemas = {
  create: z.object({
    customerId: z.string().uuid(),
    productType: z.enum(['catalog', 'existing']).optional().default('catalog'),
    productId: z.string().uuid().nullable().optional(),
    categoryId: z.string().uuid().nullable().optional(),
    productName: z.string().optional(),
    brand: z.string().nullable().optional(),
    modelName: z.string().nullable().optional(),
    sku: z.string().nullable().optional(),
    quantity: z.number().int().min(1).optional().default(1),
    price: z.number().min(0).optional().default(0),
    invoiceNumber: z.string().nullable().optional(),
    serialNumber: z.string().nullable().optional(),
    purchaseYear: z.string().nullable().optional(),
    purchaseDate: z.string().nullable().optional(),
    sourceType: z.enum(['lead_source', 'referral']).optional(),
    leadSourceId: z.string().uuid().nullable().optional(),
    referralId: z.string().uuid().nullable().optional(),
    referenceBy: z.string().nullable().optional(),
    warrantyCode: z.string().nullable().optional(),
    warrantyTimeline: z.string().nullable().optional(),
    warrantyStartDate: z.string().nullable().optional(),
    warrantyEndDate: z.string().nullable().optional(),
    firstServiceDate: z.string().nullable().optional(),
    serviceIntervalMonths: z.coerce.number().int().min(1).max(60).nullable().optional(),
    installationRequired: z.boolean().optional().default(false),
    serviceRequired: z.boolean().optional(),
    installationDate: z.string().nullable().optional(),
    installationTimeSlot: z.string().nullable().optional(),
    installationTechnicianId: z.string().uuid().nullable().optional(),
    installationTechnicianName: z.string().nullable().optional(),
    installationNote: z.string().nullable().optional(),
    installationStatus: z.string().optional().default('Pending'),
    registrationStatus: z.string().optional().default('Pending'),
    salesOrderId: z.string().uuid().nullable().optional(),
    salesOrderItemId: z.string().uuid().nullable().optional(),
    unitIndex: z.number().int().min(1).optional().default(1),
    status: z.string().optional().default('Active'),
    notes: z.string().nullable().optional(),
    imageUrl: z.string().nullable().optional(),
    installedImageUrl: z.string().nullable().optional(),
  }),

  update: z.object({
    productType: z.enum(['catalog', 'existing']).optional(),
    productId: z.string().uuid().nullable().optional(),
    categoryId: z.string().uuid().nullable().optional(),
    productName: z.string().optional(),
    brand: z.string().nullable().optional(),
    modelName: z.string().nullable().optional(),
    sku: z.string().nullable().optional(),
    quantity: z.number().int().min(1).optional(),
    price: z.number().min(0).optional(),
    invoiceNumber: z.string().nullable().optional(),
    serialNumber: z.string().nullable().optional(),
    purchaseYear: z.string().nullable().optional(),
    purchaseDate: z.string().nullable().optional(),
    sourceType: z.enum(['lead_source', 'referral']).optional(),
    leadSourceId: z.string().uuid().nullable().optional(),
    referralId: z.string().uuid().nullable().optional(),
    referenceBy: z.string().nullable().optional(),
    warrantyCode: z.string().nullable().optional(),
    warrantyTimeline: z.string().nullable().optional(),
    warrantyStartDate: z.string().nullable().optional(),
    warrantyEndDate: z.string().nullable().optional(),
    firstServiceDate: z.string().nullable().optional(),
    serviceIntervalMonths: z.coerce.number().int().min(1).max(60).nullable().optional(),
    installationRequired: z.boolean().optional(),
    serviceRequired: z.boolean().optional(),
    installationDate: z.string().nullable().optional(),
    installationTimeSlot: z.string().nullable().optional(),
    installationTechnicianId: z.string().uuid().nullable().optional(),
    installationTechnicianName: z.string().nullable().optional(),
    installationNote: z.string().nullable().optional(),
    installationStatus: z.string().optional(),
    registrationStatus: z.string().optional(),
    salesOrderId: z.string().uuid().nullable().optional(),
    salesOrderItemId: z.string().uuid().nullable().optional(),
    unitIndex: z.number().int().min(1).optional(),
    status: z.string().optional(),
    notes: z.string().nullable().optional(),
    imageUrl: z.string().nullable().optional(),
    installedImageUrl: z.string().nullable().optional(),
  }),

  list: z.object({
    page: z.coerce.number().int().min(1).default(PAGINATION.DEFAULT_PAGE),
    limit: z.coerce.number().int().min(1).max(PAGINATION.MAX_LIMIT).default(PAGINATION.DEFAULT_LIMIT),
    customerId: z.string().uuid().optional(),
    productType: z.enum(['catalog', 'existing']).optional(),
    search: z.string().trim().optional(),
    status: z.string().trim().optional(),
  }),

  idParams: z.object({
    id: z.string().uuid(),
  }),

  customerParams: z.object({
    customerId: z.string().uuid(),
  }),

  serviceSchedule: z.object({
    tab: z.enum(['all', 'amc', 'warranty', 'paid', 'pending']).optional().default('all'),
    search: z.string().trim().optional(),
    zoneId: z.string().uuid().optional(),
    area: z.string().trim().optional(),
    productName: z.string().trim().optional(),
    productCategoryId: z.string().uuid().optional(),
    categoryId: z.string().uuid().optional(),
    customerTypeId: z.string().uuid().optional(),
    duePeriod: z
      .enum(['all', 'overdue', 'today', 'this_week', 'this_month', 'last_month', 'custom'])
      .optional()
      .default('all'),
    fromDate: z.string().trim().optional(),
    toDate: z.string().trim().optional(),
    page: z.coerce.number().int().min(1).default(PAGINATION.DEFAULT_PAGE),
    limit: z.coerce.number().int().min(1).max(200).default(25),
    exportAll: z.coerce.boolean().optional().default(false),
  }),
};

export type ServiceScheduleTab = 'all' | 'amc' | 'warranty' | 'paid' | 'pending';
export type ServiceScheduleDuePeriod =
  | 'all'
  | 'overdue'
  | 'today'
  | 'this_week'
  | 'this_month'
  | 'last_month'
  | 'custom';

export type CoverageTag = 'AMC' | 'Warranty' | 'Paid';
export type PastServiceStatus = 'Given' | 'Missed' | 'Not Taken' | 'Initial Due';
export type ServiceDueStatus = 'Overdue' | 'Due Today' | 'Due Soon' | 'Upcoming' | 'Not Scheduled';

export interface ServiceScheduleQuery {
  tab?: ServiceScheduleTab;
  search?: string;
  zoneId?: string;
  area?: string;
  productName?: string;
  productCategoryId?: string;
  categoryId?: string;
  customerTypeId?: string;
  duePeriod?: ServiceScheduleDuePeriod;
  fromDate?: string;
  toDate?: string;
  page?: number;
  limit?: number;
  exportAll?: boolean;
}

export interface ServiceScheduleItemDto {
  customerProductId: string;
  customerId: string;
  customerCode: string;
  customerName: string;
  customerPhone: string;
  customerAddress: string | null;
  customerSegment: string;
  zoneId: string | null;
  zoneName: string;
  area: string;
  categoryId: string | null;
  categoryName: string;
  customerTypeId: string | null;
  customerTypeName: string;
  isGuest?: boolean;
  productId: string | null;
  productCategoryId?: string | null;
  productCategoryName?: string | null;
  productType: CustomerProductType;
  productName: string;
  brand: string | null;
  modelName: string | null;
  serialNumber: string | null;
  coverageTag: CoverageTag;
  amcContractNumber: string | null;
  amcPlanName: string | null;
  amcEndDate: string | null;
  warrantyEndDate: string | null;
  intervalMonths: number | null;
  serviceLimitLabel: string;
  completedVisitsCount?: number;
  totalVisitsCount?: number;
  remainingVisitsCount?: number;
  lastServiceDate: string | null;
  lastServiceNumber: string | null;
  pastServiceStatus: PastServiceStatus;
  nextServiceDate: string | null;
  openServiceNumber: string | null;
  openServiceStatus: string | null;
  dueStatus: ServiceDueStatus;
  daysUntilDue: number | null;
  missedCyclesCount: number;
  missedCycleDates: string[];
  expiredEntitlementNote: string | null;
  isPendingMissed: boolean;
}

export interface ServiceScheduleFilterOption {
  value: string;
  label: string;
  zoneId?: string | null;
}

export interface ServiceScheduleResponseDto {
  items: ServiceScheduleItemDto[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
  tabCounts: {
    all: number;
    amc: number;
    warranty: number;
    paid: number;
    pending: number;
  };
  filterOptions: {
    zones: ServiceScheduleFilterOption[];
    areas: ServiceScheduleFilterOption[];
    products: ServiceScheduleFilterOption[];
    productCategories?: ServiceScheduleFilterOption[];
    categories: ServiceScheduleFilterOption[];
    customerTypes: ServiceScheduleFilterOption[];
  };
}

