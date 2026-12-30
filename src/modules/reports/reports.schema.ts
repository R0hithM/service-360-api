import { z } from 'zod';

export type ReportCategoryKey =
  | 'sales'
  | 'finance'
  | 'customers'
  | 'service'
  | 'inventory'
  | 'staff';

export type ReportGranularity = 'day' | 'month' | 'detail';

export type ReportKey =
  | 'sales-register'
  | 'item-sales'
  | 'product-customer-list'
  | 'monthly-products-sold'
  | 'quotation-pipeline'
  | 'lead-enquiry'
  | 'referral-source-customers'
  | 'gst-filing'
  | 'monthly-profit-loss'
  | 'payments-collection'
  | 'payment-mode-ledger'
  | 'service-billing-coverage'
  | 'sales-segment-category-report'
  | 'credit-note-advance-ledger'
  | 'receivables-aging'
  | 'credit-notes-returns'
  | 'expense-summary'
  | 'customer-master-directory'
  | 'service-calls'
  | 'monthly-services-worth'
  | 'amc-contracts'
  | 'amc-renewal-pipeline'
  | 'warranty-register'
  | 'warranty-conversion'
  | 'stock-valuation'
  | 'stock-damages'
  | 'purchase-register'
  | 'staff-spares-consumption'
  | 'staff-timesheet'
  | 'technician-performance';

export interface ReportColumnDef {
  key: string;
  label: string;
  align?: 'left' | 'right';
  format?: 'text' | 'currency' | 'date' | 'status' | 'number' | 'percent';
}

export interface ReportSummaryCard {
  label: string;
  value: string | number;
  format: 'currency' | 'number' | 'percent' | 'text';
}

export interface ReportCatalogItemDto {
  key: ReportKey;
  category: ReportCategoryKey;
  categoryLabel: string;
  title: string;
  description: string;
  supportsDateRange: boolean;
  supportsStatusFilter: boolean;
  statusOptions: string[];
  supportsGranularity?: boolean;
  granularityOptions?: ReportGranularity[];
  defaultGranularity?: ReportGranularity;
  supportsSegmentFilter?: boolean;
  segmentOptions?: string[];
  supportsItemFilter?: boolean;
  supportsCustomerTypeFilter?: boolean;
  supportsPaidToFilter?: boolean;
  supportsChart?: boolean;
  columns: ReportColumnDef[];
}

export interface ReportQueryParams {
  fromDate?: number;
  toDate?: number;
  search?: string;
  status?: string;
  granularity?: ReportGranularity;
  segment?: string;
  itemName?: string;
  customerType?: string;
  paidTo?: string;
  page: number;
  limit: number;
}

export type ReportCellValue = string | number | boolean | null;

export interface ReportRow extends Record<string, ReportCellValue | ReportRow[] | undefined> {
  children?: Array<Record<string, ReportCellValue>>;
}

export interface ReportResultDto {
  reportKey: ReportKey;
  title: string;
  description: string;
  category: ReportCategoryKey;
  generatedAt: number;
  summary: ReportSummaryCard[];
  columns: ReportColumnDef[];
  childColumns?: ReportColumnDef[];
  filterOptions?: {
    itemNames?: string[];
    paidToOptions?: string[];
  };
  rows: ReportRow[];
  totalElements: number;
  totalPages: number;
  page: number;
  limit: number;
}

export const reportKeySchema = z.enum([
  'sales-register',
  'item-sales',
  'product-customer-list',
  'monthly-products-sold',
  'quotation-pipeline',
  'lead-enquiry',
  'referral-source-customers',
  'gst-filing',
  'monthly-profit-loss',
  'payments-collection',
  'payment-mode-ledger',
  'service-billing-coverage',
  'sales-segment-category-report',
  'credit-note-advance-ledger',
  'receivables-aging',
  'credit-notes-returns',
  'expense-summary',
  'customer-master-directory',
  'service-calls',
  'monthly-services-worth',
  'amc-contracts',
  'amc-renewal-pipeline',
  'warranty-register',
  'warranty-conversion',
  'stock-valuation',
  'stock-damages',
  'purchase-register',
  'staff-spares-consumption',
  'staff-timesheet',
  'technician-performance',
]);

export const reportQuerySchema = z
  .object({
    fromDate: z.coerce.number().int().min(0).optional(),
    toDate: z.coerce.number().int().min(0).optional(),
    search: z.string().trim().max(120).optional(),
    status: z.string().trim().max(60).optional(),
    granularity: z.enum(['day', 'month', 'detail']).optional(),
    segment: z.string().trim().max(60).optional(),
    itemName: z.string().trim().max(160).optional(),
    customerType: z.enum(['B2B', 'B2C']).optional(),
    paidTo: z.string().trim().max(160).optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(200).default(25),
  })
  .strict()
  .refine(
    ({ fromDate, toDate }) =>
      fromDate === undefined || toDate === undefined || fromDate <= toDate,
    { message: 'fromDate must be less than or equal to toDate' },
  );

export const reportKeyParamsSchema = z
  .object({
    reportKey: reportKeySchema,
  })
  .strict();

export const reportsSchemas = {
  params: reportKeyParamsSchema,
  query: reportQuerySchema,
} as const;
