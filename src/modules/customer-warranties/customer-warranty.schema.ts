import { z } from 'zod';
import { WarrantyServiceStatus } from '../../models/entities/customer-warranty-service';

export interface CustomerWarrantyServiceDto {
  customerWarrantyServiceId: string;
  organizationId: string;
  customerId: string;
  customerProductId: string;
  serviceNumber: string;
  sequenceNumber: number;
  serviceType: string;
  coverage: string;
  scheduledDate: string;
  technicianId: string | null;
  technicianName: string | null;
  status: WarrantyServiceStatus;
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

export interface ProductWarrantyDto {
  customerProductId: string;
  productId: string | null;
  productName: string;
  productCategoryName?: string | null;
  brand: string | null;
  modelName: string | null;
  sku: string | null;
  serialNumber: string | null;
  invoiceNumber: string | null;
  purchaseDate: string | null;
  warrantyPeriod: string;
  startDate: string;
  endDate: string;
  totalServices: number;
  completedServices: number;
  servicesRatio: string;
  status: 'Active' | 'Expired' | 'Expiring Soon' | 'No Warranty';
  services: CustomerWarrantyServiceDto[];
}

export interface WarrantyHistoryItemDto {
  customerWarrantyServiceId: string;
  serviceNumber: string;
  sequenceNumber: number;
  customerProductId: string;
  productName: string;
  serialNumber: string | null;
  serviceType: string;
  coverage: string;
  scheduledDate: string;
  serviceDate: string;
  technicianId: string | null;
  technicianName: string | null;
  status: WarrantyServiceStatus;
  completedDate: string | null;
  completedBy: string | null;
  completionNotes: string | null;
}

export interface AssignTechnicianInput {
  technicianId: string;
  technicianName?: string;
}

export interface RescheduleServiceInput {
  scheduledDate: string; // YYYY-MM-DD
}

export interface StartServiceInput {
  startedDate?: string;
}

export interface CompleteServiceInput {
  completedDate?: string; // YYYY-MM-DD
  completedBy?: string;
  completionNotes?: string;
}

export interface CancelServiceInput {
  cancellationReason: string;
}


export interface OrganizationWarrantyItemDto {
  customerProductId: string;
  warrantyReference: string;
  customerId: string;
  customerName: string;
  customerPhone: string;
  customerEmail?: string | null;
  customerAddress: string;
  productId: string | null;
  productName: string;
  productCategoryName?: string | null;
  brand: string | null;
  modelName: string | null;
  sku: string | null;
  serialNumber: string | null;
  invoiceNumber: string | null;
  purchaseDate: string | null;
  startDate: string;
  endDate: string;
  daysRemaining: number;
  status: 'Active' | 'Expiring' | 'Expired';
  warrantyPeriod: string;
  totalServices: number;
  completedServices: number;
  servicesRatio: string;
}

export interface OrganizationWarrantiesSummaryDto {
  activeCount: number;
  expiringCount: number;
  expiredCount: number;
  totalRegisteredProducts: number;
  allCount: number;
}

export interface OrganizationWarrantiesResponseDto {
  items: OrganizationWarrantyItemDto[];
  summary: OrganizationWarrantiesSummaryDto;
  total: number;
  page?: number;
  limit?: number;
}

export interface ListOrganizationWarrantiesQuery {
  status?: string;
  period?: string;
  startDate?: string;
  endDate?: string;
  search?: string;
  page?: number;
  limit?: number;
}

export interface ListWarrantyHistoryQuery {
  customerProductId?: string;
  status?: string;
  search?: string;
  page?: number;
  limit?: number;
}

export const customerWarrantySchemas = {
  assign: z.object({
    technicianId: z.string().uuid(),
    technicianName: z.string().optional(),
  }),

  reschedule: z.object({
    scheduledDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be in YYYY-MM-DD format'),
  }),

  start: z.object({
    startedDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be in YYYY-MM-DD format').optional(),
  }),

  complete: z.object({
    completedDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be in YYYY-MM-DD format').optional(),
    completedBy: z.string().optional(),
    completionNotes: z.string().optional(),
  }),

  cancel: z.object({
    cancellationReason: z.string().min(1, 'Cancellation reason is required'),
  }),

  organizationWarrantiesQuery: z.object({
    status: z.string().optional(),
    period: z.string().optional(),
    startDate: z.string().optional(),
    endDate: z.string().optional(),
    search: z.string().optional(),
    page: z.coerce.number().int().min(1).optional().default(1),
    limit: z.coerce.number().int().min(1).max(500).optional().default(100),
  }),

  historyQuery: z.object({
    customerProductId: z.string().uuid().optional(),
    status: z.string().optional(),
    search: z.string().optional(),
    page: z.coerce.number().int().min(1).optional().default(1),
    limit: z.coerce.number().int().min(1).max(100).optional().default(50),
  }),

  idParams: z.object({
    id: z.string().uuid(),
  }),

  customerParams: z.object({
    customerId: z.string().uuid(),
  }),

  productParams: z.object({
    customerProductId: z.string().uuid(),
  }),
};

