import { NextFunction, Request, Response, Router } from 'express';
import { z } from 'zod';
import { dbConfig } from '../../config/db';
import { requirePermission } from '../../middlewares/permission';
import { requireOrgId } from '../../utils/tenant-context';
import { ApiError } from '../../models/api-error';

const migrationRouter = Router();

const rollbackBodySchema = z.object({
  importSource: z.string().trim().min(1).max(50),
});

interface BatchSummary {
  importSource: string;
  customers: number;
  customerProducts: number;
  amcContracts: number;
  invoices: number;
  serviceRequests: number;
  paymentReceipts: number;
  total: number;
  lastUpdated: number;
}

/**
 * GET /api/migration/batches
 * Lists all active bulk-import batches (grouped by import_source) for the current org.
 */
migrationRouter.get(
  '/batches',
  requirePermission('settings:manage'),
  async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const organizationId = requireOrgId(res);
      const rows = (await dbConfig.query(
        `
        SELECT
          src.import_source AS "importSource",
          COALESCE(SUM(CASE WHEN src.tbl = 'customers' THEN src.cnt ELSE 0 END), 0)::int AS customers,
          COALESCE(SUM(CASE WHEN src.tbl = 'customer_products' THEN src.cnt ELSE 0 END), 0)::int AS "customerProducts",
          COALESCE(SUM(CASE WHEN src.tbl = 'customer_amc_contracts' THEN src.cnt ELSE 0 END), 0)::int AS "amcContracts",
          COALESCE(SUM(CASE WHEN src.tbl = 'invoices' THEN src.cnt ELSE 0 END), 0)::int AS invoices,
          COALESCE(SUM(CASE WHEN src.tbl = 'customer_service_requests' THEN src.cnt ELSE 0 END), 0)::int AS "serviceRequests",
          COALESCE(SUM(CASE WHEN src.tbl = 'payment_transactions' THEN src.cnt ELSE 0 END), 0)::int AS "paymentReceipts",
          COALESCE(SUM(src.cnt), 0)::int AS total,
          COALESCE(MAX(src.max_ts), 0)::bigint AS "lastUpdated"
        FROM (
          SELECT 'customers' AS tbl, import_source, COUNT(*)::int AS cnt, MAX(updated_date) AS max_ts
          FROM customers WHERE organization_id = $1 AND is_deleted = FALSE AND import_source IS NOT NULL
          GROUP BY import_source
          UNION ALL
          SELECT 'customer_products' AS tbl, import_source, COUNT(*)::int AS cnt, MAX(updated_date) AS max_ts
          FROM customer_products WHERE organization_id = $1 AND is_deleted = FALSE AND import_source IS NOT NULL
          GROUP BY import_source
          UNION ALL
          SELECT 'customer_amc_contracts' AS tbl, import_source, COUNT(*)::int AS cnt, MAX(updated_date) AS max_ts
          FROM customer_amc_contracts WHERE organization_id = $1 AND is_deleted = FALSE AND import_source IS NOT NULL
          GROUP BY import_source
          UNION ALL
          SELECT 'invoices' AS tbl, import_source, COUNT(*)::int AS cnt, MAX(updated_date) AS max_ts
          FROM invoices WHERE organization_id = $1 AND is_deleted = FALSE AND import_source IS NOT NULL
          GROUP BY import_source
          UNION ALL
          SELECT 'customer_service_requests' AS tbl, import_source, COUNT(*)::int AS cnt, MAX(updated_date) AS max_ts
          FROM customer_service_requests WHERE organization_id = $1 AND is_deleted = FALSE AND import_source IS NOT NULL
          GROUP BY import_source
          UNION ALL
          SELECT 'payment_transactions' AS tbl, import_source, COUNT(*)::int AS cnt, MAX(updated_date) AS max_ts
          FROM payment_transactions WHERE organization_id = $1 AND is_deleted = FALSE AND import_source IS NOT NULL
          GROUP BY import_source
        ) src
        GROUP BY src.import_source
        ORDER BY "lastUpdated" DESC
        `,
        [organizationId],
      )) as BatchSummary[];

      res.json({
        success: true,
        data: rows.map((r) => ({ ...r, lastUpdated: Number(r.lastUpdated || 0) })),
      });
    } catch (err: unknown) {
      if (err instanceof ApiError) return next(err);
      next(new ApiError('Migration.batches', err instanceof Error ? err.message : String(err)));
    }
  },
);

/**
 * POST /api/migration/rollback
 * Safely removes (soft-deletes / cleans) all rows tagged with a specific importSource
 * in reverse foreign-key order inside a single transaction.
 */
migrationRouter.post(
  '/rollback',
  requirePermission('settings:manage'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const organizationId = requireOrgId(res);
      const parsed = rollbackBodySchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          success: false,
          message: parsed.error.issues[0]?.message || 'importSource is required',
        });
        return;
      }

      const { importSource } = parsed.data;
      const now = Math.floor(Date.now() / 1000);
      const actorUserId = res.locals.user?.userId || null;

      const deleted = {
        duePayments: 0,
        invoices: 0,
        serviceRequests: 0,
        amcContracts: 0,
        customerProducts: 0,
        customers: 0,
        paymentReceipts: 0,
      };

      await dbConfig.transaction(async (manager) => {
        // 0. Guard against rolling back invoices that already have collected (non-reversed) payments
        const paidCheck = (await manager.query(
          `SELECT COUNT(*)::int AS cnt
           FROM invoice_payments ip
           INNER JOIN invoices inv ON inv.invoice_id = ip.invoice_id
           WHERE inv.organization_id = $1
             AND ip.organization_id = $1
             AND inv.import_source = $2
             AND inv.is_deleted = FALSE
             AND ip.is_reversed = FALSE`,
          [organizationId, importSource],
        )) as Array<{ cnt: number }>;
        const paidCount = Number(paidCheck?.[0]?.cnt ?? 0);
        if (paidCount > 0) {
          throw new ApiError(
            'Migration.rollback',
            `Cannot roll back batch "${importSource}" because ${paidCount} collected payment(s) exist against imported invoices. Reverse those payments first.`,
            409,
          );
        }

        // 1. Delete due_payments tied to invoices from this batch
        const dpRes = (await manager.query(
          `DELETE FROM due_payments
           WHERE organization_id = $1
             AND invoice_id IN (
               SELECT invoice_id FROM invoices
               WHERE organization_id = $1 AND import_source = $2
             )`,
          [organizationId, importSource],
        )) as [unknown, number?];
        deleted.duePayments = Array.isArray(dpRes) && typeof dpRes[1] === 'number' ? dpRes[1] : 0;

        // 2. Soft-delete invoices
        const invRes = (await manager.query(
          `UPDATE invoices
           SET is_deleted = TRUE, external_ref = NULL, updated_date = $3, updated_by = $4
           WHERE organization_id = $1 AND import_source = $2 AND is_deleted = FALSE`,
          [organizationId, importSource, now, actorUserId],
        )) as [unknown, number?];
        deleted.invoices = Array.isArray(invRes) && typeof invRes[1] === 'number' ? invRes[1] : 0;

        // 3. Soft-delete service requests
        const srRes = (await manager.query(
          `UPDATE customer_service_requests
           SET is_deleted = TRUE, external_ref = NULL, updated_date = $3, updated_by = $4
           WHERE organization_id = $1 AND import_source = $2 AND is_deleted = FALSE`,
          [organizationId, importSource, now, actorUserId],
        )) as [unknown, number?];
        deleted.serviceRequests = Array.isArray(srRes) && typeof srRes[1] === 'number' ? srRes[1] : 0;

        // 4. Soft-delete AMC contracts
        const amcRes = (await manager.query(
          `UPDATE customer_amc_contracts
           SET is_deleted = TRUE, external_ref = NULL, updated_date = $3, updated_by = $4
           WHERE organization_id = $1 AND import_source = $2 AND is_deleted = FALSE`,
          [organizationId, importSource, now, actorUserId],
        )) as [unknown, number?];
        deleted.amcContracts = Array.isArray(amcRes) && typeof amcRes[1] === 'number' ? amcRes[1] : 0;

        // 5. Soft-delete customer products
        const cpRes = (await manager.query(
          `UPDATE customer_products
           SET is_deleted = TRUE, external_ref = NULL, updated_date = $3, updated_by = $4
           WHERE organization_id = $1 AND import_source = $2 AND is_deleted = FALSE`,
          [organizationId, importSource, now, actorUserId],
        )) as [unknown, number?];
        deleted.customerProducts = Array.isArray(cpRes) && typeof cpRes[1] === 'number' ? cpRes[1] : 0;

        // 6. Soft-delete customers
        const custRes = (await manager.query(
          `UPDATE customers
           SET is_deleted = TRUE, external_ref = NULL, updated_date = $3, updated_by = $4
           WHERE organization_id = $1 AND import_source = $2 AND is_deleted = FALSE`,
          [organizationId, importSource, now, actorUserId],
        )) as [unknown, number?];
        deleted.customers = Array.isArray(custRes) && typeof custRes[1] === 'number' ? custRes[1] : 0;

        // 6b. Soft-delete imported historical payment receipts
        const ptRes = (await manager.query(
          `UPDATE payment_transactions
           SET is_deleted = TRUE, external_ref = NULL, updated_date = $3, updated_by = $4
           WHERE organization_id = $1 AND import_source = $2 AND is_deleted = FALSE`,
          [organizationId, importSource, now, actorUserId],
        )) as [unknown, number?];
        deleted.paymentReceipts = Array.isArray(ptRes) && typeof ptRes[1] === 'number' ? ptRes[1] : 0;

        // 7. Recompute products_count on remaining active customers whose products were rolled back
        await manager.query(
          `UPDATE customers c
           SET products_count = (
             SELECT COUNT(*)::int
             FROM customer_products cp
             WHERE cp.organization_id = c.organization_id
               AND cp.customer_id = c.customer_id
               AND cp.is_deleted = FALSE
           )
           WHERE c.organization_id = $1 AND c.is_deleted = FALSE`,
          [organizationId],
        );
      });

      res.json({
        success: true,
        message: `Rolled back batch "${importSource}" successfully.`,
        data: { importSource, deleted },
      });
    } catch (err: unknown) {
      if (err instanceof ApiError) return next(err);
      next(new ApiError('Migration.rollback', err instanceof Error ? err.message : String(err)));
    }
  },
);

export default migrationRouter;
