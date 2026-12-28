import { z } from 'zod';

export type PaymentRemittanceDisplayMode = 'both' | 'upi_qr_only' | 'bank_only';
export type UpiQrSourceType = 'auto_generated' | 'custom_upload';
export type SignatureAlignment = 'right' | 'left' | 'dual';

export interface InvoiceBrandingDto {
  organizationId: string;
  selectedTemplateName: string;
  selectedTemplateVersion: string;
  salesTemplateName: string;
  quotationTemplateName: string;
  purchaseTemplateName: string;
  serviceTemplateName: string;
  invoicePrefix: string;
  defaultGstRate: string;
  stateName: string;
  stateCode: string;
  logoUrl?: string;
  showLogoOnInvoice: boolean;
  logoHeight: number;
  companyName: string;
  companyTagline?: string;
  companyEmail: string;
  companyPhone: string;
  addressLine1: string;
  addressLine2: string;
  gstin: string;
  panNumber?: string;
  websiteUrl?: string;
  showBankDetailsOnInvoice: boolean;
  paymentDisplayMode: PaymentRemittanceDisplayMode;
  upiQrSourceType: UpiQrSourceType;
  customUpiQrUrl?: string;
  upiId?: string;
  upiPayeeName?: string;
  bankName?: string;
  accountNumber?: string;
  ifscCode?: string;
  branchName?: string;
  accountType?: 'Current' | 'Savings' | '';
  signatureUrl?: string;
  signatoryName: string;
  signatoryDesignation: string;
  showSignatureOnInvoice: boolean;
  stampUrl?: string;
  showStampOnInvoice: boolean;
  signatureAlignment: SignatureAlignment;
  invoiceNotes?: string;
  termsAndConditions?: string;
  footerText?: string;
  jurisdiction?: string;
  invoiceCopyType?: string;
}

export interface InvoiceBrandingUpdateInput {
  selectedTemplateName?: string;
  selectedTemplateVersion?: string;
  salesTemplateName?: string;
  quotationTemplateName?: string;
  purchaseTemplateName?: string;
  serviceTemplateName?: string;
  invoicePrefix?: string;
  defaultGstRate?: string | null;
  stateName?: string;
  stateCode?: string;
  logoUrl?: string | null;
  showLogoOnInvoice?: boolean;
  logoHeight?: number;
  companyName?: string;
  companyTagline?: string | null;
  companyEmail?: string;
  companyPhone?: string;
  addressLine1?: string;
  addressLine2?: string;
  gstin?: string;
  panNumber?: string | null;
  websiteUrl?: string | null;
  showBankDetailsOnInvoice?: boolean;
  paymentDisplayMode?: PaymentRemittanceDisplayMode;
  upiQrSourceType?: UpiQrSourceType;
  customUpiQrUrl?: string | null;
  upiId?: string | null;
  upiPayeeName?: string | null;
  bankName?: string | null;
  accountNumber?: string | null;
  ifscCode?: string | null;
  branchName?: string | null;
  accountType?: 'Current' | 'Savings' | '';
  signatureUrl?: string | null;
  signatoryName?: string;
  signatoryDesignation?: string;
  showSignatureOnInvoice?: boolean;
  stampUrl?: string | null;
  showStampOnInvoice?: boolean;
  signatureAlignment?: SignatureAlignment;
  invoiceNotes?: string | null;
  termsAndConditions?: string | null;
  footerText?: string | null;
  jurisdiction?: string | null;
  invoiceCopyType?: string | null;
}

export interface InvoiceBrandingResponse {
  success: boolean;
  data: InvoiceBrandingDto;
}

export const invoiceSettingsSchemas = {
  update: z.object({
    selectedTemplateName: z.string().trim().min(1).max(64).optional(),
    selectedTemplateVersion: z.string().trim().min(1).max(32).optional(),
    salesTemplateName: z.string().trim().min(1).max(64).optional(),
    quotationTemplateName: z.string().trim().min(1).max(64).optional(),
    purchaseTemplateName: z.string().trim().min(1).max(64).optional(),
    serviceTemplateName: z.string().trim().min(1).max(64).optional(),
    invoicePrefix: z.string().trim().max(32).optional(),
    defaultGstRate: z.string().trim().max(16).nullable().optional(),
    stateName: z.string().trim().max(100).optional(),
    stateCode: z.string().trim().max(16).optional(),
    logoUrl: z.string().nullable().optional(),
    showLogoOnInvoice: z.boolean().optional(),
    logoHeight: z.coerce.number().int().min(20).max(120).optional(),
    companyName: z.string().trim().min(1).max(255).optional(),
    companyTagline: z.string().trim().max(255).nullable().optional(),
    companyEmail: z
      .string()
      .trim()
      .max(255)
      .refine((v) => v === '' || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), 'Invalid company email address')
      .optional(),
    companyPhone: z.string().trim().max(20, 'Phone number must be 20 characters or fewer').optional(),
    addressLine1: z.string().trim().max(255).optional(),
    addressLine2: z.string().trim().max(255).optional(),
    gstin: z.string().trim().max(20).optional(),
    panNumber: z.string().trim().max(20).nullable().optional(),
    websiteUrl: z.string().trim().max(255).nullable().optional(),
    showBankDetailsOnInvoice: z.boolean().optional(),
    paymentDisplayMode: z.enum(['both', 'upi_qr_only', 'bank_only']).optional(),
    upiQrSourceType: z.enum(['auto_generated', 'custom_upload']).optional(),
    customUpiQrUrl: z.string().nullable().optional(),
    upiId: z.string().trim().max(120).nullable().optional(),
    upiPayeeName: z.string().trim().max(160).nullable().optional(),
    bankName: z.string().trim().max(160).nullable().optional(),
    accountNumber: z.string().trim().max(64).nullable().optional(),
    ifscCode: z.string().trim().max(32).nullable().optional(),
    branchName: z.string().trim().max(160).nullable().optional(),
    accountType: z.string().trim().max(32).nullable().optional(),
    signatureUrl: z.string().nullable().optional(),
    signatoryName: z.string().trim().max(160).optional(),
    signatoryDesignation: z.string().trim().max(160).optional(),
    showSignatureOnInvoice: z.boolean().optional(),
    stampUrl: z.string().nullable().optional(),
    showStampOnInvoice: z.boolean().optional(),
    signatureAlignment: z.enum(['right', 'left', 'dual']).optional(),
    invoiceNotes: z.string().trim().max(4000).nullable().optional(),
    termsAndConditions: z.string().trim().max(4000).nullable().optional(),
    footerText: z.string().trim().max(1000).nullable().optional(),
    jurisdiction: z.string().trim().max(255).nullable().optional(),
    invoiceCopyType: z.string().trim().max(120).nullable().optional(),
  }),
};
