import { z } from 'zod';

export const CalendarEventSourceTypeSchema = z.enum([
  'calendar_event',
  'service_request',
  'amc_visit',
  'complaint',
]);

export const CalendarEventStatusSchema = z.enum([
  'Pending',
  'Upcoming',
  'Scheduled',
  'Assigned',
  'Open',
  'In Progress',
  'Completed',
  'Resolved',
  'Cancelled',
]);

export const ListCalendarEventsQuerySchema = z
  .object({
    fromDate: z
      .string()
      .trim()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'fromDate must be YYYY-MM-DD')
      .optional(),
    toDate: z
      .string()
      .trim()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'toDate must be YYYY-MM-DD')
      .optional(),
  })
  .refine((q) => !q.fromDate || !q.toDate || q.fromDate <= q.toDate, {
    message: 'fromDate must be less than or equal to toDate',
    path: ['fromDate'],
  });

export const CreateCalendarEventSchema = z.object({
  title: z.string().trim().min(1, 'Event title is required').max(255),
  category: z.string().trim().min(1, 'Category is required').max(100),
  categoryId: z.string().uuid().optional().nullable(),
  dateStr: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, 'dateStr must be YYYY-MM-DD'),
  start: z.number().int().min(0).max(23).default(9),
  dur: z.number().int().min(1).max(24).default(2),
  tech: z.string().trim().min(1, 'Technician is required').max(150),
  techId: z.string().uuid().optional().nullable(),
  remarks: z.string().trim().max(2000).optional().nullable(),
});

export const UpdateCalendarEventSchema = z.object({
  title: z.string().trim().min(1).max(255).optional(),
  category: z.string().trim().min(1).max(100).optional(),
  categoryId: z.string().uuid().optional().nullable(),
  dateStr: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, 'dateStr must be YYYY-MM-DD').optional(),
  start: z.number().int().min(0).max(23).optional(),
  dur: z.number().int().min(1).max(24).optional(),
  tech: z.string().trim().min(1).max(150).optional(),
  techId: z.string().uuid().optional().nullable(),
  status: CalendarEventStatusSchema.optional(),
  remarks: z.string().trim().max(2000).optional().nullable(),
  rescheduleReason: z.string().trim().max(500).optional().nullable(),
});

export type CalendarEventSourceType =
  | 'calendar_event'
  | 'service_request'
  | 'amc_visit'
  | 'complaint';
export const VALID_STATUSES_BY_SOURCE: Record<CalendarEventSourceType, ReadonlySet<string>> = {
  calendar_event: new Set(['Pending', 'Scheduled', 'In Progress', 'Completed', 'Cancelled']),
  service_request: new Set(['Scheduled', 'Assigned', 'In Progress', 'Completed', 'Cancelled']),
  amc_visit: new Set(['Upcoming', 'Assigned', 'In Progress', 'Completed', 'Cancelled']),
  complaint: new Set(['Open', 'Assigned', 'In Progress', 'Resolved', 'Cancelled']),
};

export type ListCalendarEventsQuery = z.infer<typeof ListCalendarEventsQuerySchema>;
export type CreateCalendarEventInput = z.infer<typeof CreateCalendarEventSchema>;
export type UpdateCalendarEventInput = z.infer<typeof UpdateCalendarEventSchema>;

export interface CreateCalendarEventBody {
  title: string;
  category: string;
  categoryId?: string | null;
  dateStr: string;
  start: number;
  dur: number;
  tech: string;
  techId?: string | null;
  remarks?: string | null;
}

export interface UpdateCalendarEventBody {
  title?: string;
  category?: string;
  categoryId?: string | null;
  dateStr?: string;
  start?: number;
  dur?: number;
  tech?: string;
  techId?: string | null;
  status?: string;
  remarks?: string | null;
  rescheduleReason?: string | null;
}

export interface CalendarEventDto {
  id: string;
  code: string;
  sourceType: CalendarEventSourceType;
  sourceId: string;
  customerId: string | null;
  dateStr: string;
  start: number;
  dur: number;
  title: string;
  tone: string;
  tech: string;
  techId: string | null;
  type: string;
  categoryId: string | null;
  status: string;
  remarks: string | null;
  rescheduleReason: string | null;
  completedAt: number | null;
}
