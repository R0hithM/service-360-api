import { Request, Response, Router } from 'express';
import { dbConfig } from '../../config/db';
import { DuePayment } from '../../models/entities/due-payment';
import { Invoice } from '../../models/entities/invoice';
import { InvoicePayment } from '../../models/entities/invoice-payment';
import { Customer } from '../../models/entities/customer';
import { fromPaise, toPaise } from '../../utils/currency';
import { requireOrgId } from '../../utils/tenant-context';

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

async function resolveCustomerUuid(idOrCode: string, orgId: string): Promise<{ customerId: string; orgId?: string }> {
  try {
    const custRepo = dbConfig.getRepository(Customer);
    if (isUuid(idOrCode)) {
      const found = await custRepo.findOne({ where: { customerId: idOrCode, organizationId: orgId } });
      if (found) return { customerId: found.customerId, orgId: found.organizationId };
      return { customerId: idOrCode };
    }
    const found = await custRepo.findOne({ where: { code: idOrCode, organizationId: orgId } });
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
    const orgId = getOrgId(res, req);
    const category = req.query.category as string | undefined;
    const status = req.query.status as string | undefined;
    const search = req.query.search as string | undefined;
    const customerId = req.query.customerId as string | undefined;

    const repo = dbConfig.getRepository(DuePayment);
    const qb = repo.createQueryBuilder('dp')
      .where('dp.organizationId = :orgId', { orgId })
      .andWhere('dp.isDeleted = false')
      .andWhere('dp.outstandingAmount > 0');

    if (category && category !== 'All') {
      qb.andWhere('dp.invoiceCategory = :category', { category });
    }
    if (status && status !== 'All') {
      qb.andWhere('dp.status = :status', { status });
    }
    if (customerId) {
      const resolved = await resolveCustomerUuid(customerId, orgId);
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
    const orgId = getOrgId(res, req);
    const { customerId: idOrCode } = req.params;
    const resolved = await resolveCustomerUuid(idOrCode, orgId);
    const targetCustId = resolved.customerId;

    if (!isUuid(targetCustId)) {
      res.json([]);
      return;
    }

    const repo = dbConfig.getRepository(DuePayment);
    const records = await repo.find({
      where: { organizationId: orgId, customerId: targetCustId, isDeleted: false },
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
    const orgId = getOrgId(res, req);
    const { id } = req.params;
    if (!isUuid(id)) {
      res.status(400).json({ success: false, message: 'Invalid due payment ID' });
      return;
    }
    const repo = dbConfig.getRepository(DuePayment);

    const record = await repo.findOne({
      where: { duePaymentId: id, organizationId: orgId, isDeleted: false },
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
    const orgId = getOrgId(res, req);
    const userId = getUserId(res);
    const { id } = req.params;
    if (!isUuid(id)) {
      res.status(400).json({ success: false, message: 'Invalid due payment ID' });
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
      const dueRepo = manager.getRepository(DuePayment);
      const invoiceRepo = manager.getRepository(Invoice);
      const paymentRepo = manager.getRepository(InvoicePayment);

      const due = await dueRepo
        .createQueryBuilder('dp')
        .setLock('pessimistic_write')
        .where('dp.duePaymentId = :id AND dp.organizationId = :orgId AND dp.isDeleted = false', {
          id,
          orgId,
        })
        .getOne();

      if (!due) {
        return { kind: 'not_found' as const };
      }

      const invoice = await invoiceRepo
        .createQueryBuilder('inv')
        .setLock('pessimistic_write')
        .where('inv.invoiceId = :invId AND inv.organizationId = :orgId AND inv.isDeleted = false', {
          invId: due.invoiceId,
          orgId: due.organizationId,
        })
        .getOne();

      if (invoice && invoice.status === 'Cancelled') {
        return { kind: 'cancelled' as const };
      }

      const nowEpoch = Math.floor(Date.now() / 1000);
      const actorId = isUuid(userId) ? userId : null;

      if (invoice) {
        const currentInvPaidPaise = toPaise(Number(invoice.amountPaid) || 0);
        const invTotalPaise = toPaise(Number(invoice.grandTotal) || 0);
        const currentInvBalancePaise = Math.max(0, invTotalPaise - currentInvPaidPaise);
        if (invTotalPaise > 0 && payPaise > currentInvBalancePaise) {
          return {
            kind: 'overpay' as const,
            maxAllowed: fromPaise(currentInvBalancePaise),
          };
        }

        const newInvPaidPaise = currentInvPaidPaise + payPaise;
        const newInvBalancePaise = Math.max(0, invTotalPaise - newInvPaidPaise);
        const newInvPaid = fromPaise(newInvPaidPaise);
        const newInvBalance = fromPaise(newInvBalancePaise);

        invoice.amountPaid = newInvPaid;
        invoice.balanceDue = newInvBalance;
        invoice.status = newInvBalancePaise === 0 ? 'Paid' : 'Partially Paid';
        invoice.updatedDate = nowEpoch;
        invoice.updatedBy = actorId;
        await invoiceRepo.save(invoice);

        if (invoice.sourceType === 'sales_order' && invoice.sourceId) {
          await manager.query(
            `UPDATE sales_orders
             SET amount_paid = GREATEST(amount_paid, $1),
                 balance_due = GREATEST(0, grand_total - GREATEST(amount_paid, $1)),
                 updated_date = $2
             WHERE organization_id = $3
               AND sales_order_id = $4
               AND is_deleted = FALSE`,
            [newInvPaid, nowEpoch, due.organizationId, invoice.sourceId],
          );
        }

        due.originalAmount = Number(invoice.grandTotal) || due.originalAmount;
        due.paidAmount = newInvPaid;
        due.outstandingAmount = newInvBalance;
        due.status = newInvBalancePaise === 0 ? 'Settled' : 'Partially Paid';
        due.updatedDate = nowEpoch;
        due.updatedBy = actorId;
        await dueRepo.save(due);

        const payment = paymentRepo.create({
          organizationId: due.organizationId,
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
          createdBy: actorId,
          updatedBy: actorId,
        });
        await paymentRepo.save(payment);
      } else {
        const currentPaidPaise = toPaise(Number(due.paidAmount) || 0);
        const originalPaise = toPaise(Number(due.originalAmount) || 0);
        const currentOutstandingPaise = Math.max(0, originalPaise - currentPaidPaise);
        if (payPaise > currentOutstandingPaise) {
          return {
            kind: 'overpay' as const,
            maxAllowed: fromPaise(currentOutstandingPaise),
          };
        }

        const newPaidPaise = currentPaidPaise + payPaise;
        const newOutstandingPaise = Math.max(0, originalPaise - newPaidPaise);
        due.paidAmount = fromPaise(newPaidPaise);
        due.outstandingAmount = fromPaise(newOutstandingPaise);
        due.status = newOutstandingPaise === 0 ? 'Settled' : 'Partially Paid';
        due.updatedDate = nowEpoch;
        due.updatedBy = actorId;
        await dueRepo.save(due);
      }

      return { kind: 'ok' as const, due, invoice };
    });

    if (result.kind === 'not_found') {
      res.status(404).json({ success: false, message: 'Due payment record not found' });
      return;
    }
    if (result.kind === 'cancelled') {
      res.status(400).json({ success: false, message: 'Cannot settle a cancelled invoice' });
      return;
    }
    if (result.kind === 'overpay') {
      res.status(400).json({
        success: false,
        message: `Settlement amount exceeds outstanding due (₹${result.maxAllowed.toFixed(2)})`,
      });
      return;
    }

    res.json({
      success: true,
      data: {
        duePayment: { ...result.due, id: result.due.duePaymentId },
        invoice: result.invoice ? { ...result.invoice, id: result.invoice.invoiceId } : null,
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
    const orgId = getOrgId(res, req);
    const userId = getUserId(res);
    const { id } = req.params;
    if (!isUuid(id)) {
      res.status(400).json({ success: false, message: 'Invalid due payment ID' });
      return;
    }
    const dueRepo = dbConfig.getRepository(DuePayment);

    const due = await dueRepo.findOne({
      where: { duePaymentId: id, organizationId: orgId, isDeleted: false },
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
