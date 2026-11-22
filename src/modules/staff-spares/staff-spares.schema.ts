import { z } from 'zod';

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
  isSparePart?: boolean;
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
}

export const assignStaffSpareSchema = z.object({
  staffMemberId: z.string().uuid(),
  sparePartId: z.string().uuid(),
  quantity: z.coerce.number().int().positive('Quantity must be greater than 0'),
  notes: z.string().optional().nullable(),
});

export interface ReturnStaffSpareInput {
  staffMemberId: string;
  sparePartId: string;
  quantity: number;
  notes?: string | null;
}

export const returnStaffSpareSchema = z.object({
  staffMemberId: z.string().uuid(),
  sparePartId: z.string().uuid(),
  quantity: z.coerce.number().int().positive('Quantity must be greater than 0'),
  notes: z.string().optional().nullable(),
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
