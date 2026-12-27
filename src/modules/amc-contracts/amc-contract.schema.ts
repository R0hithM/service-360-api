import { z } from 'zod';
import { AmcContractStatus } from '../../models/entities/customer-amc-contract';
import { AmcVisitStatus } from '../../models/entities/amc-service-visit';

export interface AmcServiceVisitDto {
  amcServiceVisitId: string;
  organizationId: string;
  amcContractId: string;
  customerId: string;
  customerProductId: string;
  visitNumber: string;
  sequenceNumber: number;
  serviceType: string;
  coverage: string;
  scheduledDate: string;
  technicianId: string | null;
  technicianName: string | null;
  status: AmcVisitStatus;
  startedDate: string | null;
  completedDate: string | null;
  completedBy: string | null;
  completionNotes: string | null;
  cancellationReason: string | null;
  serviceRequestId?: string | null;
  invoiceId?: string | null;
  invoiceNumber?: string | null;
  createdDate: number;
  updatedDate: number;
}

export interface AmcContractDto {
  amcContractId: string;
  organizationId: string;
  contractNumber: string;
  customerId: string;
  customerName?: string;
  customerPhone?: string | null;
  customerAddress?: string | null;
  customerProductId: string;
  productName?: string;
  productCategoryName?: string | null;
  serialNumber?: string | null;
  amcPlanId: string;
  planName?: string;
  planCoverage?: string | null;
  validityMonths?: number;
  invoiceId: string | null;
  invoiceNumber?: string | null;
  startDate: string;
  endDate: string;
  basePrice: number;
  taxAmount: number;
  discountAmount: number;
  grandTotal: number;
  amountPaid: number;
  balanceDue: number;
  totalVisits: number;
  completedVisits: number;
  activeMissedCount?: number;
  activeMissedVisits?: AmcServiceVisitDto[];
  historicalMissedCount?: number;
  expiredUnusedVisits?: number;
  visitsRatio: string;
  daysRemaining: number;
  status: AmcContractStatus;
  paymentMethod: string | null;
  dueDate: string | null;
  nextServiceDate?: string | null;
  notes: string | null;
  visits?: AmcServiceVisitDto[];
  createdDate: number;
  updatedDate: number;
}

export interface ListAmcContractsResponseDto {
  items: AmcContractDto[];
  summary: {
    totalActive: number;
    totalExpiring: number;
    totalExpired: number;
    totalContracts: number;
  };
  pagination: {
    page: number;
    limit: number;
    totalCount: number;
    totalPages: number;
  };
}

export interface CreateAmcContractInput {
  customerId: string;
  customerProductId: string;
  amcPlanId: string;
  contractNumber?: string;
  startDate: string;
  endDate: string;
  basePrice: number;
  taxAmount: number;
  discountAmount: number;
  grandTotal: number;
  amountPaid: number;
  balanceDue: number;
  paymentMethod?: string | null;
  payments?: Array<{ paymentMode: string; amount: number }>;
  dueDate?: string | null;
  dueNote?: string | null;
  nextServiceDate: string;
  invoiceCategory?: string;
  notes?: string | null;
  generateInvoice?: boolean;
}

export interface AssignVisitInput {
  technicianId: string;
  technicianName?: string;
}

export interface CompleteVisitInput {
  completedDate?: string;
  completedBy?: string;
  completionNotes?: string;
}

export const amcContractSchemas = {
  create: z.object({
    customerId: z.string().uuid(),
    customerProductId: z.string().uuid(),
    amcPlanId: z.string().uuid(),
    contractNumber: z.string().optional(),
    startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Start date must be in YYYY-MM-DD format'),
    endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'End date must be in YYYY-MM-DD format'),
    basePrice: z.number().min(0),
    taxAmount: z.number().min(0),
    discountAmount: z.number().min(0),
    grandTotal: z.number().min(0),
    amountPaid: z.number().min(0),
    balanceDue: z.number().min(0),
    paymentMethod: z.string().optional().nullable(),
    payments: z
      .array(
        z.object({
          paymentMode: z.string().trim().min(1).max(50),
          amount: z.number().positive(),
        }),
      )
      .optional(),
    dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Due date must be in YYYY-MM-DD format').optional().nullable(),
    dueNote: z.string().optional().nullable(),
    nextServiceDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Next service date must be in YYYY-MM-DD format'),
    invoiceCategory: z.string().max(50).optional(),
    notes: z.string().optional().nullable(),
    generateInvoice: z.boolean().optional().default(true),
  }),

  query: z.object({
    status: z.string().optional(),
    search: z.string().optional(),
    page: z.coerce.number().int().min(1).optional().default(1),
    limit: z.coerce.number().int().min(1).max(200).optional().default(50),
  }),

  assignVisit: z.object({
    technicianId: z.string().uuid(),
    technicianName: z.string().optional(),
  }),

  completeVisit: z.object({
    completedDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be in YYYY-MM-DD format').optional(),
    completedBy: z.string().optional(),
    completionNotes: z.string().optional(),
  }),

  contractParams: z.object({
    contractId: z.string().min(1),
  }),

  customerParams: z.object({
    customerId: z.string().min(1),
  }),

  visitParams: z.object({
    visitId: z.string().min(1),
  }),
};
