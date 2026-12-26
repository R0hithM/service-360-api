import { z } from 'zod';

export const RETURN_CONDITIONS = ['Good', 'Damaged', 'Defective', 'Scrap'] as const;
export type ReturnCondition = (typeof RETURN_CONDITIONS)[number];

export interface StaffTrunkItemDto {
  staffSparePartId: string;
  staffMemberId: string;
  sparePartId: string;
  name: string;
  sku: string;
  code: string;
  quantity: number;
  uom: string;
  sellPrice: number;
  cost: number;
  storeStock: number;
  negativeStockAllowed?: boolean;
  isSparePart: boolean;
  updatedDate: number;
}

export interface StaffSpareTransferDto {
  transferId: string;
  staffMemberId: string;
  sparePartId: string;
  transferType: 'ISSUE' | 'RETURN' | 'CONSUME';
  quantity: number;
  sourceBalance: number;
  targetBalance: number;
  referenceId: string | null;
  referenceCode?: string | null;
  condition?: ReturnCondition | null;
  notes: string | null;
  transferDate: number;
  spareName?: string;
  spareSku?: string;
  staffName?: string;
}

export interface AssignStaffSpareInput {
  staffMemberId: string;
  sparePartId: string;
  quantity: number;
  notes?: string | null;
  idempotencyKey?: string | null;
}

export const assignStaffSpareSchema = z.object({
  staffMemberId: z.string().uuid(),
  sparePartId: z.string().uuid(),
  quantity: z.coerce.number().int().positive('Quantity must be greater than 0'),
  notes: z.string().optional().nullable(),
  idempotencyKey: z.string().trim().min(1).max(120).optional().nullable(),
});

export interface AssignBulkStaffSpareItemInput {
  sparePartId: string;
  quantity: number;
}

export interface AssignBulkStaffSparesInput {
  staffMemberId: string;
  items: AssignBulkStaffSpareItemInput[];
  notes?: string | null;
  idempotencyKey?: string | null;
}

export const assignBulkStaffSparesSchema = z.object({
  staffMemberId: z.string().uuid(),
  items: z
    .array(
      z.object({
        sparePartId: z.string().uuid(),
        quantity: z.coerce.number().int().positive('Quantity must be greater than 0'),
      }),
    )
    .min(1, 'At least one spare part is required'),
  notes: z.string().optional().nullable(),
  idempotencyKey: z.string().trim().min(1).max(120).optional().nullable(),
});

export interface ReturnStaffSpareInput {
  staffMemberId: string;
  sparePartId: string;
  quantity: number;
  condition?: ReturnCondition;
  notes?: string | null;
  idempotencyKey?: string | null;
}

export const returnStaffSpareSchema = z.object({
  staffMemberId: z.string().uuid(),
  sparePartId: z.string().uuid(),
  quantity: z.coerce.number().int().positive('Quantity must be greater than 0'),
  condition: z.enum(RETURN_CONDITIONS).optional().default('Good'),
  notes: z.string().optional().nullable(),
  idempotencyKey: z.string().trim().min(1).max(120).optional().nullable(),
});

export interface ConsumeStaffSpareInput {
  staffMemberId: string;
  sparePartId: string;
  quantity: number;
  serviceRequestId: string;
  notes?: string | null;
  idempotencyKey?: string | null;
}

export const consumeStaffSpareSchema = z.object({
  staffMemberId: z.string().uuid(),
  sparePartId: z.string().uuid(),
  quantity: z.coerce.number().int().positive('Quantity must be greater than 0'),
  serviceRequestId: z.string().uuid(),
  notes: z.string().optional().nullable(),
  idempotencyKey: z.string().trim().min(1).max(120).optional().nullable(),
});

export interface SparePartStockSummaryDto {
  sparePartId: string;
  name: string;
  sku: string;
  code: string;
  storeStock: number;
  fieldStock: number;
  totalStock: number;
}

export interface FieldStaffSpareDashboardRowDto {
  staffMemberId: string;
  name: string;
  code: string;
  phone: string;
  isActive: boolean;
  partCount: number;
  totalHeldQty: number;
  issuedToday: number;
  returnedToday: number;
  usedToday: number;
  lastMovementAt: number | null;
}

export interface FieldStaffSpareDashboardDto {
  date: string;
  summary: {
    totalFieldStaff: number;
    activeFieldStaff: number;
    totalHeldQty: number;
    issuedToday: number;
    returnedToday: number;
    usedToday: number;
  };
  items: FieldStaffSpareDashboardRowDto[];
}

export interface DailyMovementRowDto {
  sparePartId: string;
  name: string;
  sku: string;
  code: string;
  openingStock: number;
  issued: number;
  returned: number;
  used: number;
  closingStock: number;
}

export interface DailyMovementResponseDto {
  staffMemberId: string;
  date: string;
  totals: {
    openingStock: number;
    issued: number;
    returned: number;
    used: number;
    closingStock: number;
  };
  items: DailyMovementRowDto[];
}

export interface TransferHistoryFilter {
  limit?: number;
  transferType?: 'ISSUE' | 'RETURN' | 'CONSUME';
  sparePartId?: string;
  fromDate?: number;
  toDate?: number;
}
