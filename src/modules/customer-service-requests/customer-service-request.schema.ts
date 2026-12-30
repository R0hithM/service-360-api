import { z } from 'zod';
import { optionalTenDigitPhoneSchema } from '../../utils/phone.utils';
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
  productCategoryId?: string | null;
  productName?: string;
  productCategoryName?: string | null;
  brand?: string | null;
  modelName?: string | null;
  serialNumber?: string | null;
  serviceCategory: string;
  additionalCharges?: AdditionalChargeItemInput[];
  labourFee?: number | null;
  discountAmount?: number | null;
  taxAmount?: number | null;
  taxMode?: 'included' | 'excluded' | string | null;
  isFullCoverage?: boolean;
  coverageWaiverAmount?: number | null;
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
  nextServiceDate?: string | null;
  completedBy?: string | null;
  completionNotes?: string | null;
  cancellationReason?: string | null;
  customerType?: 'Existing' | 'Guest';
  complaintId?: string | null;
  complaintNumber?: string | null;
  invoiceId?: string | null;
  manualBillNumber?: string | null;
  billDate?: string | null;
  billScanUrl?: string | null;
  totalCharges?: number | null;
  customerPaidAmount?: number | null;
  customerBalanceDue?: number | null;
  paymentMode?: string | null;
  paymentReference?: string | null;
  cashHandedOver?: number | null;
  handoverCashAmount?: number | null;
  handoverUpiAmount?: number | null;
  officeVerifiedCash?: number | null;
  cashShortfall?: number | null;
  shortfallReason?: string | null;
  shortfallSettlementNotes?: string | null;
  verificationNotes?: string | null;
  closedBy?: string | null;
  closureTimestamp?: number | null;
  approvalStatus?: 'pending' | 'approved' | 'rejected' | null;
  paymentStatus?: string | null;
  directOfficeAmount?: number | null;
  agentFeedbackType?: 'reschedule_request' | 'cancel_request' | null;
  agentFeedbackNote?: string | null;
  agentRequestedDate?: string | null;
  agentFeedbackAt?: number | null;
  productVerified?: boolean;
  barcodeVerified?: boolean;
  barcodeVerificationMethod?: 'barcode_scan' | 'manual_entry' | null;
  verifiedSerialCode?: string | null;
  barcodeVerifiedAt?: number | null;
  startImages?: Array<{ mediaId: string; url: string; originalName?: string | null }>;
  completeImages?: Array<{ mediaId: string; url: string; originalName?: string | null }>;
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

export interface CustomerServiceRequestStats {
  total: number;
  scheduled: number;
  assigned: number;
  inProgress: number;
  completed: number;
  cancelled: number;
  unassigned: number;
  byType: {
    warranty: number;
    outOfWarranty: number;
    amc: number;
    paidService: number;
  };
  todayCount: number;
  tomorrowCount: number;
  nextWeekCount: number;
  overdueCount: number;
  nextDayCancelledCount: number;
}

export interface CreateServiceRequestInput {
  customerId?: string;
  customerType?: 'Existing' | 'Guest';
  customerName?: string;
  customerPhone?: string;
  customerAddress?: string;
  customerProductId?: string | null;
  productCategoryId?: string | null;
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

export const completeAndCloseServiceRequestSchema = z.object({
  workVerified: z.boolean().default(true),
  verificationRemarks: z.string().optional().nullable(),
  customerProductId: z.string().uuid().optional().nullable(),
  guestEquipmentName: z.string().optional().nullable(),

  usedParts: z
    .array(
      z.object({
        sparePartId: z.string().uuid('Invalid spare part ID format'),
        name: z.string().optional().nullable(),
        sku: z.string().optional().nullable(),
        source: z.enum(['trunk', 'store']),
        quantity: z.number().int().positive('Quantity must be greater than zero'),
        unitPrice: z.number().min(0, 'Unit price cannot be negative'),
        isCovered: z.boolean().default(false),
      })
    )
    .optional()
    .default([]),

  serviceCategory: z.string().trim().min(1).max(100).optional().nullable(),
  additionalCharges: z
    .array(
      z.object({
        label: z.string().trim().min(1, 'Charge description is required').max(150),
        amount: z.number().finite().min(0, 'Charge amount cannot be negative'),
      })
    )
    .max(50)
    .optional()
    .default([]),

  labourFee: z.number().min(0).default(0),
  diagnosticFee: z.number().min(0).default(0),
  conveyanceFee: z.number().min(0).default(0),
  discountAmount: z.number().min(0).default(0),

  isFullCoverage: z.boolean().optional().default(false),
  taxMode: z.enum(['none', 'included', 'excluded']).optional().default('included'),
  gstRate: z.number().min(0).max(100).optional().nullable(),
  coverageWaiverAmount: z.number().min(0).optional().default(0),

  billType: z.enum(['manual', 'system']).default('manual'),
  manualBillNumber: z.string().min(1).optional().nullable(),
  billDate: z
    .string()
    .refine(isValidCalendarDate, 'Bill date must be a valid calendar date in YYYY-MM-DD format')
    .optional()
    .nullable(),
  billScanUrl: z.string().optional().nullable(),

  customerPaidAmount: z.number().min(0).default(0),
  customerPaymentMode: z
    .enum(['Cash', 'Direct Company UPI / QR', 'Card / POS', 'Bank Transfer'])
    .default('Cash'),
  paymentTransactionRef: z.string().optional().nullable(),
  expectedClearanceDate: z
    .string()
    .refine(
      isValidCalendarDate,
      'Expected clearance date must be a valid calendar date in YYYY-MM-DD format'
    )
    .optional()
    .nullable(),
  customerDueNotes: z.string().optional().nullable(),

  cashHandedOver: z.number().min(0).optional().nullable(),
  handoverCashAmount: z.number().min(0).optional().nullable(),
  handoverUpiAmount: z.number().min(0).optional().nullable(),
  officeVerifiedCash: z.number().min(0).optional().nullable(),
  shortfallReason: z.string().optional().nullable(),
  settlementRemarks: z.string().optional().nullable(),

  verifiedBy: z.string().min(1, 'Verified by staff name is required'),
  officeNotes: z.string().optional().nullable(),
});

export interface CompleteAndCloseUsedPartInput {
  sparePartId: string;
  name?: string | null;
  sku?: string | null;
  source: 'trunk' | 'store';
  quantity: number;
  unitPrice: number;
  isCovered?: boolean;
}

export interface AdditionalChargeItemInput {
  label: string;
  amount: number;
}

export interface CompleteAndCloseServiceRequestInput {
  workVerified?: boolean;
  verificationRemarks?: string | null;
  barcodeVerified?: boolean;
  verifiedSerialCode?: string | null;
  customerProductId?: string | null;
  serviceCategory?: string | null;
  additionalCharges?: AdditionalChargeItemInput[];
  guestEquipmentName?: string | null;
  usedParts?: CompleteAndCloseUsedPartInput[];
  labourFee?: number;
  diagnosticFee?: number;
  conveyanceFee?: number;
  discountAmount?: number;
  isFullCoverage?: boolean;
  taxMode?: 'none' | 'included' | 'excluded';
  gstRate?: number | null;
  coverageWaiverAmount?: number;
  billType?: 'manual' | 'system';
  manualBillNumber?: string | null;
  billDate?: string | null;
  billScanUrl?: string | null;
  customerPaidAmount?: number;
  customerPaymentMode?: 'Cash' | 'Direct Company UPI / QR' | 'Card / POS' | 'Bank Transfer';
  paymentTransactionRef?: string | null;
  expectedClearanceDate?: string | null;
  customerDueNotes?: string | null;
  cashHandedOver?: number | null;
  handoverCashAmount?: number | null;
  handoverUpiAmount?: number | null;
  officeVerifiedCash?: number | null;
  shortfallReason?: string | null;
  settlementRemarks?: string | null;
  verifiedBy: string;
  officeNotes?: string | null;
}

export const customerServiceRequestSchemas = {
  create: z
    .object({
      customerId: z.string().uuid().optional().nullable(),
      customerType: z.enum(['Existing', 'Guest']).optional().default('Existing'),
      customerName: z.string().optional().nullable(),
      customerPhone: optionalTenDigitPhoneSchema('Customer phone'),
      customerAddress: z.string().optional().nullable(),
      customerProductId: z.string().uuid().optional().nullable(),
      productCategoryId: z.string().uuid().optional().nullable(),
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
    })
    .refine(
      (data) => {
        if (data.customerType === 'Existing') {
          return Boolean(data.customerId && data.customerId.trim().length > 0);
        }
        return true;
      },
      {
        message: 'customerId is required when customerType is Existing',
        path: ['customerId'],
      }
    ),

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
    technicianId: z.string().uuid('Invalid technician ID format').optional(),
    search: z.string().max(255).optional(),
    tab: z
      .enum(['all', 'unassigned', 'assigned', 'cancelled', 'next_day_cancelled'])
      .optional(),
    schedulePeriod: z
      .enum(['all', 'today', 'tomorrow', 'this_week', 'next_week', 'overdue'])
      .optional(),
    scheduledDate: z
      .string()
      .refine(
        isValidCalendarDate,
        { message: 'Invalid scheduledDate. Expected YYYY-MM-DD representing an actual calendar date' }
      )
      .optional(),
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

  completeAndClose: completeAndCloseServiceRequestSchema,
};

export const ALLOWED_STATUS_TRANSITIONS: Record<ServiceRequestStatus, ServiceRequestStatus[]> = {
  Scheduled: ['Assigned', 'Cancelled'],
  Assigned: ['In Progress', 'Scheduled', 'Cancelled'],
  'In Progress': ['Completed', 'Cancelled'],
  Completed: [],
  Cancelled: [],
};
