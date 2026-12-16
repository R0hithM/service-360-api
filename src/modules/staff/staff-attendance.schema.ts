import { z } from 'zod';

const isoDateString = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be in YYYY-MM-DD format');

export const attendanceMonthQuerySchema = z.object({
  year: z.coerce.number().int().min(2020).max(2100),
  month: z.coerce.number().int().min(1).max(12),
});

export const attendanceYearQuerySchema = z.object({
  year: z.coerce.number().int().min(2020).max(2100),
});

export const teamAttendanceQuerySchema = z.object({
  year: z.coerce.number().int().min(2020).max(2100),
  month: z.coerce.number().int().min(1).max(12),
  staffType: z.string().trim().optional(),
  staffId: z.string().uuid().optional(),
});

export const shiftActionSchema = z
  .object({
    action: z.enum([
      'login',
      'break_request',
      'request_break',
      'break_start',
      'break_end',
      'end_break',
      'logout',
    ]),
    workDate: isoDateString.optional(),
    location: z.string().trim().max(255).optional().nullable(),
    breakType: z.enum(['Lunch', 'Short Break', 'Personal']).optional(),
    plannedMinutes: z.coerce.number().int().min(5).max(180).optional(),
    breakId: z.string().uuid().optional().nullable(),
  })
  .strict();

export const weekOffMutationSchema = z
  .object({
    action: z.enum(['mark', 'move', 'remove', 'toggle_weekday']),
    date: isoDateString.optional(),
    fromDate: isoDateString.optional(),
    toDate: isoDateString.optional(),
    reason: z.string().trim().max(255).optional().nullable(),
    enabled: z.boolean().optional(),
    weekdayIndex: z.coerce.number().int().min(0).max(6).optional(),
    year: z.coerce.number().int().min(2020).max(2100).optional(),
    month: z.coerce.number().int().min(1).max(12).optional(),
  })
  .strict();

export const createLeaveRequestSchema = z
  .object({
    leaveType: z.enum(['Full Day Leave', 'Half Day Leave']),
    fromDate: isoDateString,
    toDate: isoDateString.optional(),
    reason: z.string().trim().min(1).max(500),
  })
  .strict();

export const updateLeaveRequestSchema = z
  .object({
    action: z.enum(['edit', 'approve', 'reject', 'cancel']),
    leaveType: z.enum(['Full Day Leave', 'Half Day Leave']).optional(),
    fromDate: isoDateString.optional(),
    toDate: isoDateString.optional(),
    reason: z.string().trim().min(1).max(500).optional(),
  })
  .strict();

export const leaveIdParamsSchema = z.object({
  id: z.string().uuid(),
  leaveId: z.string().uuid(),
});

export const staffAttendanceSchemas = {
  monthQuery: attendanceMonthQuerySchema,
  yearQuery: attendanceYearQuerySchema,
  teamQuery: teamAttendanceQuerySchema,
  shiftAction: shiftActionSchema,
  weekOffMutation: weekOffMutationSchema,
  createLeave: createLeaveRequestSchema,
  updateLeave: updateLeaveRequestSchema,
  leaveParams: leaveIdParamsSchema,
} as const;

export type ShiftActionInput = z.infer<typeof shiftActionSchema>;
export type WeekOffMutationInput = z.infer<typeof weekOffMutationSchema>;
export type CreateLeaveRequestInput = z.infer<typeof createLeaveRequestSchema>;
export type UpdateLeaveRequestInput = z.infer<typeof updateLeaveRequestSchema>;
