import { z } from 'zod';
import { optionalTenDigitPhoneSchema } from '../../utils/phone.utils';
import { PAGINATION } from '../../config/constants';

export interface OrderRequestItemDto {
  id?: string;
  itemType?: 'product' | 'spare_part';
  productId?: string | null;
  sparePartId?: string | null;
  productName: string;
  sku?: string | null;
  hsn?: string | null;
  qty?: number;
}

export interface OrderRequestDto {
  id: string;
  requestNo: string;
  code: string;
  supplierId: string | null;
  supplierName: string;
  supplierType: string;
  supplierPhone: string | null;
  guestPhone: string | null;
  orderDate: string;
  expectedDeliveryDate: string;
  items: OrderRequestItemDto[];
  totalItems: number;
  totalQuantity: number;
  notes: string | null;
  status: string;
  convertedPurchaseOrderId: string | null;
  createdBy: string | null;
  createdDate: number;
  updatedDate: number;
}

export interface CreateOrderRequestInput {
  supplierId?: string | null;
  supplierName: string;
  supplierType?: string;
  supplierPhone?: string | null;
  guestPhone?: string | null;
  orderDate: string;
  expectedDeliveryDate: string;
  items: OrderRequestItemDto[];
  notes?: string | null;
}

export interface UpdateOrderRequestInput {
  supplierId?: string | null;
  supplierName?: string;
  supplierType?: string;
  supplierPhone?: string | null;
  guestPhone?: string | null;
  orderDate?: string;
  expectedDeliveryDate?: string;
  items?: OrderRequestItemDto[];
  notes?: string | null;
  status?: string;
  convertedPurchaseOrderId?: string | null;
}

export interface ConvertOrderRequestInput {
  purchaseOrderId?: string | null;
}

export interface OrderRequestListResult {
  data: OrderRequestDto[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface ListOrderRequestsQuery {
  page: number;
  limit: number;
  search?: string;
  status?: string;
  supplierId?: string;
  sortBy?: string;
  sortOrder?: 'asc' | 'desc';
}

const itemSchema = z.object({
  id: z.string().optional(),
  itemType: z.enum(['product', 'spare_part']).optional(),
  productId: z.string().nullish(),
  sparePartId: z.string().nullish(),
  productName: z.string().min(1, 'Product name is required'),
  sku: z.string().nullish(),
  hsn: z.string().nullish(),
  qty: z.coerce.number().int().min(1, 'Quantity must be at least 1').default(1),
});

export const createOrderRequestSchema: z.ZodType<CreateOrderRequestInput, z.ZodTypeDef, unknown> = z.object({
  supplierId: z.string().uuid().nullish(),
  supplierName: z.string().min(1, 'Supplier name is required'),
  supplierType: z.string().default('Registered Supplier'),
  supplierPhone: optionalTenDigitPhoneSchema('Supplier phone'),
  guestPhone: optionalTenDigitPhoneSchema('Guest phone'),
  orderDate: z.string().min(1, 'Order date is required'),
  expectedDeliveryDate: z.string().min(1, 'Expected delivery date is required'),
  items: z.array(itemSchema).min(1, 'At least one line item is required'),
  notes: z.string().nullish(),
});

export const updateOrderRequestSchema: z.ZodType<UpdateOrderRequestInput, z.ZodTypeDef, unknown> = z.object({
  supplierId: z.string().uuid().nullish(),
  supplierName: z.string().optional(),
  supplierType: z.string().optional(),
  supplierPhone: optionalTenDigitPhoneSchema('Supplier phone'),
  guestPhone: optionalTenDigitPhoneSchema('Guest phone'),
  orderDate: z.string().optional(),
  expectedDeliveryDate: z.string().optional(),
  items: z.array(itemSchema).optional(),
  notes: z.string().nullish(),
  status: z.string().optional(),
  convertedPurchaseOrderId: z.string().uuid().nullish(),
});

export const convertOrderRequestSchema: z.ZodType<ConvertOrderRequestInput> = z.object({
  purchaseOrderId: z.string().uuid().nullish(),
});

export const listOrderRequestsQuerySchema = z.object({
  page: z.coerce.number().int().positive().default(PAGINATION.DEFAULT_PAGE),
  limit: z.coerce.number().int().positive().max(PAGINATION.MAX_LIMIT).default(PAGINATION.DEFAULT_LIMIT),
  search: z.string().optional(),
  status: z.string().optional(),
  supplierId: z.string().optional(),
  sortBy: z.string().default('createdDate'),
  sortOrder: z.enum(['asc', 'desc']).default('desc'),
});

export const orderRequestSchemas = {
  create: createOrderRequestSchema,
  update: updateOrderRequestSchema,
  convert: convertOrderRequestSchema,
  list: listOrderRequestsQuerySchema,
};

