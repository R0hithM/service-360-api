import { NextFunction, Request, Response, Router } from 'express';
import { In } from 'typeorm';
import { dbConfig } from '../../config/db';
import { ApiError } from '../../models/api-error';
import { OrganizationUsageLimitsService } from '../superadmin/usage/usage-limits.service';
import { Invoice } from '../../models/entities/invoice';
import { InvoicePayment } from '../../models/entities/invoice-payment';
import { DuePayment } from '../../models/entities/due-payment';
import { Customer } from '../../models/entities/customer';
import { ExchangeTransaction } from '../../models/entities/exchange-transaction';
import { LeadSource } from '../../models/entities/lead-source';
import { Product } from '../../models/entities/product';
import { Referral } from '../../models/entities/referral';
import { ReferralCommission } from '../../models/entities/referral-commission';
import { SalesOrderItem } from '../../models/entities/sales-order-item';
import { CustomerProduct } from '../../models/entities/customer-product';
import { fromPaise, toPaise } from '../../utils/currency';
import { consumeCustomerAdvanceFifo } from '../../utils/advance-balance';
import { assertWithinEditWindow } from '../../utils/edit-window';
import { computeProductCommissionPaise } from '../referrals/referrals.service';
import { requireOrgId, resolveTenantCustomer } from '../../utils/tenant-context';
import { resolveUserPermissions, requirePermission } from '../../middlewares/permission';
import type { JwtPayload } from '../../middlewares/auth';
import { Container } from 'typedi';
import {
  HistoricalInvoiceBulkImportService,
  historicalInvoiceBulkImportBodySchema,
} from './historical-invoice-bulk-import.service';

class InvoiceValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvoiceValidationError';
  }
}

const router = Router();

router.use((_req, res, next) => {
  try {
    requireOrgId(res);
    next();
  } catch (err) {
    next(err);
  }
});

function getOrgId(res: Response, _req?: Request): string {
  return requireOrgId(res);
}

function getUserId(res: Response): string | null {
  return res.locals.user?.userId || null;
}

const isUuid = (val?: string | null): boolean =>
  Boolean(val && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(val).trim()));

/**
 * GET /api/invoices
 * List invoices with optional category, status, search, and server-side pagination.
 * Historical Invoice queries are always paginated (default limit 20, max 200) to avoid
 * returning thousands of archived rows at once.
 */
router.get('/', async (req: Request, res: Response) => {
  try {
    const orgId = getOrgId(res, req);
    const category = req.query.category as string | undefined;
    const status = req.query.status as string | undefined;
    const search = req.query.search as string | undefined;
    const hasExplicitPagination = req.query.page !== undefined || req.query.limit !== undefined;
    const shouldPaginate = hasExplicitPagination || category === 'Historical Invoice';

    const rawPage = Number(req.query.page);
    const rawLimit = Number(req.query.limit);
    const page = Number.isFinite(rawPage) && rawPage >= 1 ? Math.floor(rawPage) : 1;
    const defaultLimit = category === 'Historical Invoice' ? 20 : 50;
    const limit =
      Number.isFinite(rawLimit) && rawLimit >= 1
        ? Math.min(Math.floor(rawLimit), 200)
        : defaultLimit;

    const repo = dbConfig.getRepository(Invoice);
    const qb = repo.createQueryBuilder('inv')
      .where('inv.organizationId = :orgId AND inv.isDeleted = false', { orgId });

    if (category && category !== 'All') {
      qb.andWhere('inv.invoiceCategory = :category', { category });
    }
    if (status && status !== 'All') {
      qb.andWhere('inv.status = :status', { status });
    }
    if (search && search.trim()) {
      qb.andWhere(
        `(LOWER(inv.invoiceNumber) LIKE :q OR LOWER(inv.customerName) LIKE :q OR LOWER(COALESCE(inv.customerPhone, '')) LIKE :q)`,
        { q: `%${search.toLowerCase().trim()}%` },
      );
    }

    if (category === 'Historical Invoice') {
      qb.orderBy('inv.invoiceDate', 'DESC')
        .addOrderBy('inv.createdDate', 'DESC')
        .addOrderBy('inv.invoiceId', 'DESC');
    } else {
      qb.orderBy('inv.createdDate', 'DESC')
        .addOrderBy('inv.invoiceId', 'DESC');
    }

    if (shouldPaginate) {
      qb.skip((page - 1) * limit).take(limit);
    }

    const [invoices, total] = await qb.getManyAndCount();
    const totalPages = shouldPaginate ? Math.max(1, Math.ceil(total / limit)) : 1;

    const customerIds = [...new Set(invoices.map((i) => i.customerId).filter((id): id is string => Boolean(id)))];
    const custMeta = new Map<string, { gstin: string | null; address: string | null; phone: string | null; email: string | null }>();
    if (customerIds.length > 0 && category === 'Historical Invoice') {
      const rows = (await dbConfig.query(
        `SELECT customer_id AS "customerId", gstin, address, phone, email
         FROM customers
         WHERE organization_id = $1 AND customer_id = ANY($2::uuid[])`,
        [orgId, customerIds],
      )) as Array<{ customerId: string; gstin: string | null; address: string | null; phone: string | null; email: string | null }>;
      for (const r of rows) {
        custMeta.set(r.customerId, {
          gstin: r.gstin,
          address: r.address,
          phone: r.phone,
          email: r.email,
        });
      }
    }

    res.json({
      success: true,
      data: invoices.map((i) => {
        const cm = i.customerId ? custMeta.get(i.customerId) : undefined;
        return {
          ...i,
          id: i.invoiceId,
          customerGstin: cm?.gstin ?? null,
          customerAddress: i.customerAddress || cm?.address || null,
          customerPhone: i.customerPhone || cm?.phone || null,
          customerEmail: i.customerEmail || cm?.email || null,
        };
      }),
      total,
      totalElements: total,
      page: shouldPaginate ? page : 1,
      limit: shouldPaginate ? limit : total,
      totalPages,
    });
  } catch (err: unknown) {
    if (err instanceof ApiError) {
      res.status(err.statusCode || 403).json({ success: false, message: err.message });
      return;
    }
    if (err instanceof InvoiceValidationError) {
      res.status(400).json({ success: false, message: err.message });
      return;
    }
    const msg = err instanceof Error ? err.message : String(err);
    res.status(500).json({ success: false, error: msg });
  }
});

/**
 * POST /api/invoices/bulk-import
 * Dry-run & chunked commit for historical invoices (zero stock deduction, never overwrites due_payments)
 */
router.post(
  '/bulk-import',
  requirePermission('billing:create'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const orgId = getOrgId(res, req);
      const userId = getUserId(res);
      const parsed = historicalInvoiceBulkImportBodySchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          success: false,
          message: parsed.error.issues[0]?.message || 'Invalid bulk import payload',
          errors: parsed.error.issues,
        });
        return;
      }
      const service = Container.get(HistoricalInvoiceBulkImportService);
      const data = await service.run(orgId, userId || '', parsed.data);
      res.status(200).json({ success: true, data });
    } catch (err: unknown) {
      if (err instanceof ApiError) return next(err);
      next(new ApiError('Invoices.bulkImport', err instanceof Error ? err.message : String(err)));
    }
  },
);

/**
 * GET /api/invoices/due-payments/overview
 * Lightweight KPIs for Due Payments overview cards
 */
router.get('/due-payments/overview', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const orgId = getOrgId(res, req);
    const rows = (await dbConfig.query(
      `SELECT
         COUNT(DISTINCT COALESCE(customer_id::text, LOWER(TRIM(customer_name))))::int AS "totalDueCustomersCount",
         COALESCE(SUM(balance_due), 0)::numeric AS "totalDueValue",
         COALESCE(SUM(CASE WHEN due_date IS NOT NULL AND due_date < EXTRACT(EPOCH FROM NOW())::BIGINT THEN balance_due ELSE 0 END), 0)::numeric AS "totalOverdueValue"
       FROM invoices
       WHERE organization_id = $1
         AND is_deleted = FALSE
         AND balance_due > 0
         AND COALESCE(status, '') NOT IN ('Cancelled', 'Void')
         AND NOT EXISTS (
           SELECT 1 FROM customer_service_requests csr
           WHERE csr.organization_id = invoices.organization_id
             AND csr.invoice_id = invoices.invoice_id
             AND csr.is_deleted = FALSE
             AND csr.approval_status = 'pending'
         )`,
      [orgId],
    )) as Array<{
      totalDueCustomersCount: number;
      totalDueValue: string | number;
      totalOverdueValue: string | number;
    }>;
    const row = rows[0] ?? { totalDueCustomersCount: 0, totalDueValue: 0, totalOverdueValue: 0 };
    res.json({
      success: true,
      data: {
        totalDueCustomersCount: Number(row.totalDueCustomersCount || 0),
        totalDueValue: Number(row.totalDueValue || 0),
        totalOverdueValue: Number(row.totalOverdueValue || 0),
      },
    });
  } catch (err: unknown) {
    if (err instanceof ApiError) return next(err);
    next(new ApiError('Invoices.duePaymentsOverview', err instanceof Error ? err.message : String(err)));
  }
});

/**
 * GET /api/invoices/due-payments
 * List all outstanding due invoices across all categories
 */
router.get('/due-payments', async (req: Request, res: Response) => {
  try {
    const orgId = getOrgId(res, req);
    const repo = dbConfig.getRepository(Invoice);
    const dueInvoices = await repo.createQueryBuilder('inv')
      .where('inv.organizationId = :orgId AND inv.isDeleted = false', { orgId })
      .andWhere('inv.balanceDue > 0')
      .andWhere(
        `NOT EXISTS (
          SELECT 1 FROM customer_service_requests csr
          WHERE csr.organization_id = inv.organization_id
            AND csr.invoice_id = inv.invoice_id
            AND csr.is_deleted = FALSE
            AND csr.approval_status = 'pending'
        )`,
      )
      .orderBy('inv.dueDate', 'ASC')
      .getMany();

    res.json({ success: true, data: dueInvoices.map((i) => ({ ...i, id: i.invoiceId })), total: dueInvoices.length });
  } catch (err: unknown) {
    if (err instanceof ApiError) {
      res.status(err.statusCode || 403).json({ success: false, message: err.message });
      return;
    }
    if (err instanceof InvoiceValidationError) {
      res.status(400).json({ success: false, message: err.message });
      return;
    }
    const msg = err instanceof Error ? err.message : String(err);
    res.status(500).json({ success: false, error: msg });
  }
});

/**
 * GET /api/invoices/customer/:customerId
 * Get all invoices for a customer across all categories
 */
router.get('/customer/:customerId', async (req: Request, res: Response) => {
  try {
    const orgId = getOrgId(res, req);
    const { customerId: idOrCode } = req.params;
    const targetCustId = await resolveTenantCustomer(idOrCode, orgId, { allowBlank: true });

    if (!targetCustId || !isUuid(targetCustId)) {
      res.json([]);
      return;
    }

    const repo = dbConfig.getRepository(Invoice);
    const invoices = await repo.find({
      where: { organizationId: orgId, customerId: targetCustId, isDeleted: false },
      order: { createdDate: 'DESC' },
    });

    const dueNoteMap = new Map<string, string | null>();
    const prodCatMap = new Map<string, Set<string>>();
    if (invoices.length > 0) {
      const invoiceIds = invoices.map((i) => i.invoiceId);
      const dueRows = await dbConfig.getRepository(DuePayment).find({
        where: { organizationId: orgId, invoiceId: In(invoiceIds), isDeleted: false },
      });
      for (const dp of dueRows) {
        dueNoteMap.set(dp.invoiceId, dp.notes || null);
      }

      const catRows = (await dbConfig
        .query(
          `SELECT inv.invoice_id AS "invoiceId", pc.name AS "categoryName"
           FROM invoices inv
           INNER JOIN product_categories pc ON pc.product_category_id = inv.product_category_id
           WHERE inv.organization_id = $1
             AND inv.invoice_id = ANY($2::uuid[])
             AND inv.product_category_id IS NOT NULL
             AND pc.name IS NOT NULL
           UNION ALL
           SELECT inv.invoice_id AS "invoiceId", pc.name AS "categoryName"
           FROM invoices inv
           INNER JOIN customer_service_requests csr
             ON csr.organization_id = inv.organization_id
            AND (csr.invoice_id = inv.invoice_id OR (inv.source_type = 'service_booking' AND csr.service_request_id::text = inv.source_id))
            AND csr.is_deleted = FALSE
           LEFT JOIN customer_products cp ON cp.customer_product_id = csr.customer_product_id
           LEFT JOIN products p ON p.product_id = cp.product_id
           INNER JOIN product_categories pc ON pc.product_category_id = COALESCE(inv.product_category_id, csr.product_category_id, cp.category_id, p.category_id)
           WHERE inv.organization_id = $1
             AND inv.invoice_id = ANY($2::uuid[])
             AND pc.name IS NOT NULL
           UNION ALL
           SELECT inv.invoice_id AS "invoiceId", pc.name AS "categoryName"
           FROM invoices inv
           INNER JOIN sales_order_items soi
             ON inv.source_type = 'sales_order'
            AND soi.sales_order_id::text = inv.source_id
           LEFT JOIN products p ON p.product_id = soi.product_id
           LEFT JOIN spare_parts sp ON sp.spare_part_id = soi.spare_part_id
           INNER JOIN product_categories pc ON pc.product_category_id = COALESCE(soi.product_category_id, p.category_id, sp.category_id)
           WHERE inv.organization_id = $1
             AND inv.invoice_id = ANY($2::uuid[])
             AND pc.name IS NOT NULL
           UNION ALL
           SELECT inv.invoice_id AS "invoiceId", pc.name AS "categoryName"
           FROM invoices inv
           INNER JOIN customer_amc_contracts cac
             ON cac.organization_id = inv.organization_id
            AND inv.source_type = 'amc_contract'
            AND cac.amc_contract_id::text = inv.source_id
            AND cac.is_deleted = FALSE
           LEFT JOIN customer_products cp ON cp.customer_product_id = cac.customer_product_id
           LEFT JOIN products p ON p.product_id = cp.product_id
           INNER JOIN product_categories pc ON pc.product_category_id = COALESCE(inv.product_category_id, cp.category_id, p.category_id)
           WHERE inv.organization_id = $1
             AND inv.invoice_id = ANY($2::uuid[])
             AND pc.name IS NOT NULL
           UNION ALL
           SELECT inv.invoice_id AS "invoiceId", pc.name AS "categoryName"
           FROM invoices inv
           INNER JOIN customer_warranty_services cws
             ON cws.organization_id = inv.organization_id
            AND inv.source_type = 'warranty_claim'
            AND cws.customer_warranty_service_id::text = inv.source_id
            AND cws.is_deleted = FALSE
           LEFT JOIN customer_products cp ON cp.customer_product_id = cws.customer_product_id
           LEFT JOIN products p ON p.product_id = cp.product_id
           INNER JOIN product_categories pc ON pc.product_category_id = COALESCE(inv.product_category_id, cp.category_id, p.category_id)
           WHERE inv.organization_id = $1
             AND inv.invoice_id = ANY($2::uuid[])
             AND pc.name IS NOT NULL`,
          [orgId, invoiceIds],
        )
        .catch(() => [])) as Array<{ invoiceId: string; categoryName: string }>;

      for (const r of catRows) {
        if (!r.invoiceId || !r.categoryName) continue;
        let set = prodCatMap.get(r.invoiceId);
        if (!set) {
          set = new Set<string>();
          prodCatMap.set(r.invoiceId, set);
        }
        set.add(r.categoryName);
      }
    }

    const existingInvoiceIds = new Set(invoices.map((i) => i.invoiceId));
    const existingServiceSourceIds = new Set(
      invoices
        .filter((i) => i.sourceType === 'service_booking' && i.sourceId)
        .map((i) => String(i.sourceId)),
    );

    const completedSrRows = (await dbConfig
      .query(
        `SELECT
           csr.service_request_id AS "serviceRequestId",
           csr.request_number AS "requestNumber",
           csr.manual_bill_number AS "manualBillNumber",
           csr.invoice_id AS "invoiceId",
           csr.total_charges AS "totalCharges",
           csr.customer_paid_amount AS "customerPaidAmount",
           csr.customer_balance_due AS "customerBalanceDue",
           csr.bill_date AS "billDate",
           csr.completed_date AS "completedDate",
           csr.closure_timestamp AS "closureTimestamp",
           csr.service_category AS "serviceCategory",
           csr.service_type AS "serviceType",
           csr.complaint_remarks AS "complaintRemarks",
           csr.completion_notes AS "completionNotes",
           c.name AS "customerName",
           c.phone AS "customerPhone",
           c.address AS "customerAddress",
           pc.name AS "productCategoryName"
         FROM customer_service_requests csr
         INNER JOIN customers c ON c.customer_id = csr.customer_id
         LEFT JOIN customer_products cp ON cp.customer_product_id = csr.customer_product_id
         LEFT JOIN products p ON p.product_id = cp.product_id
         LEFT JOIN product_categories pc ON pc.product_category_id = COALESCE(csr.product_category_id, cp.category_id, p.category_id)
         WHERE csr.organization_id = $1
           AND csr.customer_id = $2
           AND csr.is_deleted = FALSE
           AND csr.status = 'Completed'
         ORDER BY COALESCE(csr.closure_timestamp, csr.updated_date, csr.created_date) DESC`,
        [orgId, targetCustId],
      )
      .catch(() => [])) as Array<{
      serviceRequestId: string;
      requestNumber: string;
      manualBillNumber: string | null;
      invoiceId: string | null;
      totalCharges: string | number | null;
      customerPaidAmount: string | number | null;
      customerBalanceDue: string | number | null;
      billDate: string | null;
      completedDate: string | null;
      closureTimestamp: string | number | null;
      serviceCategory: string | null;
      serviceType: string | null;
      complaintRemarks: string | null;
      completionNotes: string | null;
      customerName: string | null;
      customerPhone: string | null;
      customerAddress: string | null;
      productCategoryName: string | null;
    }>;

    const syntheticSrInvoices = completedSrRows
      .filter(
        (sr) =>
          !(sr.invoiceId && existingInvoiceIds.has(sr.invoiceId)) &&
          !existingServiceSourceIds.has(sr.serviceRequestId),
      )
      .map((sr) => {
        const grandTotal = Math.max(0, Number(sr.totalCharges || 0));
        const amountPaid = Math.max(0, Number(sr.customerPaidAmount || 0));
        const balanceDue =
          sr.customerBalanceDue !== null && sr.customerBalanceDue !== undefined
            ? Math.max(0, Number(sr.customerBalanceDue))
            : Math.max(0, Math.round((grandTotal - amountPaid) * 100) / 100);
        const status =
          grandTotal === 0 || balanceDue <= 0
            ? 'Paid'
            : amountPaid > 0
              ? 'Partially Paid'
              : 'Pending';
        const dateStr = sr.billDate || sr.completedDate || null;
        const invoiceDateSec =
          sr.closureTimestamp && Number(sr.closureTimestamp) > 0
            ? Number(sr.closureTimestamp)
            : dateStr
              ? Math.floor(new Date(dateStr).getTime() / 1000) || Math.floor(Date.now() / 1000)
              : Math.floor(Date.now() / 1000);
        const remarkCatMatch = !sr.productCategoryName && sr.complaintRemarks
          ? sr.complaintRemarks.match(/Product Category:\s*([^\r\n]+)/i)
          : null;
        const catName =
          sr.productCategoryName || (remarkCatMatch ? remarkCatMatch[1].trim() || null : null);

        return {
          id: sr.invoiceId || sr.serviceRequestId,
          invoiceId: sr.invoiceId || sr.serviceRequestId,
          invoiceNumber: sr.manualBillNumber || sr.requestNumber,
          customerId: targetCustId,
          customerName: sr.customerName || 'Guest Customer',
          customerPhone: sr.customerPhone || null,
          customerAddress: sr.customerAddress || null,
          invoiceCategory: 'Service Booking',
          sourceType: 'service_booking',
          sourceId: sr.serviceRequestId,
          invoiceDate: invoiceDateSec,
          dueDate: null,
          subtotal: grandTotal,
          taxAmount: 0,
          discountAmount: 0,
          grandTotal,
          amountPaid,
          balanceDue,
          status,
          notes: sr.completionNotes || sr.complaintRemarks || `Service Call ${sr.requestNumber}`,
          dueNote: null,
          productCategoryNames: catName ? [catName] : [],
        };
      });

    res.json([
      ...invoices.map((i) => ({
        ...i,
        id: i.invoiceId,
        dueNote: dueNoteMap.get(i.invoiceId) ?? null,
        productCategoryNames: Array.from(prodCatMap.get(i.invoiceId) ?? []),
      })),
      ...syntheticSrInvoices,
    ]);
  } catch (err: unknown) {
    if (err instanceof ApiError) {
      res.status(err.statusCode || 403).json({ success: false, message: err.message });
      return;
    }
    if (err instanceof InvoiceValidationError) {
      res.status(400).json({ success: false, message: err.message });
      return;
    }
    const msg = err instanceof Error ? err.message : String(err);
    res.status(500).json({ success: false, error: msg });
  }
});

/**
 * GET /api/invoices/:id
 * Retrieve single invoice with payment audit history
 */
router.get('/:id', async (req: Request, res: Response) => {
  try {
    const orgId = getOrgId(res, req);
    const { id } = req.params;
    if (!isUuid(id)) {
      res.status(400).json({ success: false, message: 'Invalid invoice ID' });
      return;
    }
    const invoiceRepo = dbConfig.getRepository(Invoice);
    const paymentRepo = dbConfig.getRepository(InvoicePayment);

    const invoice = await invoiceRepo.findOne({
      where: { invoiceId: id, organizationId: orgId, isDeleted: false },
    });

    if (!invoice) {
      res.status(404).json({ success: false, message: 'Invoice not found' });
      return;
    }

    const payments = await paymentRepo.find({
      where: { invoiceId: id, organizationId: orgId },
      order: { paymentDate: 'ASC' },
    });

    const exRepo = dbConfig.getRepository(ExchangeTransaction);
    const exchangeRecord = await exRepo.findOne({
      where: { invoiceId: id, organizationId: orgId, isDeleted: false },
    });

    res.json({
      success: true,
      data: {
        ...invoice,
        payments,
        id: invoice.invoiceId,
        exchangeDetails: exchangeRecord
          ? {
              id: exchangeRecord.exchangeTransactionId,
              exchangeProductName: exchangeRecord.exchangeProductName,
              offerPrice: Number(exchangeRecord.offerPrice || 0),
              exchangeImageUrl: exchangeRecord.exchangeImageUrl,
              status: exchangeRecord.status,
            }
          : null,
      },
    });
  } catch (err: unknown) {
    if (err instanceof ApiError) {
      res.status(err.statusCode || 403).json({ success: false, message: err.message });
      return;
    }
    if (err instanceof InvoiceValidationError) {
      res.status(400).json({ success: false, message: err.message });
      return;
    }
    const msg = err instanceof Error ? err.message : String(err);
    res.status(500).json({ success: false, error: msg });
  }
});

/**
 * POST /api/invoices
 * Create centralized invoice (from Sales, AMC, Warranty, or Service Booking)
 */
router.post('/', async (req: Request, res: Response) => {
  try {
    const tokenOrg = getOrgId(res, req);
    const userId = getUserId(res);
    await OrganizationUsageLimitsService.assertWithinLimit(tokenOrg, 'invoices');
    const invoiceRepo = dbConfig.getRepository(Invoice);
    const paymentRepo = dbConfig.getRepository(InvoicePayment);

    const {
      invoiceNumber,
      customerId: rawCustId,
      customerName,
      customerPhone,
      customerEmail,
      customerAddress,
      invoiceCategory,
      sourceType,
      sourceId,
      subtotal = 0,
      taxAmount = 0,
      discountAmount = 0,
      exchangeAmount = 0,
      exchangeDetails,
      grandTotal,
      totalAmount,
      amountPaid,
      paidAmount,
      advanceAppliedAmount,
      dueDate,
      dueNote,
      notes,
      paymentMode = 'Cash',
      initialPayment,
      salesSourceType,
      salesLeadSourceId,
      salesReferralId,
      salesSourceName,
      commissionItems,
    } = req.body;

    const effOrgId = tokenOrg;
    const effCustId = await resolveTenantCustomer(rawCustId, tokenOrg, { allowBlank: true });
    const effectiveCustomerName = (customerName && String(customerName).trim()) || 'Walk-in Customer';

    const effectiveExchangeAmount =
      Number(exchangeAmount) || (exchangeDetails?.offerPrice ? Number(exchangeDetails.offerPrice) : 0);

    const effectivePaid = Number(amountPaid ?? paidAmount) || (initialPayment ? Number(initialPayment) : 0);
    const effectiveAdvanceApplied = Math.max(0, Number(advanceAppliedAmount) || 0);
    const effectiveTotal = Number(grandTotal ?? totalAmount) || 0;
    if (effectiveAdvanceApplied > 0 && !effCustId) {
      res.status(400).json({
        success: false,
        message: 'Customer account is required to apply advance payment balance',
      });
      return;
    }
    if (toPaise(effectivePaid + effectiveAdvanceApplied) > toPaise(effectiveTotal)) {
      res.status(400).json({
        success: false,
        message: 'Paid amount plus advance applied cannot exceed the invoice grand total',
      });
      return;
    }
    const balanceDue = Math.max(0, fromPaise(toPaise(effectiveTotal) - toPaise(effectivePaid) - toPaise(effectiveAdvanceApplied)));

    let status = 'Pending';
    if (balanceDue === 0 && effectiveTotal > 0) {
      status = 'Paid';
    } else if (effectivePaid + effectiveAdvanceApplied > 0 && balanceDue > 0) {
      status = 'Partially Paid';
    }

    const nowEpoch = Math.floor(Date.now() / 1000);

    const effSalesSourceType: 'lead_source' | 'referral' =
      salesSourceType === 'referral' || (isUuid(salesReferralId) && salesSourceType !== 'lead_source')
        ? 'referral'
        : 'lead_source';
    const effSalesLeadSourceId: string | null =
      effSalesSourceType === 'lead_source' && isUuid(salesLeadSourceId) ? salesLeadSourceId : null;
    const effSalesReferralId: string | null =
      effSalesSourceType === 'referral' && isUuid(salesReferralId) ? salesReferralId : null;

    let resolvedSalesSourceName: string | null =
      salesSourceName && String(salesSourceName).trim() ? String(salesSourceName).trim() : null;

    const buildDuplicateResponse = async (existingInv: Invoice) => {
      let existingEx = null;
      try {
        const exRepo = dbConfig.getRepository(ExchangeTransaction);
        const foundEx = await exRepo.findOne({
          where: { invoiceId: existingInv.invoiceId, isDeleted: false },
        });
        if (foundEx) {
          existingEx = {
            id: foundEx.exchangeTransactionId,
            exchangeProductName: foundEx.exchangeProductName,
            offerPrice: Number(foundEx.offerPrice || 0),
            exchangeImageUrl: foundEx.exchangeImageUrl,
            status: foundEx.status,
          };
        }
      } catch {}

      res.json({
        success: true,
        data: {
          ...existingInv,
          id: existingInv.invoiceId,
          exchangeAmount: Number(existingInv.exchangeAmount || 0),
          exchangeDetails: existingEx,
        },
        isDuplicate: true,
      });
    };

    let consumedAdvanceNote: string | null = null;
    let txResult: { invoice: Invoice; isDuplicate: boolean; isSyncedEdit?: boolean };
    try {
      txResult = await dbConfig.transaction(async (manager) => {
        const txInvoiceRepo = manager.getRepository(Invoice);

        // Transactional idempotency / sync check: update & return existing invoice if invoiceNumber already exists in org
        if (invoiceNumber) {
          const existingInv = await txInvoiceRepo.findOne({
            where: { organizationId: effOrgId, invoiceNumber, isDeleted: false },
          });
          if (existingInv) {
            if (
              req.body.syncExisting === true ||
              (isUuid(sourceId) && existingInv.sourceId === sourceId)
            ) {
              const userPayload = res.locals.user as JwtPayload | undefined;
              const resolved = userPayload ? await resolveUserPermissions(res, userPayload) : null;
              const canEditInvoice =
                resolved?.roleCode === 'ADMINISTRATOR' ||
                resolved?.granted.has('billing:edit') === true ||
                resolved?.granted.has('sales:edit') === true;
              if (!canEditInvoice) {
                throw new ApiError('Invoices.upsertForbidden', 'Forbidden: requires permission (billing:edit or sales:edit) to modify an existing invoice', 403);
              }
              const parsedDueDate = dueDate
                ? typeof dueDate === 'number'
                  ? dueDate
                  : Math.floor(new Date(dueDate).getTime() / 1000)
                : null;
              existingInv.customerId = effCustId;
              existingInv.customerName = effectiveCustomerName;
              existingInv.customerPhone = customerPhone || null;
              existingInv.customerEmail = customerEmail || null;
              existingInv.customerAddress = customerAddress || null;
              existingInv.dueDate = parsedDueDate;
              existingInv.subtotal = Number(subtotal) || effectiveTotal;
              existingInv.taxAmount = Number(taxAmount) || 0;
              existingInv.discountAmount = Number(discountAmount) || 0;
              existingInv.exchangeAmount = effectiveExchangeAmount;
              existingInv.grandTotal = effectiveTotal;
              existingInv.amountPaid = effectivePaid;
              existingInv.balanceDue = balanceDue;
              existingInv.status = status;
              existingInv.notes = notes || null;
              existingInv.updatedDate = nowEpoch;
              existingInv.updatedBy = isUuid(userId) ? userId : null;
              const savedInv = await txInvoiceRepo.save(existingInv);
              return { invoice: savedInv, isDuplicate: true, isSyncedEdit: true };
            }
            return { invoice: existingInv, isDuplicate: true };
          }
        }

        if (effSalesSourceType === 'referral' && effSalesReferralId) {
          const refRow = await manager.getRepository(Referral).findOne({
            where: { organizationId: effOrgId, referralId: effSalesReferralId, isDeleted: false },
          });
          if (!refRow || refRow.status !== 'Active') {
            throw new InvoiceValidationError('Active referral not found for this organization');
          }
          if (!resolvedSalesSourceName) {
            resolvedSalesSourceName = refRow.name;
          }
        } else if (effSalesLeadSourceId && !resolvedSalesSourceName) {
          const lsRow = await manager.getRepository(LeadSource).findOne({
            where: { organizationId: effOrgId, leadSourceId: effSalesLeadSourceId },
          });
          if (lsRow) {
            resolvedSalesSourceName = lsRow.name;
          }
        }

        // Deduct customer advance balance FIFO unless a parent sales_order already consumed it
        if (effectiveAdvanceApplied > 0 && effCustId) {
          let alreadyConsumedBySalesOrder = false;
          if ((sourceType || 'sales_order') === 'sales_order' && isUuid(sourceId)) {
            const soRows = (await manager.query(
              `SELECT advance_applied_amount AS "advanceAppliedAmount"
               FROM sales_orders
               WHERE organization_id = $1 AND sales_order_id = $2
               LIMIT 1`,
              [effOrgId, sourceId],
            )) as Array<{ advanceAppliedAmount?: string | number | null }>;
            if (soRows[0] && Number(soRows[0].advanceAppliedAmount || 0) > 0) {
              alreadyConsumedBySalesOrder = true;
            }
          }
          if (!alreadyConsumedBySalesOrder) {
            const consumed = await consumeCustomerAdvanceFifo(
              manager,
              effOrgId,
              effCustId,
              effectiveAdvanceApplied,
              nowEpoch,
            );
            const codeSuffix = consumed.creditNoteCodes.length > 0 ? ` (${consumed.creditNoteCodes.join(', ')})` : '';
            consumedAdvanceNote =
              effectivePaid > 0
                ? `₹${effectiveAdvanceApplied} used from credit note${codeSuffix}, ₹${effectivePaid} paid`
                : `₹${effectiveAdvanceApplied} used from credit note${codeSuffix}`;
          } else {
            consumedAdvanceNote =
              effectivePaid > 0
                ? `₹${effectiveAdvanceApplied} used from credit note, ₹${effectivePaid} paid`
                : `₹${effectiveAdvanceApplied} used from credit note`;
          }
        }

        const newInvoice = txInvoiceRepo.create({
        organizationId: effOrgId,
        invoiceNumber: invoiceNumber || `INV-${Math.floor(10000 + Math.random() * 90000)}`,
        customerId: effCustId,
        customerName: effectiveCustomerName,
        customerPhone: customerPhone || null,
        customerEmail: customerEmail || null,
        customerAddress: customerAddress || null,
        invoiceCategory: invoiceCategory || 'General',
        sourceType: sourceType || 'sales_order',
        sourceId: isUuid(sourceId) ? sourceId : null,
        salesSourceType: effSalesSourceType,
        salesLeadSourceId: effSalesLeadSourceId,
        salesReferralId: effSalesReferralId,
        salesSourceName: resolvedSalesSourceName,
        invoiceDate: nowEpoch,
        dueDate: dueDate ? (typeof dueDate === 'number' ? dueDate : Math.floor(new Date(dueDate).getTime() / 1000)) : null,
        subtotal: Number(subtotal) || effectiveTotal,
        taxAmount: Number(taxAmount) || 0,
        discountAmount: Number(discountAmount) || 0,
        exchangeAmount: effectiveExchangeAmount,
        grandTotal: effectiveTotal,
        amountPaid: effectivePaid,
        advanceAppliedAmount: effectiveAdvanceApplied,
        balanceDue,
        status,
        notes: notes || null,
        createdDate: nowEpoch,
        updatedDate: nowEpoch,
        createdBy: isUuid(userId) ? userId : null,
        updatedBy: isUuid(userId) ? userId : null,
      });

      const persistedInvoice = await txInvoiceRepo.save(newInvoice);

      if (
        effSalesSourceType === 'referral' &&
        effSalesReferralId &&
        Array.isArray(commissionItems) &&
        commissionItems.length > 0
      ) {
        const productIds = [
          ...new Set(
            commissionItems
              .map((item: { productId?: string | null }) => item?.productId)
              .filter((pid: unknown): pid is string => typeof pid === 'string' && isUuid(pid)),
          ),
        ];

        const products =
          productIds.length > 0
            ? await manager.getRepository(Product).find({
                where: { organizationId: effOrgId, productId: In(productIds) },
              })
            : [];
        const productsById = new Map(products.map((p) => [p.productId, p]));

        // When linked to a sales order, verify commissioned product quantities against actual order lines
        const orderProductQtyMap = new Map<string, number>();
        if ((sourceType || 'sales_order') === 'sales_order' && isUuid(sourceId)) {
          const orderItems = await manager.getRepository(SalesOrderItem).find({
            where: { organizationId: effOrgId, salesOrderId: sourceId },
          });
          for (const oi of orderItems) {
            if (oi.productId) {
              orderProductQtyMap.set(
                oi.productId,
                (orderProductQtyMap.get(oi.productId) ?? 0) + Number(oi.quantity || 0),
              );
            }
          }
        }

        const claimedQtyByProduct = new Map<string, number>();
        let totalCommissionTaxablePaise = 0;
        const maxInvoiceTaxablePaise = toPaise(
          Math.max(Number(subtotal) || 0, effectiveTotal) + effectiveExchangeAmount,
        );
        const commRepo = manager.getRepository(ReferralCommission);
        const saleDateStr = new Date(nowEpoch * 1000).toISOString().slice(0, 10);

        for (let idx = 0; idx < commissionItems.length; idx++) {
          const rawItem = commissionItems[idx] as {
            productId?: string | null;
            productName?: string | null;
            sku?: string | null;
            quantity?: number;
            unitPrice?: number;
            taxableAmount?: number;
            gstAmount?: number;
            totalAmount?: number;
            customerProductId?: string | null;
          };
          if (!rawItem?.productId || !isUuid(rawItem.productId)) continue;

          if (rawItem.quantity !== undefined && rawItem.quantity !== null) {
            const parsedQty = Number(rawItem.quantity);
            if (!Number.isFinite(parsedQty) || parsedQty <= 0) {
              throw new InvoiceValidationError('Commission item quantity must be a positive number');
            }
          }
          if (rawItem.unitPrice !== undefined && rawItem.unitPrice !== null) {
            const parsedUnitPrice = Number(rawItem.unitPrice);
            if (!Number.isFinite(parsedUnitPrice) || parsedUnitPrice < 0) {
              throw new InvoiceValidationError('Commission item unitPrice cannot be negative');
            }
          }
          if (rawItem.taxableAmount !== undefined && rawItem.taxableAmount !== null) {
            const parsedTaxable = Number(rawItem.taxableAmount);
            if (!Number.isFinite(parsedTaxable) || parsedTaxable < 0) {
              throw new InvoiceValidationError('Commission item taxableAmount cannot be negative');
            }
          }

          const product = productsById.get(rawItem.productId);
          if (!product) {
            continue;
          }

          const hasAutoRule = Boolean(
            product.referralCommissionEnabled &&
              product.referralRewardType &&
              product.referralRewardValue !== null &&
              Number(product.referralRewardValue) > 0,
          );
          const commissionType: 'Fixed Amount' | 'Percentage' = hasAutoRule
            ? product.referralRewardType!
            : 'Fixed Amount';
          const commissionRateOrAmount = hasAutoRule
            ? Number(product.referralRewardValue)
            : 0;

          const qty = Math.max(1, Math.floor(Number(rawItem.quantity) || 1));
          if (orderProductQtyMap.size > 0) {
            const allowedQty = orderProductQtyMap.get(product.productId) ?? 0;
            const nextClaimed = (claimedQtyByProduct.get(product.productId) ?? 0) + qty;
            if (nextClaimed > allowedQty) {
              throw new InvoiceValidationError(
                `Commission quantity (${nextClaimed}) for ${product.name} exceeds sales order quantity (${allowedQty})`,
              );
            }
            claimedQtyByProduct.set(product.productId, nextClaimed);
          }

          const unitSellingPrice = Math.max(0, Number(rawItem.unitPrice) || 0);
          const taxableValue =
            rawItem.taxableAmount !== undefined && rawItem.taxableAmount !== null
              ? Math.max(0, Number(rawItem.taxableAmount) || 0)
              : unitSellingPrice * qty;

          totalCommissionTaxablePaise += toPaise(taxableValue);
          if (maxInvoiceTaxablePaise > 0 && totalCommissionTaxablePaise > maxInvoiceTaxablePaise + 1) {
            throw new InvoiceValidationError(
              'Commission items taxable value exceeds the invoice total',
            );
          }

          const commissionPaise = hasAutoRule
            ? computeProductCommissionPaise(
                taxableValue,
                qty,
                commissionType,
                commissionRateOrAmount,
              )
            : 0;

          await commRepo.save(
            commRepo.create({
              organizationId: effOrgId,
              referralId: effSalesReferralId,
              customerId: effCustId,
              invoiceId: persistedInvoice.invoiceId,
              invoiceNumber: persistedInvoice.invoiceNumber,
              customerProductId:
                rawItem.customerProductId && isUuid(rawItem.customerProductId)
                  ? rawItem.customerProductId
                  : null,
              productId: product.productId,
              productName: rawItem.productName?.trim() || product.name,
              sku: rawItem.sku?.trim() || product.sku || null,
              invoiceLineKey: `${product.productId}:${idx}`,
              quantity: qty,
              unitSellingPrice,
              taxableValue,
              commissionType,
              commissionRateOrAmount,
              commissionAmount: fromPaise(commissionPaise),
              status: 'Pending',
              saleDate: saleDateStr,
              createdDate: nowEpoch,
              updatedDate: nowEpoch,
              createdBy: isUuid(userId) ? userId : null,
              updatedBy: isUuid(userId) ? userId : null,
            }),
          );
        }
      }

        return { invoice: persistedInvoice, isDuplicate: false };
      });
    } catch (txErr: unknown) {
      const pgErr = txErr as { code?: string; driverError?: { code?: string } };
      const errCode = pgErr?.code || pgErr?.driverError?.code;
      if (errCode === '23505' && invoiceNumber) {
        const existingInv = await invoiceRepo.findOne({
          where: { organizationId: effOrgId, invoiceNumber, isDeleted: false },
        });
        if (existingInv) {
          await buildDuplicateResponse(existingInv);
          return;
        }
      }
      throw txErr;
    }

    if (txResult.isDuplicate) {
      if (txResult.isSyncedEdit) {
        const syncedInv = txResult.invoice;
        try {
          const dueRepo = dbConfig.getRepository(DuePayment);
          const existingDue = await dueRepo.findOne({
            where: { organizationId: effOrgId, invoiceId: syncedInv.invoiceId, isDeleted: false },
          });
          if (balanceDue > 0) {
            if (existingDue) {
              existingDue.customerId = effCustId;
              existingDue.customerName = syncedInv.customerName;
              existingDue.customerPhone = syncedInv.customerPhone || null;
              existingDue.originalAmount = effectiveTotal;
              existingDue.paidAmount = effectivePaid;
              existingDue.outstandingAmount = balanceDue;
              existingDue.dueDate = syncedInv.dueDate;
              existingDue.status = status === 'Partially Paid' ? 'Partially Paid' : 'Pending';
              if (dueNote && String(dueNote).trim()) {
                existingDue.notes = String(dueNote).trim();
              }
              existingDue.updatedDate = nowEpoch;
              existingDue.updatedBy = isUuid(userId) ? userId : null;
              await dueRepo.save(existingDue);
            } else {
              await dueRepo.save(
                dueRepo.create({
                  organizationId: effOrgId,
                  invoiceId: syncedInv.invoiceId,
                  customerId: effCustId,
                  customerName: syncedInv.customerName,
                  customerPhone: syncedInv.customerPhone || null,
                  invoiceCategory: syncedInv.invoiceCategory,
                  originalAmount: effectiveTotal,
                  paidAmount: effectivePaid,
                  outstandingAmount: balanceDue,
                  dueDate: syncedInv.dueDate,
                  status: status === 'Partially Paid' ? 'Partially Paid' : 'Pending',
                  notes: dueNote && String(dueNote).trim() ? String(dueNote).trim() : null,
                  createdDate: nowEpoch,
                  updatedDate: nowEpoch,
                  createdBy: isUuid(userId) ? userId : null,
                  updatedBy: isUuid(userId) ? userId : null,
                }),
              );
            }
          } else if (existingDue) {
            existingDue.paidAmount = effectivePaid;
            existingDue.outstandingAmount = 0;
            existingDue.status = 'Paid';
            existingDue.updatedDate = nowEpoch;
            existingDue.updatedBy = isUuid(userId) ? userId : null;
            await dueRepo.save(existingDue);
          }
        } catch (dueErr) {
          console.warn('[Invoices] Failed to sync due_payment on edit:', dueErr);
        }

        try {
          await paymentRepo.delete({
            organizationId: effOrgId,
            invoiceId: syncedInv.invoiceId,
            paymentSource: 'initial_invoice',
          });
          if (effectivePaid > 0) {
            await paymentRepo.save(
              paymentRepo.create({
                organizationId: effOrgId,
                invoiceId: syncedInv.invoiceId,
                customerId: syncedInv.customerId,
                amount: effectivePaid,
                paymentDate: nowEpoch,
                paymentMode: paymentMode || 'Cash',
                paymentSource: 'initial_invoice',
                notes: 'Initial invoice settlement',
                createdDate: nowEpoch,
                updatedDate: nowEpoch,
                createdBy: isUuid(userId) ? userId : null,
                updatedBy: isUuid(userId) ? userId : null,
              }),
            );
          }
        } catch (paySyncErr) {
          console.warn('[Invoices] Failed to sync initial payment on edit:', paySyncErr);
        }
      }
      await buildDuplicateResponse(txResult.invoice);
      return;
    }
    const savedInvoice = txResult.invoice;

    // Save linked exchange transaction record if exchange details provided
    let savedExchangeRecord: ExchangeTransaction | null = null;
    if (effCustId && exchangeDetails && exchangeDetails.exchangeProductName && exchangeDetails.exchangeProductName.trim()) {
      try {
        const exRepo = dbConfig.getRepository(ExchangeTransaction);
        const newEx = exRepo.create({
          organizationId: effOrgId,
          customerId: effCustId,
          invoiceId: savedInvoice.invoiceId,
          invoiceNumber: savedInvoice.invoiceNumber,
          newProductId: isUuid(exchangeDetails.newProductId) ? exchangeDetails.newProductId : null,
          exchangeProductName: exchangeDetails.exchangeProductName.trim(),
          offerPrice: effectiveExchangeAmount,
          exchangeImageUrl: exchangeDetails.exchangeImageUrl || null,
          status: exchangeDetails.status || 'Received',
          brand: exchangeDetails.brand?.trim() || null,
          modelNumber: exchangeDetails.modelNumber?.trim() || null,
          serialNumber: exchangeDetails.serialNumber?.trim() || null,
          productCondition: exchangeDetails.productCondition?.trim() || null,
          notes: exchangeDetails.notes?.trim() || null,
          isDeleted: false,
          createdBy: isUuid(userId) ? userId : null,
          updatedBy: isUuid(userId) ? userId : null,
          createdDate: nowEpoch,
          updatedDate: nowEpoch,
        });
        savedExchangeRecord = await exRepo.save(newEx);
      } catch (exErr) {
        console.warn('[Invoices] Could not persist linked exchange transaction:', exErr);
      }
    }

    // Automatically record outstanding balance in due_payments table
    if (balanceDue > 0) {
      try {
        const dueRepo = dbConfig.getRepository(DuePayment);
        const duePayment = dueRepo.create({
          organizationId: effOrgId,
          invoiceId: savedInvoice.invoiceId,
          customerId: effCustId,
          customerName: savedInvoice.customerName,
          customerPhone: savedInvoice.customerPhone || null,
          invoiceCategory: savedInvoice.invoiceCategory,
          originalAmount: effectiveTotal,
          paidAmount: effectivePaid,
          outstandingAmount: balanceDue,
          dueDate: savedInvoice.dueDate,
          status: status === 'Partially Paid' ? 'Partially Paid' : 'Pending',
          notes: dueNote && String(dueNote).trim() ? String(dueNote).trim() : null,
          createdDate: nowEpoch,
          updatedDate: nowEpoch,
          createdBy: isUuid(userId) ? userId : null,
          updatedBy: isUuid(userId) ? userId : null,
        });
        await dueRepo.save(duePayment);
      } catch (dueErr) {
        console.warn('[Invoices] Failed to sync due_payment:', dueErr);
      }
    }

    // If an initial payment was received, record an immutable payment entry
    if (effectivePaid > 0) {
      const payment = paymentRepo.create({
        organizationId: effOrgId,
        invoiceId: savedInvoice.invoiceId,
        customerId: savedInvoice.customerId,
        amount: effectivePaid,
        paymentDate: nowEpoch,
        paymentMode: paymentMode || 'Cash',
        paymentSource: 'initial_invoice',
        notes: consumedAdvanceNote || 'Initial invoice settlement',
        createdDate: nowEpoch,
        updatedDate: nowEpoch,
        createdBy: isUuid(userId) ? userId : null,
        updatedBy: isUuid(userId) ? userId : null,
      });
      await paymentRepo.save(payment);
    }

    res.status(201).json({
      success: true,
      data: {
        ...savedInvoice,
        id: savedInvoice.invoiceId,
        exchangeAmount: effectiveExchangeAmount,
        exchangeDetails: savedExchangeRecord
          ? {
              id: savedExchangeRecord.exchangeTransactionId,
              exchangeProductName: savedExchangeRecord.exchangeProductName,
              offerPrice: Number(savedExchangeRecord.offerPrice || 0),
              exchangeImageUrl: savedExchangeRecord.exchangeImageUrl,
              status: savedExchangeRecord.status,
            }
          : null,
      },
    });
  } catch (err: unknown) {
    if (err instanceof ApiError) {
      res.status(err.statusCode || 403).json({ success: false, message: err.message });
      return;
    }
    if (err instanceof InvoiceValidationError) {
      res.status(400).json({ success: false, message: err.message });
      return;
    }
    const msg = err instanceof Error ? err.message : String(err);
    res.status(500).json({ success: false, error: msg });
  }
});

/**
 * POST /api/invoices/:id/payments
 * Record a payment / partial payment against an invoice (settling Due Payments)
 */
router.post('/:id/payments', async (req: Request, res: Response) => {
  try {
    const orgId = getOrgId(res, req);
    const userId = getUserId(res);
    const { id } = req.params;
    if (!isUuid(id)) {
      res.status(400).json({ success: false, message: 'Invalid invoice ID' });
      return;
    }
    const { amount, paymentMode = 'Cash', transactionReference, notes } = req.body;

    const payAmountRaw = Number(amount);
    if (!Number.isFinite(payAmountRaw) || payAmountRaw <= 0) {
      res.status(400).json({ success: false, message: 'Invalid payment amount' });
      return;
    }

    const payPaise = toPaise(payAmountRaw);
    if (payPaise <= 0) {
      res.status(400).json({ success: false, message: 'Invalid payment amount' });
      return;
    }

    const result = await dbConfig.transaction(async (manager) => {
      const invoiceRepo = manager.getRepository(Invoice);
      const paymentRepo = manager.getRepository(InvoicePayment);
      const dueRepo = manager.getRepository(DuePayment);

      const invoice = await invoiceRepo
        .createQueryBuilder('inv')
        .setLock('pessimistic_write')
        .where('inv.invoiceId = :id AND inv.organizationId = :orgId AND inv.isDeleted = false', {
          id,
          orgId,
        })
        .getOne();

      if (!invoice) {
        return { kind: 'not_found' as const };
      }
      if (invoice.status === 'Cancelled') {
        return { kind: 'cancelled' as const };
      }

      const currentPaidPaise = toPaise(Number(invoice.amountPaid) || 0);
      const totalPaise = toPaise(Number(invoice.grandTotal) || 0);
      const currentBalancePaise = Math.max(0, totalPaise - currentPaidPaise);
      if (totalPaise > 0 && payPaise > currentBalancePaise) {
        return {
          kind: 'overpay' as const,
          maxAllowed: fromPaise(currentBalancePaise),
        };
      }

      const newPaidPaise = currentPaidPaise + payPaise;
      const newBalancePaise = Math.max(0, totalPaise - newPaidPaise);
      const newPaid = fromPaise(newPaidPaise);
      const newBalance = fromPaise(newBalancePaise);

      let newStatus = invoice.status;
      if (newBalancePaise === 0) {
        newStatus = 'Paid';
      } else if (newPaidPaise > 0) {
        newStatus = 'Partially Paid';
      }

      const nowEpoch = Math.floor(Date.now() / 1000);
      const payment = paymentRepo.create({
        organizationId: invoice.organizationId,
        invoiceId: invoice.invoiceId,
        customerId: invoice.customerId,
        amount: fromPaise(payPaise),
        paymentDate: nowEpoch,
        paymentMode,
        referenceNo: transactionReference || null,
        paymentSource: 'due_settlement',
        notes: notes || 'Due Payment settlement',
        createdDate: nowEpoch,
        updatedDate: nowEpoch,
        createdBy: isUuid(userId) ? userId : null,
        updatedBy: isUuid(userId) ? userId : null,
      });

      const savedPayment = await paymentRepo.save(payment);

      invoice.amountPaid = newPaid;
      invoice.balanceDue = newBalance;
      invoice.status = newStatus;
      invoice.updatedDate = nowEpoch;
      invoice.updatedBy = isUuid(userId) ? userId : null;
      await invoiceRepo.save(invoice);

      const dueRecord = await dueRepo.findOne({
        where: { invoiceId: invoice.invoiceId, organizationId: invoice.organizationId, isDeleted: false },
      });
      if (dueRecord) {
        dueRecord.paidAmount = newPaid;
        dueRecord.outstandingAmount = newBalance;
        dueRecord.status = newBalancePaise === 0 ? 'Settled' : 'Partially Paid';
        dueRecord.updatedDate = nowEpoch;
        dueRecord.updatedBy = isUuid(userId) ? userId : null;
        await dueRepo.save(dueRecord);
      }

      return { kind: 'ok' as const, invoice, payment: savedPayment };
    });

    if (result.kind === 'not_found') {
      res.status(404).json({ success: false, message: 'Invoice not found' });
      return;
    }
    if (result.kind === 'cancelled') {
      res.status(400).json({ success: false, message: 'Cannot record payment against a cancelled invoice' });
      return;
    }
    if (result.kind === 'overpay') {
      res.status(400).json({
        success: false,
        message: `Payment amount exceeds outstanding balance (₹${result.maxAllowed.toFixed(2)})`,
      });
      return;
    }

    res.json({
      success: true,
      data: {
        invoice: { ...result.invoice, id: result.invoice.invoiceId },
        payment: result.payment,
      },
    });
  } catch (err: unknown) {
    if (err instanceof ApiError) {
      res.status(err.statusCode || 403).json({ success: false, message: err.message });
      return;
    }
    if (err instanceof InvoiceValidationError) {
      res.status(400).json({ success: false, message: err.message });
      return;
    }
    const msg = err instanceof Error ? err.message : String(err);
    res.status(500).json({ success: false, error: msg });
  }
});

/**
 * PATCH /api/invoices/:id/due-date
 * Update invoice due date and sync due_payments due_date cleanly in PostgreSQL.
 */
router.patch('/:id/due-date', async (req: Request, res: Response) => {
  try {
    const orgId = getOrgId(res, req);
    const userId = getUserId(res);
    const { id } = req.params;
    const { dueDate, dueNote } = req.body as { dueDate?: number | string | null; dueNote?: string | null };

    const invoiceRepo = dbConfig.getRepository(Invoice);
    const dueRepo = dbConfig.getRepository(DuePayment);

    const invoice = await invoiceRepo.findOne({
      where: isUuid(id)
        ? { invoiceId: id, organizationId: orgId, isDeleted: false }
        : { invoiceNumber: id, organizationId: orgId, isDeleted: false },
    });

    if (!invoice) {
      res.status(404).json({ success: false, message: 'Invoice not found' });
      return;
    }

    let parsedDueEpoch: number | null = null;
    if (dueDate !== undefined && dueDate !== null && dueDate !== '') {
      if (typeof dueDate === 'number') {
        parsedDueEpoch = Math.floor(dueDate > 9999999999 ? dueDate / 1000 : dueDate);
      } else {
        const ms = new Date(String(dueDate)).getTime();
        if (!Number.isFinite(ms)) {
          res.status(400).json({ success: false, message: 'Invalid dueDate format' });
          return;
        }
        parsedDueEpoch = Math.floor(ms / 1000);
      }
    }

    const nowEpoch = Math.floor(Date.now() / 1000);
    invoice.dueDate = parsedDueEpoch;
    invoice.updatedDate = nowEpoch;
    invoice.updatedBy = isUuid(userId) ? userId : invoice.updatedBy;
    await invoiceRepo.save(invoice);

    let dueRecord = await dueRepo.findOne({
      where: { invoiceId: invoice.invoiceId, organizationId: orgId, isDeleted: false },
    });
    const cleanDueNote =
      dueNote !== undefined
        ? dueNote && String(dueNote).trim()
          ? String(dueNote).trim()
          : null
        : undefined;

    if (dueRecord) {
      dueRecord.dueDate = parsedDueEpoch;
      if (cleanDueNote !== undefined) {
        dueRecord.notes = cleanDueNote;
      }
      dueRecord.updatedDate = nowEpoch;
      dueRecord.updatedBy = isUuid(userId) ? userId : dueRecord.updatedBy;
      await dueRepo.save(dueRecord);
    } else if (Number(invoice.balanceDue || 0) > 0) {
      dueRecord = dueRepo.create({
        organizationId: orgId,
        invoiceId: invoice.invoiceId,
        customerId: invoice.customerId,
        customerName: invoice.customerName,
        customerPhone: invoice.customerPhone || null,
        invoiceCategory: invoice.invoiceCategory,
        originalAmount: Number(invoice.grandTotal || 0),
        paidAmount: Number(invoice.amountPaid || 0),
        outstandingAmount: Number(invoice.balanceDue || 0),
        dueDate: parsedDueEpoch,
        status: Number(invoice.amountPaid || 0) > 0 ? 'Partially Paid' : 'Pending',
        notes: cleanDueNote ?? null,
        createdDate: nowEpoch,
        updatedDate: nowEpoch,
        createdBy: isUuid(userId) ? userId : null,
        updatedBy: isUuid(userId) ? userId : null,
      });
      await dueRepo.save(dueRecord);
    }

    res.json({
      success: true,
      data: {
        ...invoice,
        id: invoice.invoiceId,
        dueNote: dueRecord?.notes ?? null,
      },
    });
  } catch (err: unknown) {
    if (err instanceof ApiError) {
      res.status(err.statusCode || 403).json({ success: false, message: err.message });
      return;
    }
    if (err instanceof InvoiceValidationError) {
      res.status(400).json({ success: false, message: err.message });
      return;
    }
    const msg = err instanceof Error ? err.message : String(err);
    res.status(500).json({ success: false, error: msg });
  }
});

/**
 * PATCH /api/invoices/:id/cancel
 * Cancel an invoice and automatically reverse any pending/approved/paid referral commissions.
 */
router.patch('/:id/cancel', async (req: Request, res: Response) => {
  try {
    const orgId = getOrgId(res, req);
    const userId = getUserId(res);
    const { id } = req.params;
    const { reason } = (req.body || {}) as { reason?: string | null };

    if (!isUuid(id)) {
      res.status(400).json({ success: false, message: 'Invalid invoice ID' });
      return;
    }

    const result = await dbConfig.transaction(async (manager) => {
      const txInvoiceRepo = manager.getRepository(Invoice);
      const invoice = await txInvoiceRepo.findOne({
        where: { invoiceId: id, organizationId: orgId, isDeleted: false },
      });
      if (!invoice) {
        return null;
      }

      const nowEpoch = Math.floor(Date.now() / 1000);
      invoice.status = 'Cancelled';
      invoice.updatedDate = nowEpoch;
      invoice.updatedBy = isUuid(userId) ? userId : invoice.updatedBy;
      await txInvoiceRepo.save(invoice);

      await manager
        .getRepository(ReferralCommission)
        .createQueryBuilder()
        .update()
        .set({
          status: 'Reversed',
          reversedAt: nowEpoch,
          reversalReason: reason && String(reason).trim() ? String(reason).trim() : 'Invoice cancelled',
          reversedBy: isUuid(userId) ? userId : null,
          updatedDate: nowEpoch,
          updatedBy: isUuid(userId) ? userId : null,
        })
        .where('organization_id = :orgId AND invoice_id = :invoiceId AND status != :reversed', {
          orgId,
          invoiceId: invoice.invoiceId,
          reversed: 'Reversed',
        })
        .execute();

      return invoice;
    });

    if (!result) {
      res.status(404).json({ success: false, message: 'Invoice not found' });
      return;
    }

    res.json({
      success: true,
      data: { ...result, id: result.invoiceId },
    });
  } catch (err: unknown) {
    if (err instanceof ApiError) {
      res.status(err.statusCode || 403).json({ success: false, message: err.message });
      return;
    }
    if (err instanceof InvoiceValidationError) {
      res.status(400).json({ success: false, message: err.message });
      return;
    }
    const msg = err instanceof Error ? err.message : String(err);
    res.status(500).json({ success: false, error: msg });
  }
});

/**
 * PUT /api/invoices/:id
 * Edit a standalone unified invoice (e.g. customer_product, manual, or service)
 * and reconcile due_payments, initial invoice_payments, and linked customer_product price.
 */
router.put('/:id', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const orgId = getOrgId(res, req);
    const userId = getUserId(res);
    const { id } = req.params;
    if (!isUuid(id)) {
      res.status(400).json({ success: false, message: 'Invalid invoice ID' });
      return;
    }

    const {
      customerId: rawCustId,
      customerName,
      customerPhone,
      customerEmail,
      customerAddress,
      dueDate,
      dueNote,
      subtotal,
      taxAmount,
      discountAmount,
      exchangeAmount,
      grandTotal,
      totalAmount,
      amountPaid,
      paidAmount,
      paymentMode = 'Cash',
      notes,
    } = req.body;

    const nowEpoch = Math.floor(Date.now() / 1000);
    const resolvedCustId =
      rawCustId !== undefined && rawCustId !== null && String(rawCustId).trim()
        ? await resolveTenantCustomer(String(rawCustId).trim(), orgId, { allowBlank: true })
        : null;

    const updatedInvoice = await dbConfig.transaction(async (manager) => {
      const txInvoiceRepo = manager.getRepository(Invoice);
      const invoice = await txInvoiceRepo.findOne({
        where: { invoiceId: id, organizationId: orgId, isDeleted: false },
      });
      if (!invoice) {
        return null;
      }

      assertWithinEditWindow('Invoices.update', invoice.createdDate, 'Invoices');

      const effectiveTotal =
        grandTotal !== undefined || totalAmount !== undefined
          ? Math.max(0, Number(grandTotal ?? totalAmount) || 0)
          : Number(invoice.grandTotal || 0);
      const effectivePaid =
        amountPaid !== undefined || paidAmount !== undefined
          ? Math.max(0, Number(amountPaid ?? paidAmount) || 0)
          : Number(invoice.amountPaid || 0);

      if (Math.round(effectivePaid * 100) > Math.round(effectiveTotal * 100)) {
        throw new InvoiceValidationError('Paid amount cannot exceed invoice grand total');
      }

      const balanceDue = Math.max(0, Math.round((effectiveTotal - effectivePaid) * 100) / 100);
      let status = 'Pending';
      if (balanceDue === 0 && effectiveTotal > 0) {
        status = 'Paid';
      } else if (effectivePaid > 0 && balanceDue > 0) {
        status = 'Partially Paid';
      }

      if (rawCustId !== undefined) {
        invoice.customerId = resolvedCustId && isUuid(resolvedCustId) ? resolvedCustId : null;
      }
      if (customerName !== undefined) {
        invoice.customerName = String(customerName).trim() || invoice.customerName;
      }
      if (customerPhone !== undefined) {
        invoice.customerPhone = customerPhone || null;
      }
      if (customerEmail !== undefined) {
        invoice.customerEmail = customerEmail || null;
      }
      if (customerAddress !== undefined) {
        invoice.customerAddress = customerAddress || null;
      }
      if (dueDate !== undefined) {
        invoice.dueDate = dueDate
          ? typeof dueDate === 'number'
            ? dueDate
            : Math.floor(new Date(dueDate).getTime() / 1000)
          : null;
      }
      if (subtotal !== undefined) invoice.subtotal = Number(subtotal) || 0;
      if (taxAmount !== undefined) invoice.taxAmount = Number(taxAmount) || 0;
      if (discountAmount !== undefined) invoice.discountAmount = Number(discountAmount) || 0;
      if (exchangeAmount !== undefined) invoice.exchangeAmount = Number(exchangeAmount) || 0;
      invoice.grandTotal = effectiveTotal;
      invoice.amountPaid = effectivePaid;
      invoice.balanceDue = balanceDue;
      invoice.status = status;
      if (notes !== undefined) invoice.notes = notes || null;
      invoice.updatedDate = nowEpoch;
      invoice.updatedBy = isUuid(userId) ? userId : null;

      const savedInv = await txInvoiceRepo.save(invoice);

      const dueRepo = manager.getRepository(DuePayment);
      const existingDue = await dueRepo.findOne({
        where: { organizationId: orgId, invoiceId: savedInv.invoiceId, isDeleted: false },
      });
      if (balanceDue > 0) {
        if (existingDue) {
          existingDue.customerId = savedInv.customerId;
          existingDue.customerName = savedInv.customerName;
          existingDue.customerPhone = savedInv.customerPhone || null;
          existingDue.originalAmount = effectiveTotal;
          existingDue.paidAmount = effectivePaid;
          existingDue.outstandingAmount = balanceDue;
          existingDue.dueDate = savedInv.dueDate;
          existingDue.status = status === 'Partially Paid' ? 'Partially Paid' : 'Pending';
          if (dueNote !== undefined) {
            existingDue.notes = dueNote && String(dueNote).trim() ? String(dueNote).trim() : null;
          }
          existingDue.updatedDate = nowEpoch;
          existingDue.updatedBy = isUuid(userId) ? userId : null;
          await dueRepo.save(existingDue);
        } else {
          await dueRepo.save(
            dueRepo.create({
              organizationId: orgId,
              invoiceId: savedInv.invoiceId,
              customerId: savedInv.customerId,
              customerName: savedInv.customerName,
              customerPhone: savedInv.customerPhone || null,
              invoiceCategory: savedInv.invoiceCategory,
              originalAmount: effectiveTotal,
              paidAmount: effectivePaid,
              outstandingAmount: balanceDue,
              dueDate: savedInv.dueDate,
              status: status === 'Partially Paid' ? 'Partially Paid' : 'Pending',
              notes: dueNote && String(dueNote).trim() ? String(dueNote).trim() : null,
              createdDate: nowEpoch,
              updatedDate: nowEpoch,
              createdBy: isUuid(userId) ? userId : null,
              updatedBy: isUuid(userId) ? userId : null,
            }),
          );
        }
      } else if (existingDue) {
        existingDue.paidAmount = effectivePaid;
        existingDue.outstandingAmount = 0;
        existingDue.status = 'Paid';
        existingDue.updatedDate = nowEpoch;
        existingDue.updatedBy = isUuid(userId) ? userId : null;
        await dueRepo.save(existingDue);
      }

      const paymentRepo = manager.getRepository(InvoicePayment);
      const allInvPayments = await paymentRepo.find({
        where: { organizationId: orgId, invoiceId: savedInv.invoiceId, isReversed: false },
        order: { createdDate: 'ASC' },
      });
      const dueSettlementPayments = allInvPayments.filter(
        (p) => p.paymentSource === 'due_settlement' || Boolean(p.paymentTransactionId),
      );
      const initialPayments = allInvPayments.filter(
        (p) => p.paymentSource !== 'due_settlement' && !p.paymentTransactionId,
      );
      const dueCollectedTotal = dueSettlementPayments.reduce(
        (sum, p) => sum + Number(p.amount || 0),
        0,
      );
      if (Math.round(effectivePaid * 100) < Math.round(dueCollectedTotal * 100)) {
        throw new InvoiceValidationError(
          `Paid amount (₹${effectivePaid.toFixed(2)}) cannot be less than already collected due settlements (₹${dueCollectedTotal.toFixed(2)})`,
        );
      }

      const initialPaymentAmount = Math.max(
        0,
        Math.round((effectivePaid - dueCollectedTotal) * 100) / 100,
      );
      const primaryInitial = initialPayments[0];
      if (primaryInitial) {
        if (initialPaymentAmount > 0) {
          primaryInitial.amount = initialPaymentAmount;
          if (paymentMode) primaryInitial.paymentMode = paymentMode;
          primaryInitial.paymentSource = 'initial_invoice';
          primaryInitial.updatedDate = nowEpoch;
          primaryInitial.updatedBy = isUuid(userId) ? userId : null;
          await paymentRepo.save(primaryInitial);
        } else {
          primaryInitial.isReversed = true;
          primaryInitial.updatedDate = nowEpoch;
          primaryInitial.updatedBy = isUuid(userId) ? userId : null;
          await paymentRepo.save(primaryInitial);
        }
        for (const extra of initialPayments.slice(1)) {
          extra.isReversed = true;
          extra.updatedDate = nowEpoch;
          extra.updatedBy = isUuid(userId) ? userId : null;
          await paymentRepo.save(extra);
        }
      } else if (initialPaymentAmount > 0) {
        await paymentRepo.save(
          paymentRepo.create({
            organizationId: orgId,
            invoiceId: savedInv.invoiceId,
            customerId: savedInv.customerId,
            amount: initialPaymentAmount,
            paymentDate: nowEpoch,
            paymentMode: paymentMode || 'Cash',
            paymentSource: 'initial_invoice',
            notes: 'Initial invoice settlement',
            createdDate: nowEpoch,
            updatedDate: nowEpoch,
            createdBy: isUuid(userId) ? userId : null,
            updatedBy: isUuid(userId) ? userId : null,
          }),
        );
      }

      if (savedInv.sourceType === 'customer_product' && savedInv.sourceId) {
        await manager.getRepository(CustomerProduct).update(
          { organizationId: orgId, customerProductId: savedInv.sourceId, isDeleted: false },
          { price: effectiveTotal, updatedDate: nowEpoch },
        );
      }

      return savedInv;
    });

    if (!updatedInvoice) {
      res.status(404).json({ success: false, message: 'Invoice not found' });
      return;
    }

    res.json({
      success: true,
      data: { ...updatedInvoice, id: updatedInvoice.invoiceId },
    });
  } catch (err: unknown) {
    if (err instanceof ApiError) return next(err);
    if (err instanceof InvoiceValidationError) {
      res.status(400).json({ success: false, message: err.message });
      return;
    }
    const msg = err instanceof Error ? err.message : String(err);
    res.status(500).json({ success: false, error: msg });
  }
});

export default router;
