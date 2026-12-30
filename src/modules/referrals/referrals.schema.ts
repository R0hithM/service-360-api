import { z } from 'zod';
import { requiredTenDigitPhoneSchema } from '../../utils/phone.utils';

export const ReferralStatusSchema = z.enum(['Active', 'Inactive']);
export const ReferralCommissionStatusSchema = z.enum([
  'Pending',
  'Approved',
  'Completed',
  'Paid',
  'On Hold',
  'Reversed',
]);

export const ListReferralsQuerySchema = z.object({
  search: z.string().trim().optional(),
  status: z.enum(['all', 'Active', 'Inactive']).optional(),
  category: z.string().trim().optional(),
});

export const CreateReferralSchema = z.object({
  name: z.string().trim().min(1, 'Referral name is required').max(255),
  companyName: z.string().trim().max(255).optional().nullable(),
  referralCategory: z.string().trim().min(1, 'Referral category is required').max(50),
  phone: requiredTenDigitPhoneSchema('Phone'),
  email: z.string().trim().email('Invalid email address').optional().or(z.literal('')).nullable(),
  address: z.string().trim().max(1000).optional().nullable(),
  city: z.string().trim().max(100).optional().nullable(),
  state: z.string().trim().max(100).optional().nullable(),
  status: ReferralStatusSchema.default('Active'),
  remarks: z.string().trim().max(2000).optional().nullable(),
});

export const UpdateReferralSchema = CreateReferralSchema.partial();

export const UpdateReferralStatusSchema = z.object({
  status: ReferralStatusSchema,
});

export const UpdateCommissionStatusSchema = z.object({
  status: z.enum(['Pending', 'Approved', 'Paid', 'On Hold', 'Reversed']),
  paymentMode: z.string().trim().max(50).optional().nullable(),
  paymentReference: z.string().trim().max(150).optional().nullable(),
  paymentNotes: z.string().trim().max(1000).optional().nullable(),
  reversalReason: z.string().trim().max(1000).optional().nullable(),
});

export const RedeemCommissionSchema = z.object({
  amount: z
    .number()
    .finite('Amount must be a valid number')
    .positive('Redeem amount must be greater than 0'),
  paymentMode: z.string().trim().min(1, 'Payment mode is required').max(50).default('Bank Transfer'),
  paymentReference: z.string().trim().max(150).optional().nullable(),
  notes: z.string().trim().max(1000).optional().nullable(),
  allowManualPayout: z.boolean().optional(),
});

export const EditCommissionSchema = z.object({
  status: z.enum(['Pending', 'Approved', 'Completed', 'On Hold']).optional(),
  commissionAmount: z.number().finite().min(0, 'Commission amount cannot be negative').optional(),
  paymentNotes: z.string().trim().max(1000).optional().nullable(),
});

export interface RedeemCommissionInput {
  amount: number;
  paymentMode?: string;
  paymentReference?: string | null;
  notes?: string | null;
  allowManualPayout?: boolean;
}

export interface EditCommissionInput {
  status?: 'Pending' | 'Approved' | 'Completed' | 'On Hold';
  commissionAmount?: number;
  paymentNotes?: string | null;
}

export interface ReferralPayoutDto {
  id: string;
  payoutCode: string;
  referralId: string;
  amount: number;
  paymentMode: string;
  paymentReference: string | null;
  notes: string | null;
  paidAt: number;
  status: 'Completed' | 'Reversed';
}

export interface ListReferralsQuery {
  search?: string;
  status?: 'all' | 'Active' | 'Inactive';
  category?: string;
}

export interface CreateReferralInput {
  name: string;
  companyName?: string | null;
  referralCategory: string;
  phone: string;
  email?: string | null;
  address?: string | null;
  city?: string | null;
  state?: string | null;
  status?: 'Active' | 'Inactive';
  remarks?: string | null;
}

export interface UpdateReferralInput {
  name?: string;
  companyName?: string | null;
  referralCategory?: string;
  phone?: string;
  email?: string | null;
  address?: string | null;
  city?: string | null;
  state?: string | null;
  status?: 'Active' | 'Inactive';
  remarks?: string | null;
}

export interface UpdateReferralStatusInput {
  status: 'Active' | 'Inactive';
}

export interface UpdateCommissionStatusInput {
  status: 'Pending' | 'Approved' | 'Paid' | 'On Hold' | 'Reversed';
  paymentMode?: string | null;
  paymentReference?: string | null;
  paymentNotes?: string | null;
  reversalReason?: string | null;
}

export interface CreateReferralBody {
  name: string;
  companyName?: string | null;
  referralCategory: string;
  phone: string;
  email?: string | null;
  address?: string | null;
  city?: string | null;
  state?: string | null;
  status?: 'Active' | 'Inactive';
  remarks?: string | null;
}

export interface UpdateReferralBody {
  name?: string;
  companyName?: string | null;
  referralCategory?: string;
  phone?: string;
  email?: string | null;
  address?: string | null;
  city?: string | null;
  state?: string | null;
  status?: 'Active' | 'Inactive';
  remarks?: string | null;
}

export interface ReferralDto {
  id: string;
  code: string;
  name: string;
  companyName: string | null;
  referralCategory: string;
  phone: string;
  email: string | null;
  address: string | null;
  city: string | null;
  state: string | null;
  status: 'Active' | 'Inactive';
  remarks: string | null;
  createdDate: number;
  updatedDate: number;
  referredLeadsCount?: number;
  convertedLeadsCount?: number;
  quotationsCount?: number;
  acquiredCustomersCount?: number;
  productSalesCount?: number;
  totalBusinessGenerated?: number;
  totalCommissionEarned?: number;
  pendingCommission?: number;
  approvedCommission?: number;
  paidCommission?: number;
  redeemableCommission?: number;
}

export interface ReferralOptionDto {
  id: string;
  code: string;
  name: string;
  companyName: string | null;
  referralCategory: string;
  phone: string;
}

export interface ReferralPerformanceDto {
  profile: ReferralDto;
  overview: {
    totalLeadsGenerated: number;
    convertedLeads: number;
    pendingLeads: number;
    lostLeads: number;
    totalQuotations: number;
    totalQuotedValue: number;
    directCustomersAcquired: number;
    totalProductSales: number;
    totalBusinessGenerated: number;
    totalPaidAmount: number;
    totalBalanceDue: number;
    totalCommissionEarned: number;
    pendingCommission: number;
    approvedCommission: number;
    paidCommission: number;
    redeemableCommission: number;
  };
  referredLeads: Array<{
    leadId: string;
    code: string;
    customerName: string;
    phone: string;
    createdDate: number;
    assignedEmployee: string | null;
    status: string;
    estimatedDealValue: number;
    conversionDate: number | null;
    convertedCustomerId: string | null;
    convertedCustomerName: string | null;
    actualClosedSalesValue: number;
    paidAmount: number;
    balanceDue: number;
    paymentStatus: 'Cleared' | 'Partial' | 'Due' | 'No Billing';
    invoiceCount: number;
  }>;
  acquiredCustomers: Array<{
    customerId: string;
    code: string;
    name: string;
    phone: string;
    createdDate: number;
    sourceLeadId: string | null;
    sourceLeadCode: string | null;
    totalPurchases: number;
    totalBusinessGenerated: number;
    totalPaidAmount: number;
    totalBalanceDue: number;
    paymentStatus: 'Cleared' | 'Partial' | 'Due' | 'No Billing';
    lastPurchaseDate: number | null;
  }>;
  productSales: Array<{
    referralCommissionId: string;
    saleDate: string;
    invoiceId: string | null;
    invoiceNumber: string | null;
    customerId: string | null;
    customerName: string | null;
    productId: string | null;
    productName: string;
    sku: string | null;
    quantity: number;
    unitSellingPrice: number;
    taxableValue: number;
    commissionType: 'Fixed Amount' | 'Percentage';
    commissionRateOrAmount: number;
    commissionAmount: number;
    status: string;
    invoiceBalanceDue: number;
    invoiceGrandTotal: number;
    invoicePaymentStatus: 'Cleared' | 'Partial' | 'Due' | 'No Billing';
  }>;
  commissionHistory: Array<{
    referralCommissionId: string;
    saleDate: string;
    invoiceId: string | null;
    invoiceNumber: string | null;
    customerId: string | null;
    customerName: string | null;
    productName: string;
    commissionType: 'Fixed Amount' | 'Percentage';
    commissionRateOrAmount: number;
    commissionAmount: number;
    status: string;
    approvedAt: number | null;
    paidAt: number | null;
    paymentMode: string | null;
    paymentReference: string | null;
    paymentNotes: string | null;
    reversedAt: number | null;
    reversalReason: string | null;
  }>;
  payoutHistory: ReferralPayoutDto[];
  quotations: Array<{
    quotationId: string;
    code: string;
    customerName: string;
    customerPhone: string;
    customerId: string | null;
    leadId: string | null;
    leadCode: string | null;
    leadStatus: string | null;
    quoteDate: number;
    validUntil: number;
    grandTotal: number;
    status: string;
  }>;
}
