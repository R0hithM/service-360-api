import { z } from 'zod';
import {
  ComplaintCustomerType,
  ComplaintPriority,
  ComplaintStatus,
  ComplaintHistoryItem,
} from '../../models/entities/complaint';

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
    customerName: z.string().min(1, 'Customer name is required'),
    customerPhone: z
      .string()
      .min(10, 'Customer phone must be at least 10 characters')
      .refine(
        (val) => val.replace(/\D/g, '').length >= 10,
        'Customer phone must contain at least 10 numeric digits'
      ),
    customerEmail: z.string().email().nullable().optional(),
    customerAddress: z.string().nullable().optional(),
    subject: z.string().min(1, 'Subject / issue is required'),
    priority: z.enum(['Low', 'Medium', 'High', 'Critical']).optional().default('Medium'),
    assignedAgentId: z.string().uuid().nullable().optional(),
    assignedAgentName: z.string().nullable().optional(),
    scheduledDate: z.string().nullable().optional(),
    timeSlot: z.string().nullable().optional(),
    remarks: z.string().min(1, 'Remarks / justification is required'),
  }),
  update: z.object({
    subject: z.string().min(1).optional(),
    priority: z.enum(['Low', 'Medium', 'High', 'Critical']).optional(),
    status: z.enum(['Open', 'Assigned', 'In Progress', 'Resolved', 'Cancelled']).optional(),
    assignedAgentId: z.string().uuid().nullable().optional(),
    assignedAgentName: z.string().nullable().optional(),
    scheduledDate: z.string().nullable().optional(),
    timeSlot: z.string().nullable().optional(),
    remarks: z.string().optional(),
    logNote: z.string().optional(),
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
