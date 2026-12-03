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
  installationRequired: boolean;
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
  createdDate: number;
  updatedDate: number;
}

export interface CreateCustomerProductInput {
  customerId: string;
  productType?: CustomerProductType;
  productId?: string | null;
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
  installationRequired?: boolean;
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
}

export interface UpdateCustomerProductInput {
  productType?: CustomerProductType;
  productId?: string | null;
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
  installationRequired?: boolean;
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
    installationRequired: z.boolean().optional().default(false),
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
  }),

  update: z.object({
    productType: z.enum(['catalog', 'existing']).optional(),
    productId: z.string().uuid().nullable().optional(),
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
    installationRequired: z.boolean().optional(),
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
};

