import { z } from 'zod';
import { PAGINATION } from '../../config/constants';

export type AdjustmentItemType = 'product' | 'spare_part';
export type AdjustmentSortBy = 'createdDate' | 'adjustmentNumber' | 'quantity';
export type AdjustmentSortOrder = 'asc' | 'desc';

export interface StockAdjustmentDto {
  stockAdjustmentId: string;
  adjustmentNumber: string;
  organizationId: string;
  itemType: AdjustmentItemType;
  itemId: string;
  productId: string | null;
  sparePartId: string | null;
  itemName: string;
  itemCode: string;
  sku: string | null;
  brand: string | null;
  uom: string;
  adjustmentType: string;
  quantity: number;
  reason: string;
  remarks: string | null;
  attachmentUrl: string | null;
  previousOnHandQuantity: number;
  newOnHandQuantity: number;
  previousAvailableQuantity: number;
  newAvailableQuantity: number;
  previousDamagedQuantity: number;
  newDamagedQuantity: number;
  status: string;
  adjustedBy: string;
  createdDate: number;
  updatedDate: number;
  createdAt: string;
}

export interface CreateStockAdjustmentInput {
  itemId: string;
  itemType?: 'product' | 'spare_part' | 'spare';
  damagedQuantity: number;
  reason: string;
  remarks?: string | null;
  attachmentUrl?: string | null;
  attachmentName?: string | null;
  adjustmentType?: string;
}

export interface StockAdjustmentListResult {
  data: StockAdjustmentDto[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface ListStockAdjustmentsQuery {
  page: number;
  limit: number;
  search?: string;
  itemId?: string;
  productId?: string;
  sparePartId?: string;
  itemType?: AdjustmentItemType;
  adjustmentType?: string;
  status?: string;
  fromDate?: number;
  toDate?: number;
  sortBy: AdjustmentSortBy;
  sortOrder: AdjustmentSortOrder;
}

export type StockAdjustmentListFilter = ListStockAdjustmentsQuery & { organizationId: string };

// ---------------------------------------------------------------------------
// Zod schemas
// ---------------------------------------------------------------------------

export const createStockAdjustmentSchema: z.ZodType<CreateStockAdjustmentInput> = z.object({
  itemId: z.string().uuid({ message: 'Valid itemId UUID is required' }),
  itemType: z.enum(['product', 'spare_part', 'spare']).default('product'),
  damagedQuantity: z.number().int().positive({ message: 'Damaged quantity must be a positive whole number' }),
  reason: z.string().min(1, { message: 'Reason is required' }),
  remarks: z.string().nullish(),
  attachmentUrl: z.string().nullish(),
  attachmentName: z.string().nullish(),
  adjustmentType: z.string().default('DAMAGED'),
});

export const listStockAdjustmentsQuerySchema = z.object({
  page: z.coerce.number().int().positive().default(PAGINATION.DEFAULT_PAGE),
  limit: z.coerce.number().int().positive().max(PAGINATION.MAX_LIMIT).default(PAGINATION.DEFAULT_LIMIT),
  search: z.string().optional(),
  itemId: z.string().optional(),
  productId: z.string().optional(),
  sparePartId: z.string().optional(),
  itemType: z.enum(['product', 'spare_part']).optional(),
  adjustmentType: z.string().optional(),
  status: z.string().optional(),
  fromDate: z.coerce.number().optional(),
  toDate: z.coerce.number().optional(),
  sortBy: z.enum(['createdDate', 'adjustmentNumber', 'quantity']).default('createdDate'),
  sortOrder: z.enum(['asc', 'desc']).default('desc'),
});

export const inventorySchemas = {
  createStockAdjustment: createStockAdjustmentSchema,
  listStockAdjustments: listStockAdjustmentsQuerySchema,
};

