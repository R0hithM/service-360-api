import { z } from 'zod';
import {
  ServiceRequestPriority,
  ServiceRequestStatus,
  ServiceRequestType,
} from '../../models/entities/customer-service-request';

export interface CustomerServiceRequestDto {
  serviceRequestId: string;
  organizationId: string;
  requestNumber: string;
  customerId: string;
  customerName?: string;
  customerPhone?: string | null;
  customerProductId?: string | null;
  productName?: string;
  brand?: string | null;
  modelName?: string | null;
  serialNumber?: string | null;
  serviceCategory: string;
  serviceType: ServiceRequestType;
  serviceLocation: string;
  scheduledDate: string;
  timeSlot: string;
  priority: ServiceRequestPriority;
  technicianId?: string | null;
  technicianName?: string | null;
  status: ServiceRequestStatus;
  complaintRemarks?: string | null;
  internalNotes?: string | null;
  startedDate?: string | null;
  completedDate?: string | null;
  completedBy?: string | null;
  completionNotes?: string | null;
  cancellationReason?: string | null;
  createdDate: number;
  updatedDate: number;
}

export interface ListCustomerServiceRequestsResponseDto {
  items: CustomerServiceRequestDto[];
  pagination: {
    page: number;
    limit: number;
    totalCount: number;
    totalPages: number;
  };
}

export interface CreateServiceRequestInput {
  customerId: string;
  customerProductId?: string | null;
  serviceCategory: string;
  serviceType: ServiceRequestType;
  serviceLocation: string;
  scheduledDate: string;
  timeSlot: string;
  priority?: ServiceRequestPriority;
  technicianId?: string | null;
  technicianName?: string | null;
  complaintRemarks?: string | null;
  internalNotes?: string | null;
}

export interface UpdateServiceRequestInput {
  serviceCategory?: string;
  serviceType?: ServiceRequestType;
  serviceLocation?: string;
  scheduledDate?: string;
  timeSlot?: string;
  priority?: ServiceRequestPriority;
  technicianId?: string | null;
  technicianName?: string | null;
  complaintRemarks?: string | null;
  internalNotes?: string | null;
}

export interface AssignServiceRequestTechnicianInput {
  technicianId: string;
  technicianName?: string;
}
export type AssignTechnicianInput = AssignServiceRequestTechnicianInput;

export interface UpdateServiceRequestStatusInput {
  status: ServiceRequestStatus;
  startedDate?: string;
  completedDate?: string;
  completedBy?: string;
  completionNotes?: string;
  cancellationReason?: string;
}
export type UpdateStatusInput = UpdateServiceRequestStatusInput;

export const isValidCalendarDate = (dateStr: string): boolean => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return false;
  const [yearStr, monthStr, dayStr] = dateStr.split('-');
  const year = Number(yearStr);
  const month = Number(monthStr);
  const day = Number(dayStr);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const date = new Date(year, month - 1, day);
  return (
    date.getFullYear() === year &&
    date.getMonth() === month - 1 &&
    date.getDate() === day
  );
};

export const customerServiceRequestSchemas = {
  create: z.object({
    customerId: z.string().uuid(),
    customerProductId: z.string().uuid().optional().nullable(),
    serviceCategory: z.string().min(1, 'Service category is required'),
    serviceType: z.enum(['Warranty', 'Out-of-Warranty', 'AMC', 'Paid Service']),
    serviceLocation: z.string().min(1, 'Service location is required'),
    scheduledDate: z
      .string()
      .refine(
        isValidCalendarDate,
        'Scheduled date must be a valid calendar date in YYYY-MM-DD format'
      ),
    timeSlot: z.string().min(1, 'Time slot is required'),
    priority: z.enum(['Low', 'Medium', 'High', 'Critical']).optional().default('Medium'),
    technicianId: z.string().uuid().optional().nullable(),
    technicianName: z.string().optional().nullable(),
    complaintRemarks: z.string().optional().nullable(),
    internalNotes: z.string().optional().nullable(),
  }),

  update: z.object({
    serviceCategory: z.string().min(1).optional(),
    serviceType: z.enum(['Warranty', 'Out-of-Warranty', 'AMC', 'Paid Service']).optional(),
    serviceLocation: z.string().min(1).optional(),
    scheduledDate: z
      .string()
      .refine(
        isValidCalendarDate,
        'Scheduled date must be a valid calendar date in YYYY-MM-DD format'
      )
      .optional(),
    timeSlot: z.string().min(1).optional(),
    priority: z.enum(['Low', 'Medium', 'High', 'Critical']).optional(),
    technicianId: z.string().uuid().optional().nullable(),
    technicianName: z.string().optional().nullable(),
    complaintRemarks: z.string().optional().nullable(),
    internalNotes: z.string().optional().nullable(),
  }),

  query: z.object({
    status: z
      .enum(['Scheduled', 'Assigned', 'In Progress', 'Completed', 'Cancelled'])
      .optional(),
    serviceType: z
      .enum(['Warranty', 'Out-of-Warranty', 'AMC', 'Paid Service'])
      .optional(),
    priority: z
      .enum(['Low', 'Medium', 'High', 'Critical'])
      .optional(),
    customerId: z.string().uuid('Invalid customer ID format').optional(),
    search: z.string().max(255).optional(),
    page: z.coerce.number().int().min(1).optional().default(1),
    limit: z.coerce.number().int().min(1).max(200).optional().default(50),
  }),

  assignTechnician: z.object({
    technicianId: z.string().uuid(),
    technicianName: z.string().optional(),
  }),

  updateStatus: z.object({
    status: z.enum(['Scheduled', 'Assigned', 'In Progress', 'Completed', 'Cancelled']),
    startedDate: z
      .string()
      .refine(
        isValidCalendarDate,
        'Started date must be a valid calendar date in YYYY-MM-DD format'
      )
      .optional(),
    completedDate: z
      .string()
      .refine(
        isValidCalendarDate,
        'Completed date must be a valid calendar date in YYYY-MM-DD format'
      )
      .optional(),
    completedBy: z.string().optional(),
    completionNotes: z.string().optional(),
    cancellationReason: z.string().optional(),
  }),

  params: z.object({
    id: z.string().uuid('Invalid service request ID format'),
  }),

  customerParams: z.object({
    customerId: z.string().uuid('Invalid customer ID format'),
  }),
};

export const ALLOWED_STATUS_TRANSITIONS: Record<ServiceRequestStatus, ServiceRequestStatus[]> = {
  Scheduled: ['Assigned', 'Cancelled'],
  Assigned: ['In Progress', 'Scheduled', 'Cancelled'],
  'In Progress': ['Completed', 'Cancelled'],
  Completed: [],
  Cancelled: [],
};
