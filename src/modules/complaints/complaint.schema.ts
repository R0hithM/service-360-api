import { z } from 'zod';
import {
  ComplaintCustomerType,
  ComplaintPriority,
  ComplaintStatus,
  ComplaintHistoryItem,
} from '../../models/entities/complaint';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const TICKET_NUMBER_REGEX = /^CMP-\d+$/i;

/**
 * Normalizes phone numbers to raw numeric digits.
 */
export function normalizePhoneNumber(rawPhone: string): string {
  if (!rawPhone || typeof rawPhone !== 'string') return '';
  return rawPhone.replace(/\D/g, '');
}

/**
 * Validates phone numbers: strictly 10 numeric digits.
 */
export function isValidPhoneNumber(rawPhone: string): boolean {
  if (!rawPhone || typeof rawPhone !== 'string') return false;
  const normalized = normalizePhoneNumber(rawPhone);
  return /^\d{10}$/.test(normalized);
}

export function isValidComplaintIdentifier(id: string): boolean {
  if (!id || typeof id !== 'string') return false;
  const trimmed = id.trim();
  return UUID_REGEX.test(trimmed) || TICKET_NUMBER_REGEX.test(trimmed);
}

export interface ComplaintDto {
  complaintId: string;
  organizationId: string;
  complaintNumber: string;
  customerType: ComplaintCustomerType;
  customerId?: string | null;
  customerName: string;
  customerPhone: string;
  customerEmail?: string | null;
  customerAddress?: string | null;
  subject: string;
  priority: ComplaintPriority;
  status: ComplaintStatus;
  assignedAgentId?: string | null;
  assignedAgentName?: string | null;
  scheduledDate?: string | null;
  timeSlot?: string | null;
  remarks: string;
  serviceRequestId?: string | null;
  serviceRequestNumber?: string | null;
  productCategoryName?: string | null;
  history: ComplaintHistoryItem[];
  createdDate: number;
  updatedDate: number;
}

export interface ListComplaintsResponseDto {
  items: ComplaintDto[];
  pagination: {
    page: number;
    limit: number;
    totalCount: number;
    totalPages: number;
  };
}

export interface CreateComplaintInput {
  customerType?: ComplaintCustomerType;
  customerId?: string | null;
  customerProductId?: string | null;
  customerName: string;
  customerPhone: string;
  customerEmail?: string | null;
  customerAddress?: string | null;
  subject: string;
  priority?: ComplaintPriority;
  assignedAgentId?: string | null;
  assignedAgentName?: string | null;
  scheduledDate?: string | null;
  timeSlot?: string | null;
  remarks: string;
}

export interface UpdateComplaintInput {
  subject?: string;
  priority?: ComplaintPriority;
  status?: ComplaintStatus;
  assignedAgentId?: string | null;
  assignedAgentName?: string | null;
  scheduledDate?: string | null;
  timeSlot?: string | null;
  remarks?: string;
  logNote?: string;
}

export interface ListComplaintsQuery {
  page?: number;
  limit?: number;
  search?: string;
  status?: string;
  priority?: string;
  customerType?: string;
  customerId?: string;
  sortBy?: 'createdDate' | 'complaintNumber' | 'priority' | 'status';
  sortOrder?: 'ASC' | 'DESC';
}

export const complaintSchemas = {
  create: z.object({
    customerType: z.enum(['Existing', 'Guest']).optional().default('Existing'),
    customerId: z.string().uuid().nullable().optional(),
    customerProductId: z.string().uuid().nullable().optional(),
    customerName: z.string().trim().min(2, 'Customer name must be at least 2 characters'),
    customerPhone: z
      .string()
      .trim()
      .min(10, 'Customer phone must be at least 10 characters')
      .refine(
        (val) => isValidPhoneNumber(val),
        'Customer phone must contain a valid 10-digit mobile or landline number'
      )
      .transform(normalizePhoneNumber),
    customerEmail: z.string().trim().email().nullable().optional(),
    customerAddress: z.string().trim().nullable().optional(),
    subject: z.string().trim().min(1, 'Subject / issue is required'),
    priority: z.enum(['Low', 'Medium', 'High', 'Critical']).optional().default('Medium'),
    assignedAgentId: z.string().uuid().nullable().optional(),
    assignedAgentName: z.string().trim().nullable().optional(),
    scheduledDate: z.string().trim().nullable().optional(),
    timeSlot: z.string().trim().nullable().optional(),
    remarks: z.string().trim().min(1, 'Remarks / justification is required'),
  }),
  update: z.object({
    subject: z.string().trim().min(1).optional(),
    priority: z.enum(['Low', 'Medium', 'High', 'Critical']).optional(),
    status: z.enum(['Open', 'Assigned', 'In Progress', 'Resolved', 'Cancelled']).optional(),
    assignedAgentId: z.string().uuid().nullable().optional(),
    assignedAgentName: z.string().trim().nullable().optional(),
    scheduledDate: z.string().trim().nullable().optional(),
    timeSlot: z.string().trim().nullable().optional(),
    remarks: z.string().trim().optional(),
    logNote: z.string().trim().optional(),
  }),
  params: z.object({
    id: z
      .string()
      .trim()
      .refine(
        (val) => isValidComplaintIdentifier(val),
        'Identifier must be a valid UUID or ticket number in CMP-xxxxx format'
      ),
  }),
  query: z.object({
    page: z.coerce.number().int().min(1).optional().default(1),
    limit: z.coerce.number().int().min(1).max(100).optional().default(50),
    search: z.string().optional(),
    status: z.string().optional(),
    priority: z.string().optional(),
    customerType: z.string().optional(),
    customerId: z.string().uuid().optional(),
    sortBy: z.enum(['createdDate', 'complaintNumber', 'priority', 'status']).optional().default('createdDate'),
    sortOrder: z.enum(['ASC', 'DESC']).optional().default('DESC'),
  }),
};
