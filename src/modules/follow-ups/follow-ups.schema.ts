import { z } from 'zod';
import { requiredTenDigitPhoneSchema } from '../../utils/phone.utils';

export const FollowUpSourceTypeSchema = z.enum(['lead', 'customer', 'manual']);
export const FollowUpChannelSchema = z.enum(['Call', 'WhatsApp', 'Email', 'In-person']);
export const FollowUpStatusSchema = z.enum([
  'Scheduled',
  'Missed',
  'Completed',
  'Pending',
  'Cancelled',
]);
export const FollowUpOutcomeTypeSchema = z.enum([
  'Completed',
  'Missed',
  'Pending',
  'Rescheduled',
  'Cancelled',
]);

export const ListFollowUpsQuerySchema = z.object({
  search: z.string().trim().optional(),
  status: z.string().trim().optional(),
  channel: z.string().trim().optional(),
  sourceType: FollowUpSourceTypeSchema.optional(),
  fromDate: z.string().trim().optional(),
  toDate: z.string().trim().optional(),
});

export const CreateFollowUpSchema = z
  .object({
    sourceType: FollowUpSourceTypeSchema.default('manual'),
    sourceId: z.string().uuid().optional().nullable(),
    contactName: z.string().trim().min(1, 'Contact name is required').max(255),
    phone: requiredTenDigitPhoneSchema('Phone'),
    productInterest: z.string().trim().max(255).optional().nullable(),
    address: z.string().trim().max(1000).optional().nullable(),
    channel: FollowUpChannelSchema.default('Call'),
    scheduledAt: z.number().int().positive('Scheduled timestamp must be positive'),
    status: z.enum(['Scheduled', 'Completed', 'Missed', 'Pending']).default('Scheduled'),
    outcome: z.string().trim().max(2000).optional().nullable(),
    notes: z.string().trim().max(2000).optional().nullable(),
  })
  .superRefine((val, ctx) => {
    if (val.sourceType === 'lead' && !val.sourceId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'sourceId (leadId) is required when sourceType is lead',
        path: ['sourceId'],
      });
    }
    if (val.sourceType === 'customer' && !val.sourceId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'sourceId (customerId) is required when sourceType is customer',
        path: ['sourceId'],
      });
    }
    if (val.status === 'Completed' && (!val.outcome || !val.outcome.trim())) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Outcome feedback is required when creating a Completed follow-up',
        path: ['outcome'],
      });
    }
  });

export const LogFollowUpOutcomeSchema = z
  .object({
    outcomeType: FollowUpOutcomeTypeSchema,
    outcomeRemarks: z.string().trim().min(1, 'Outcome remarks are required').max(2000),
    rescheduledAt: z.number().int().positive().optional().nullable(),
  })
  .superRefine((val, ctx) => {
    if (val.outcomeType === 'Rescheduled' && !val.rescheduledAt) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'rescheduledAt is required when outcomeType is Rescheduled',
        path: ['rescheduledAt'],
      });
    }
  });

export type ListFollowUpsQuery = z.infer<typeof ListFollowUpsQuerySchema>;
export type CreateFollowUpInput = z.infer<typeof CreateFollowUpSchema>;
export type LogFollowUpOutcomeInput = z.infer<typeof LogFollowUpOutcomeSchema>;

export interface CreateFollowUpBody {
  sourceType?: 'lead' | 'customer' | 'manual';
  sourceId?: string | null;
  contactName: string;
  phone: string;
  productInterest?: string | null;
  address?: string | null;
  channel?: 'Call' | 'WhatsApp' | 'Email' | 'In-person';
  scheduledAt: number;
  status?: 'Scheduled' | 'Completed' | 'Missed' | 'Pending';
  outcome?: string | null;
  notes?: string | null;
}

export interface LogFollowUpOutcomeBody {
  outcomeType: 'Completed' | 'Missed' | 'Pending' | 'Rescheduled' | 'Cancelled';
  outcomeRemarks: string;
  rescheduledAt?: number | null;
}

export interface FollowUpDto {
  id: string;
  code: string;
  sourceType: 'lead' | 'customer' | 'manual';
  leadId: string | null;
  leadFollowupId: string | null;
  customerId: string | null;
  convertedLeadId: string | null;
  contactName: string;
  phone: string;
  productInterest: string;
  address: string | null;
  channel: string;
  scheduledAt: number;
  status: string;
  notes: string | null;
  outcome: string | null;
  completedAt: number | null;
  createdDate: number;
  updatedDate: number;
}

export interface FollowUpStatsDto {
  total: number;
  scheduled: number;
  missed: number;
  completed: number;
  pending: number;
}

export interface FollowUpListResponseDto {
  data: FollowUpDto[];
  stats: FollowUpStatsDto;
}

export interface ConvertFollowUpToLeadResultDto {
  followUp: FollowUpDto;
  leadId: string;
  leadCode: string;
}
