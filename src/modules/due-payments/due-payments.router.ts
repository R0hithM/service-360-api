import { Request, Response, Router } from 'express';
import { dbConfig } from '../../config/db';
import { DuePayment } from '../../models/entities/due-payment';
import { Invoice } from '../../models/entities/invoice';
import { InvoicePayment } from '../../models/entities/invoice-payment';
import { Customer } from '../../models/entities/customer';

const router = Router();

function getOrgId(res: Response, req: Request): string {
  return res.locals.user?.organizationId || req.headers['x-organization-id'] as string || '69fcc13f-7399-44f6-a17d-edd409bf5a3e';
}

function getUserId(res: Response): string | null {
  return res.locals.user?.userId || null;
}

const isUuid = (val?: string | null): boolean =>
  Boolean(val && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(val).trim()));

async function resolveCustomerUuid(idOrCode: string): Promise<{ customerId: string; orgId?: string }> {
  try {
    const custRepo = dbConfig.getRepository(Customer);
    if (isUuid(idOrCode)) {
      const found = await custRepo.findOne({ where: { customerId: idOrCode } });
      if (found) return { customerId: found.customerId, orgId: found.organizationId };
      return { customerId: idOrCode };
    }
    const found = await custRepo.findOne({ where: { code: idOrCode } });
    if (found) return { customerId: found.customerId, orgId: found.organizationId };
  } catch {}
  return { customerId: idOrCode };
}

/**
 * GET /api/due-payments
 * List all due payment records with optional category & status filtering
 */
router.get('/', async (req: Request, res: Response) => {
  try {
    const category = req.query.category as string | undefined;
    const status = req.query.status as string | undefined;
    const search = req.query.search as string | undefined;
    const customerId = req.query.customerId as string | undefined;

    const repo = dbConfig.getRepository(DuePayment);
    const qb = repo.createQueryBuilder('dp')
      .where('dp.isDeleted = false')
      .andWhere('dp.outstandingAmount > 0');

    if (category && category !== 'All') {
      qb.andWhere('dp.invoiceCategory = :category', { category });
    }
    if (status && status !== 'All') {
      qb.andWhere('dp.status = :status', { status });
    }
    if (customerId) {
      const resolved = await resolveCustomerUuid(customerId);
      qb.andWhere('(dp.customerId = :cId OR dp.customerId = :rawId)', { cId: resolved.customerId, rawId: customerId });
    }
    if (search && search.trim()) {
      qb.andWhere('(LOWER(dp.customerName) LIKE :q OR LOWER(dp.customerPhone) LIKE :q)', {
        q: `%${search.toLowerCase().trim()}%`,
      });
    }

    qb.orderBy('dp.dueDate', 'ASC');
    const records = await qb.getMany();
    res.json({
      success: true,
      data: records.map((r) => ({ ...r, id: r.duePaymentId })),
      total: records.length,
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    res.status(500).json({ success: false, error: msg });
  }
});

/**
 * GET /api/due-payments/customer/:customerId
 * Get all due payment records for a specific customer
 */
router.get('/customer/:customerId', async (req: Request, res: Response) => {
  try {
    const { customerId: idOrCode } = req.params;
    const resolved = await resolveCustomerUuid(idOrCode);
    const targetCustId = resolved.customerId;

    if (!isUuid(targetCustId)) {
      res.json([]);
      return;
    }

    const repo = dbConfig.getRepository(DuePayment);
    const records = await repo.find({
      where: { customerId: targetCustId, isDeleted: false },
      order: { createdDate: 'DESC' },
    });

    res.json(records.map((r) => ({ ...r, id: r.duePaymentId })));
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    res.status(500).json({ success: false, error: msg });
  }
});

/**
 * GET /api/due-payments/:id
 * Retrieve a single due payment record
 */
router.get('/:id', async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const repo = dbConfig.getRepository(DuePayment);

    const record = await repo.findOne({
      where: { duePaymentId: id, isDeleted: false },
    });

    if (!record) {
      res.status(404).json({ success: false, message: 'Due payment record not found' });
      return;
    }

    res.json({ success: true, data: { ...record, id: record.duePaymentId } });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    res.status(500).json({ success: false, error: msg });
  }
});

/**
 * POST /api/due-payments/:id/settle
 * Settle or partially pay an outstanding due payment
 */
router.post('/:id/settle', async (req: Request, res: Response) => {
  try {
    const userId = getUserId(res);
    const { id } = req.params;
    const { amount, paymentMode = 'Cash', transactionReference, notes } = req.body;

    const dueRepo = dbConfig.getRepository(DuePayment);
    const invoiceRepo = dbConfig.getRepository(Invoice);
    const paymentRepo = dbConfig.getRepository(InvoicePayment);

    const due = await dueRepo.findOne({
      where: { duePaymentId: id, isDeleted: false },
    });

    if (!due) {
      res.status(404).json({ success: false, message: 'Due payment record not found' });
      return;
    }

    const payAmount = Number(amount);
    if (!payAmount || payAmount <= 0) {
      res.status(400).json({ success: false, message: 'Invalid payment amount' });
      return;
    }

    const currentPaid = Number(due.paidAmount) || 0;
    const newPaid = currentPaid + payAmount;
    const original = Number(due.originalAmount) || 0;
    const newOutstanding = Math.max(0, original - newPaid);

    let newStatus = 'Partially Paid';
    if (newOutstanding === 0) {
      newStatus = 'Settled';
    }

    const nowEpoch = Math.floor(Date.now() / 1000);

    // 1. Update Due Payment
    due.paidAmount = newPaid;
    due.outstandingAmount = newOutstanding;
    due.status = newStatus;
    due.updatedDate = nowEpoch;
    due.updatedBy = isUuid(userId) ? userId : null;
    await dueRepo.save(due);

    // 2. Sync corresponding Invoice
    const invoice = await invoiceRepo.findOne({
      where: { invoiceId: due.invoiceId },
    });

    if (invoice) {
      invoice.amountPaid = newPaid;
      invoice.balanceDue = newOutstanding;
      invoice.status = newOutstanding === 0 ? 'Paid' : 'Partially Paid';
      invoice.updatedDate = nowEpoch;
      invoice.updatedBy = isUuid(userId) ? userId : null;
      await invoiceRepo.save(invoice);

      // 3. Record Invoice Payment log
      const payment = paymentRepo.create({
        organizationId: due.organizationId,
        invoiceId: invoice.invoiceId,
        customerId: invoice.customerId,
        amount: payAmount,
        paymentDate: nowEpoch,
        paymentMode,
        referenceNo: transactionReference || null,
        notes: notes || 'Due Payment settlement',
        createdDate: nowEpoch,
        updatedDate: nowEpoch,
        createdBy: isUuid(userId) ? userId : null,
        updatedBy: isUuid(userId) ? userId : null,
      });
      await paymentRepo.save(payment);
    }

    res.json({
      success: true,
      data: {
        duePayment: { ...due, id: due.duePaymentId },
        invoice: invoice ? { ...invoice, id: invoice.invoiceId } : null,
      },
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    res.status(500).json({ success: false, error: msg });
  }
});

/**
 * POST /api/due-payments/:id/reminder
 * Increment reminder count and record timestamp
 */
router.post('/:id/reminder', async (req: Request, res: Response) => {
  try {
    const userId = getUserId(res);
    const { id } = req.params;
    const dueRepo = dbConfig.getRepository(DuePayment);

    const due = await dueRepo.findOne({
      where: { duePaymentId: id, isDeleted: false },
    });

    if (!due) {
      res.status(404).json({ success: false, message: 'Due payment not found' });
      return;
    }

    const nowEpoch = Math.floor(Date.now() / 1000);
    due.reminderCount = (due.reminderCount || 0) + 1;
    due.lastReminderDate = nowEpoch;
    due.updatedDate = nowEpoch;
    due.updatedBy = isUuid(userId) ? userId : null;

    const saved = await dueRepo.save(due);
    res.json({ success: true, data: { ...saved, id: saved.duePaymentId } });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    res.status(500).json({ success: false, error: msg });
  }
});

export default router;
