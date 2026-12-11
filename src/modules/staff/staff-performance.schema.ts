import { z } from 'zod';
import type { StaffType } from './staff.schema';

export type PerformancePeriod = 'month' | 'quarter' | 'fy';
export type TargetUnit = 'count' | 'currency' | 'percent';
export type PaceStatus = 'Ahead' | 'On Track' | 'At Risk' | 'Behind' | 'No Target';

export interface StaffPerformanceQuery {
  month?: string;
  period: PerformancePeriod;
  staffType?: StaffType;
  search?: string;
}

export interface StaffTargetEntryInput {
  metricKey: string;
  targetValue: number;
  weightage?: number | null;
  incentiveNote?: string | null;
  isActive?: boolean;
}

export interface UpsertStaffTargetsInput {
  month: string;
  targets: StaffTargetEntryInput[];
  applyToStaffIds?: string[];
}

export interface BulkAssignTargetsInput {
  month: string;
  staffType: StaffType;
  staffIds: string[];
  targets: StaffTargetEntryInput[];
}

export interface CopyStaffTargetsInput {
  fromMonth: string;
  toMonth: string;
  staffIds?: string[];
}

const monthRegex = /^\d{4}-(0[1-9]|1[0-2])$/;

const targetEntrySchema = z.object({
  metricKey: z.string().trim().min(1).max(60),
  targetValue: z.coerce.number().min(0).max(999999999),
  weightage: z.coerce.number().min(0).max(100).nullable().optional(),
  incentiveNote: z.string().trim().max(500).nullable().optional(),
  isActive: z.boolean().optional().default(true),
});

export const staffPerformanceSchemas = {
  query: z.object({
    month: z.string().trim().regex(monthRegex, 'month must be YYYY-MM').optional(),
    period: z.enum(['month', 'quarter', 'fy']).default('month'),
    staffType: z.enum(['Field Agent', 'Office / Sales Staff']).optional(),
    search: z.string().trim().max(120).optional(),
  }) as z.ZodType<StaffPerformanceQuery>,

  upsertTargets: z.object({
    month: z.string().trim().regex(monthRegex, 'month must be YYYY-MM'),
    targets: z.array(targetEntrySchema).min(1).max(20),
    applyToStaffIds: z.array(z.string().uuid()).max(200).optional(),
  }) as z.ZodType<UpsertStaffTargetsInput>,

  bulkAssign: z.object({
    month: z.string().trim().regex(monthRegex, 'month must be YYYY-MM'),
    staffType: z.enum(['Field Agent', 'Office / Sales Staff']),
    staffIds: z.array(z.string().uuid()).min(1).max(200),
    targets: z.array(targetEntrySchema).min(1).max(20),
  }) as z.ZodType<BulkAssignTargetsInput>,

  copyTargets: z.object({
    fromMonth: z.string().trim().regex(monthRegex, 'fromMonth must be YYYY-MM'),
    toMonth: z.string().trim().regex(monthRegex, 'toMonth must be YYYY-MM'),
    staffIds: z.array(z.string().uuid()).max(200).optional(),
  }) as z.ZodType<CopyStaffTargetsInput>,
};
