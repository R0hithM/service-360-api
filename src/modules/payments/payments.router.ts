import { Request, Response, Router } from 'express';
import { Container } from 'typedi';
import { dbConfig } from '../../config/db';
import { requirePermission } from '../../middlewares/permission';
import { Customer } from '../../models/entities/customer';
import {
  OpeningDuesBulkImportService,
  openingDueBulkImportBodySchema,
} from './opening-dues-bulk-import.service';
import {
  PaymentReceiptsBulkImportService,
  paymentReceiptsBulkImportBodySchema,
} from './payment-receipts-bulk-import.service';
import {
  CollectPaymentSchema,
  OrgDuesQuerySchema,
  OrgLedgerQuerySchema,
  OrgTransactionsQuerySchema,
  RefundCustomerAdvanceSchema,
  ReversePaymentSchema,
} from './payments.schema';
import { formatOrgLedgerCsv, PaymentsLedgerService } from './payments-ledger.service';
import { PaymentsService } from './payments.service';
import { ApiError } from '../../models/api-error';
import { requireOrgId, resolveTenantCustomer } from '../../utils/tenant-context';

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

async function resolveCustomerUuid(
  idOrCode: string,
  organizationId: string
): Promise<{ customerId: string; orgId: string }> {
  const customerId = await resolveTenantCustomer(idOrCode, organizationId, { allowWalkin: true });
  return { customerId: customerId!, orgId: organizationId };
}

/**
 * POST /api/payments/dues/bulk-import
 * Dry-run validation preview & idempotent upsert for opening dues / legacy balances.
 */
router.post('/dues/bulk-import', requirePermission('payments:collect'), async (req: Request, res: Response, next) => {
  try {
    const orgId = getOrgId(res, req);
    const userId = getUserId(res);
    const parsed = openingDueBulkImportBodySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        success: false,
        message: 'Validation failed',
        errors: parsed.error.errors,
      });
      return;
    }
    const data = await Container.get(OpeningDuesBulkImportService).run(
      orgId,
      userId ?? orgId,
      parsed.data,
    );
    res.json({ success: true, data });
  } catch (error: unknown) {
    next(error);
  }
});

/**
 * POST /api/payments/receipts/bulk-import
 * Dry-run validation preview & idempotent upsert for historical payment receipts
 * (is_historical = true, zero auto-deduction against live due_payments).
 */
router.post('/receipts/bulk-import', requirePermission('payments:collect'), async (req: Request, res: Response, next) => {
  try {
    const orgId = getOrgId(res, req);
    const userId = getUserId(res);
    const parsed = paymentReceiptsBulkImportBodySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        success: false,
        message: 'Validation failed',
        errors: parsed.error.errors,
      });
      return;
    }
    const data = await Container.get(PaymentReceiptsBulkImportService).run(
      orgId,
      userId ?? orgId,
      parsed.data,
    );
    res.json({ success: true, data });
  } catch (error: unknown) {
    next(error);
  }
});

/**
 * POST /api/payments/collect
 * Atomic payment collection with multi-invoice allocation and sequential receipt generation.
 */
router.post('/collect', async (req: Request, res: Response) => {
  try {
    const orgId = getOrgId(res, req);
    const userId = getUserId(res);

    const parsed = CollectPaymentSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        success: false,
        message: 'Validation failed',
        errors: parsed.error.errors,
      });
      return;
    }

    const result = await PaymentsService.collectPayment(orgId, parsed.data, userId);
    res.status(201).json({
      success: true,
      message: 'Payment collected and allocated successfully',
      data: result,
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    res.status(400).json({ success: false, message: msg });
  }
});

/**
 * POST /api/payments/:receiptNumberOrId/reverse
 * Reverse a completed payment transaction and atomically revert invoice & due-payment balances.
 */
router.post('/:receiptNumberOrId/reverse', async (req: Request, res: Response) => {
  try {
    const orgId = getOrgId(res, req);
    const userId = getUserId(res);
    const { receiptNumberOrId } = req.params;

    const parsed = ReversePaymentSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        success: false,
        message: 'Validation failed',
        errors: parsed.error.errors,
      });
      return;
    }

    const result = await PaymentsService.reversePayment(orgId, receiptNumberOrId, parsed.data.reason, userId);
    res.json({
      success: true,
      message: 'Payment reversed and invoice balances restored successfully',
      data: result,
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    res.status(400).json({ success: false, message: msg });
  }
});

/**
 * GET /api/payments/due-customers
 * Aggregate all active and settled due invoices grouped by customer or walk-in billing buyer.
 */
router.get('/due-customers', async (req: Request, res: Response) => {
  try {
    const orgId = getOrgId(res, req);
    const list = await PaymentsService.getDueCustomersSummary(orgId);
    res.json({ success: true, data: list, total: list.length });
  } catch (err: unknown) {
    if (err instanceof ApiError) {
      res.status(err.statusCode).json({ success: false, message: err.message });
      return;
    }
    const msg = err instanceof Error ? err.message : String(err);
    res.status(500).json({ success: false, message: msg });
  }
});

/**
 * GET /api/payments/overview
 * Unified organization-wide financial KPIs & channel breakdown across all modules.
 */
router.get('/overview', async (req: Request, res: Response) => {
  try {
    const parsed = OrgLedgerQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      res.status(400).json({
        success: false,
        message: 'Invalid overview query parameters',
        errors: parsed.error.flatten().fieldErrors,
      });
      return;
    }
    const orgId = getOrgId(res, req);
    const overview = await PaymentsLedgerService.getOverview(orgId, {
      fromDate: parsed.data.fromDate,
      toDate: parsed.data.toDate,
      tzOffsetMinutes: parsed.data.tzOffsetMinutes,
    });
    res.json({ success: true, data: overview });
  } catch (err: unknown) {
    if (err instanceof ApiError) {
      res.status(err.statusCode).json({ success: false, message: err.message });
      return;
    }
    const msg = err instanceof Error ? err.message : String(err);
    res.status(500).json({ success: false, message: msg });
  }
});

/**
 * GET /api/payments/transactions
 * Deduplicated, paginated organization-wide ledger stream (Sales, Products, Services, AMC, POs, Expenses, Refunds, Credit Notes).
 */
router.get('/transactions', async (req: Request, res: Response) => {
  try {
    const parsed = OrgTransactionsQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      res.status(400).json({
        success: false,
        message: 'Invalid transactions query parameters',
        errors: parsed.error.flatten().fieldErrors,
      });
      return;
    }
    const orgId = getOrgId(res, req);
    const result = await PaymentsLedgerService.listTransactions(orgId, parsed.data);
    res.json({ success: true, ...result });
  } catch (err: unknown) {
    if (err instanceof ApiError) {
      res.status(err.statusCode).json({ success: false, message: err.message });
      return;
    }
    const msg = err instanceof Error ? err.message : String(err);
    res.status(500).json({ success: false, message: msg });
  }
});

/**
 * GET /api/payments/ledger/export
 * Download UTF-8 BOM CSV cashbook for the filtered day-wise ledger.
 */
router.get('/ledger/export', async (req: Request, res: Response) => {
  try {
    const parsed = OrgLedgerQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      res.status(400).json({
        success: false,
        message: 'Invalid ledger export parameters',
        errors: parsed.error.flatten().fieldErrors,
      });
      return;
    }
    const orgId = getOrgId(res, req);
    const ledger = await PaymentsLedgerService.getDayWiseLedger(orgId, parsed.data);
    const csv = formatOrgLedgerCsv(ledger);
    const dateStamp = (parsed.data.toDate || parsed.data.fromDate || 'all').replace(/[^a-zA-Z0-9_-]/g, '');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="payments-ledger-${dateStamp || 'all'}.csv"`);
    res.send(csv);
  } catch (err: unknown) {
    if (err instanceof ApiError) {
      res.status(err.statusCode).json({ success: false, message: err.message });
      return;
    }
    const msg = err instanceof Error ? err.message : String(err);
    res.status(500).json({ success: false, message: msg });
  }
});

/**
 * GET /api/payments/ledger
 * Day-wise running cashbook with period opening balance and daily drill-down transactions.
 */
router.get('/ledger', async (req: Request, res: Response) => {
  try {
    const parsed = OrgLedgerQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      res.status(400).json({
        success: false,
        message: 'Invalid ledger query parameters',
        errors: parsed.error.flatten().fieldErrors,
      });
      return;
    }
    const orgId = getOrgId(res, req);
    const ledger = await PaymentsLedgerService.getDayWiseLedger(orgId, parsed.data);
    res.json({ success: true, data: ledger });
  } catch (err: unknown) {
    if (err instanceof ApiError) {
      res.status(err.statusCode).json({ success: false, message: err.message });
      return;
    }
    const msg = err instanceof Error ? err.message : String(err);
    res.status(500).json({ success: false, message: msg });
  }
});

/**
 * GET /api/payments/dues
 * Open, overdue, and settled customer dues + supplier PO payables.
 */
router.get('/dues', async (req: Request, res: Response) => {
  try {
    const parsed = OrgDuesQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      res.status(400).json({
        success: false,
        message: 'Invalid dues query parameters',
        errors: parsed.error.flatten().fieldErrors,
      });
      return;
    }
    const orgId = getOrgId(res, req);
    const dues = await PaymentsLedgerService.listDues(orgId, parsed.data);
    res.json({ success: true, data: dues, total: dues.length });
  } catch (err: unknown) {
    if (err instanceof ApiError) {
      res.status(err.statusCode).json({ success: false, message: err.message });
      return;
    }
    const msg = err instanceof Error ? err.message : String(err);
    res.status(500).json({ success: false, message: msg });
  }
});

/**
 * GET /api/payments/receipt/:receiptNumberOrId
 * Fetch full receipt details with allocation breakdown and customer details.
 */
router.get('/receipt/:receiptNumberOrId', async (req: Request, res: Response) => {
  try {
    const orgId = getOrgId(res, req);
    const { receiptNumberOrId } = req.params;

    const receipt = await PaymentsService.getReceipt(orgId, receiptNumberOrId);
    if (!receipt) {
      res.status(404).json({ success: false, message: 'Payment receipt not found' });
      return;
    }

    res.json({ success: true, data: receipt });
  } catch (err: unknown) {
    if (err instanceof ApiError) {
      res.status(err.statusCode).json({ success: false, message: err.message });
      return;
    }
    const msg = err instanceof Error ? err.message : String(err);
    res.status(500).json({ success: false, message: msg });
  }
});

/**
 * GET /api/payments/customer/:customerId/due-invoices
 * Fetch all invoice IDs that have active or settled due history.
 */
router.get('/customer/:customerId/due-invoices', async (req: Request, res: Response) => {
  try {
    const orgId = getOrgId(res, req);
    const { customerId: rawId } = req.params;
    const resolved = await resolveCustomerUuid(rawId, orgId);

    const invoiceIds = await PaymentsService.getCustomerDueInvoiceIds(resolved.customerId, resolved.orgId);
    res.json({ success: true, data: invoiceIds, total: invoiceIds.length });
  } catch (err: unknown) {
    if (err instanceof ApiError) {
      res.status(err.statusCode).json({ success: false, message: err.message });
      return;
    }
    const msg = err instanceof Error ? err.message : String(err);
    res.status(500).json({ success: false, message: msg });
  }
});

/**
 * GET /api/payments/customer/:customerId/advance-summary
 * Fetch eligible refundable advance balance (strictly excluding active Product-Linked CNs) and refund history.
 */
router.get('/customer/:customerId/advance-summary', async (req: Request, res: Response) => {
  try {
    const orgId = getOrgId(res, req);
    const { customerId: rawId } = req.params;
    const resolved = await resolveCustomerUuid(rawId, orgId);

    const summary = await PaymentsService.getCustomerAdvanceSummary(resolved.customerId, resolved.orgId);
    res.json({ success: true, data: summary });
  } catch (err: unknown) {
    if (err instanceof ApiError) {
      res.status(err.statusCode).json({ success: false, message: err.message });
      return;
    }
    const msg = err instanceof Error ? err.message : String(err);
    res.status(500).json({ success: false, message: msg });
  }
});

/**
 * POST /api/payments/customer/:customerId/refund-advance
 * Pay out full or partial eligible customer advance (never touching Product-Linked Credit Notes).
 */
router.post('/customer/:customerId/refund-advance', async (req: Request, res: Response) => {
  try {
    const orgId = getOrgId(res, req);
    const userId = getUserId(res);
    const { customerId: rawId } = req.params;
    const resolved = await resolveCustomerUuid(rawId, orgId);

    const parsed = RefundCustomerAdvanceSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        success: false,
        message: 'Validation failed',
        errors: parsed.error.errors,
      });
      return;
    }

    const result = await PaymentsService.refundCustomerAdvance(
      resolved.customerId,
      resolved.orgId,
      parsed.data,
      userId,
    );
    res.status(201).json({
      success: true,
      message: 'Advance refund processed successfully',
      data: result,
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    res.status(400).json({ success: false, message: msg });
  }
});

/**
 * GET /api/payments/refund-receipt/:refundIdOrCode
 * Fetch printable refund receipt details with source allocation breakdown.
 */
router.get('/refund-receipt/:refundIdOrCode', async (req: Request, res: Response) => {
  try {
    const orgId = getOrgId(res, req);
    const { refundIdOrCode } = req.params;
    const receipt = await PaymentsService.getRefundReceipt(orgId, refundIdOrCode);
    if (!receipt) {
      res.status(404).json({ success: false, message: 'Refund receipt not found' });
      return;
    }
    res.json({ success: true, data: receipt });
  } catch (err: unknown) {
    if (err instanceof ApiError) {
      res.status(err.statusCode).json({ success: false, message: err.message });
      return;
    }
    const msg = err instanceof Error ? err.message : String(err);
    res.status(500).json({ success: false, message: msg });
  }
});

/**
 * POST /api/payments/refund-receipt/:refundIdOrCode/reverse
 * Atomically reverse a completed customer refund (`RFD-xxxxx`) and restore Credit Note / Advance balances.
 */
router.post('/refund-receipt/:refundIdOrCode/reverse', async (req: Request, res: Response) => {
  try {
    const orgId = getOrgId(res, req);
    const userId = getUserId(res);
    const { refundIdOrCode } = req.params;

    const parsed = ReversePaymentSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        success: false,
        message: 'Validation failed',
        errors: parsed.error.errors,
      });
      return;
    }

    const result = await PaymentsService.reverseRefund(orgId, refundIdOrCode, parsed.data.reason, userId);
    res.json({
      success: true,
      message: 'Refund reversed and balances restored successfully',
      data: result,
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    res.status(400).json({ success: false, message: msg });
  }
});

/**
 * GET /api/payments/customer/:customerId/ledger
 * Fetch complete Statement of Accounts (Ledger) with chronological running balance.
 */
router.get('/customer/:customerId/ledger', async (req: Request, res: Response) => {
  try {
    const orgId = getOrgId(res, req);
    const { customerId: rawId } = req.params;
    const resolved = await resolveCustomerUuid(rawId, orgId);

    const ledger = await PaymentsService.getCustomerLedger(resolved.customerId, resolved.orgId);
    res.json({ success: true, data: ledger });
  } catch (err: unknown) {
    if (err instanceof ApiError) {
      res.status(err.statusCode).json({ success: false, message: err.message });
      return;
    }
    const msg = err instanceof Error ? err.message : String(err);
    res.status(500).json({ success: false, message: msg });
  }
});

/**
 * GET /api/payments/customer/:customerId
 * Fetch all payments collected for a given customer.
 */
router.get('/customer/:customerId', async (req: Request, res: Response) => {
  try {
    const orgId = getOrgId(res, req);
    const { customerId: rawId } = req.params;
    const resolved = await resolveCustomerUuid(rawId, orgId);

    const payments = await PaymentsService.getCustomerPayments(resolved.customerId, resolved.orgId);
    res.json({ success: true, data: payments, total: payments.length });
  } catch (err: unknown) {
    if (err instanceof ApiError) {
      res.status(err.statusCode).json({ success: false, message: err.message });
      return;
    }
    const msg = err instanceof Error ? err.message : String(err);
    res.status(500).json({ success: false, message: msg });
  }
});

/**
 * GET /api/payments/invoice/:invoiceId
 * Fetch payment and allocation history for a specific invoice.
 */
router.get('/invoice/:invoiceId', async (req: Request, res: Response) => {
  try {
    const orgId = getOrgId(res, req);
    const { invoiceId } = req.params;
    const history = await PaymentsService.getInvoicePaymentHistory(invoiceId, orgId);
    res.json({ success: true, data: history, total: history.length });
  } catch (err: unknown) {
    if (err instanceof ApiError) {
      res.status(err.statusCode).json({ success: false, message: err.message });
      return;
    }
    const msg = err instanceof Error ? err.message : String(err);
    res.status(500).json({ success: false, message: msg });
  }
});

export default router;
