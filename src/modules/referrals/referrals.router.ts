import { NextFunction, Request, Response, Router } from 'express';
import { dbConfig } from '../../config/db';
import { ApiError } from '../../models/api-error';
import {
  CreateReferralSchema,
  EditCommissionSchema,
  ListReferralsQuerySchema,
  RedeemCommissionSchema,
  UpdateCommissionStatusSchema,
  UpdateReferralSchema,
  UpdateReferralStatusSchema,
} from './referrals.schema';
import { ReferralsService } from './referrals.service';

const router = Router();

const isUuid = (val?: string | null): boolean =>
  Boolean(
    val &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(val).trim()),
  );

function requireOrgId(res: Response, req: Request): string | null {
  const raw =
    res.locals.user?.organizationId || (req.headers['x-organization-id'] as string | undefined);
  if (!isUuid(raw)) {
    res.status(401).json({ success: false, message: 'Organization context is required' });
    return null;
  }
  return String(raw).trim();
}

function getUserId(res: Response): string | null {
  return res.locals.user?.userId || null;
}

router.get('/overview', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const orgId = requireOrgId(res, req);
    if (!orgId) return;
    const rows = (await dbConfig.query(
      `SELECT
         (SELECT COUNT(*)::int FROM referrals WHERE organization_id = $1 AND is_deleted = FALSE) AS total,
         (SELECT COUNT(*)::int FROM referrals WHERE organization_id = $1 AND is_deleted = FALSE AND status = 'Active') AS active,
         (SELECT COUNT(*)::int FROM leads WHERE organization_id = $1 AND is_deleted = FALSE AND source_type = 'referral' AND referral_id IS NOT NULL) AS "referredLeads",
         (SELECT COUNT(*)::int FROM customers WHERE organization_id = $1 AND is_deleted = FALSE AND customer_source_type = 'referral' AND referral_id IS NOT NULL) AS "acquiredCustomers",
         (SELECT COALESCE(SUM(taxable_value), 0)::numeric FROM referral_commissions WHERE organization_id = $1 AND status <> 'Reversed') AS "businessGenerated",
         (SELECT COALESCE(SUM(commission_amount), 0)::numeric FROM referral_commissions WHERE organization_id = $1 AND status = 'Pending') AS "pendingCommission"`,
      [orgId],
    )) as Array<{
      total: number;
      active: number;
      referredLeads: number;
      acquiredCustomers: number;
      businessGenerated: string | number;
      pendingCommission: string | number;
    }>;
    const row = rows[0] ?? {
      total: 0,
      active: 0,
      referredLeads: 0,
      acquiredCustomers: 0,
      businessGenerated: 0,
      pendingCommission: 0,
    };
    res.json({
      success: true,
      data: {
        total: Number(row.total || 0),
        active: Number(row.active || 0),
        referredLeads: Number(row.referredLeads || 0),
        acquiredCustomers: Number(row.acquiredCustomers || 0),
        businessGenerated: Number(row.businessGenerated || 0),
        pendingCommission: Number(row.pendingCommission || 0),
      },
    });
  } catch (err: unknown) {
    if (err instanceof ApiError) return next(err);
    next(new ApiError('Referrals.overview', err instanceof Error ? err.message : String(err)));
  }
});

router.get('/options', async (req: Request, res: Response) => {
  try {
    const orgId = requireOrgId(res, req);
    if (!orgId) return;
    const data = await ReferralsService.listOptions(orgId);
    res.json({ success: true, data });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    res.status(500).json({ success: false, message: msg });
  }
});

router.get('/', async (req: Request, res: Response) => {
  try {
    const orgId = requireOrgId(res, req);
    if (!orgId) return;
    const parsed = ListReferralsQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      res.status(400).json({
        success: false,
        message: 'Invalid referral query parameters',
        errors: parsed.error.flatten().fieldErrors,
      });
      return;
    }
    const data = await ReferralsService.listReferrals(orgId, parsed.data);
    res.json({ success: true, data });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    res.status(500).json({ success: false, message: msg });
  }
});

router.get('/:id', async (req: Request, res: Response) => {
  try {
    const orgId = requireOrgId(res, req);
    if (!orgId) return;
    if (!isUuid(req.params.id)) {
      res.status(400).json({ success: false, message: 'Invalid referral id' });
      return;
    }
    const data = await ReferralsService.getProfilePerformance(orgId, req.params.id);
    res.json({ success: true, data });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    const status = msg.includes('not found') ? 404 : 500;
    res.status(status).json({ success: false, message: msg });
  }
});

router.post('/', async (req: Request, res: Response) => {
  try {
    const orgId = requireOrgId(res, req);
    if (!orgId) return;
    const parsed = CreateReferralSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        success: false,
        message: 'Invalid referral payload',
        errors: parsed.error.flatten().fieldErrors,
      });
      return;
    }
    const created = await ReferralsService.createReferral(orgId, getUserId(res), parsed.data);
    res.status(201).json({ success: true, data: created });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    res.status(400).json({ success: false, message: msg });
  }
});

router.put('/:id', async (req: Request, res: Response) => {
  try {
    const orgId = requireOrgId(res, req);
    if (!orgId) return;
    if (!isUuid(req.params.id)) {
      res.status(400).json({ success: false, message: 'Invalid referral id' });
      return;
    }
    const parsed = UpdateReferralSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        success: false,
        message: 'Invalid referral update payload',
        errors: parsed.error.flatten().fieldErrors,
      });
      return;
    }
    const updated = await ReferralsService.updateReferral(
      orgId,
      getUserId(res),
      req.params.id,
      parsed.data,
    );
    res.json({ success: true, data: updated });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    const status = msg.includes('not found') ? 404 : 400;
    res.status(status).json({ success: false, message: msg });
  }
});

router.patch('/:id/status', async (req: Request, res: Response) => {
  try {
    const orgId = requireOrgId(res, req);
    if (!orgId) return;
    if (!isUuid(req.params.id)) {
      res.status(400).json({ success: false, message: 'Invalid referral id' });
      return;
    }
    const parsed = UpdateReferralStatusSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        success: false,
        message: 'Invalid referral status payload',
        errors: parsed.error.flatten().fieldErrors,
      });
      return;
    }
    const updated = await ReferralsService.updateReferralStatus(
      orgId,
      getUserId(res),
      req.params.id,
      parsed.data.status,
    );
    res.json({ success: true, data: updated });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    const status = msg.includes('not found') ? 404 : 400;
    res.status(status).json({ success: false, message: msg });
  }
});

router.patch('/commissions/:commissionId/status', async (req: Request, res: Response) => {
  try {
    const orgId = requireOrgId(res, req);
    if (!orgId) return;
    if (!isUuid(req.params.commissionId)) {
      res.status(400).json({ success: false, message: 'Invalid commission id' });
      return;
    }
    const parsed = UpdateCommissionStatusSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        success: false,
        message: 'Invalid commission status payload',
        errors: parsed.error.flatten().fieldErrors,
      });
      return;
    }
    const updated = await ReferralsService.updateCommissionStatus(
      orgId,
      getUserId(res),
      req.params.commissionId,
      parsed.data,
    );
    res.json({ success: true, data: updated });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    const status = msg.includes('not found') ? 404 : 400;
    res.status(status).json({ success: false, message: msg });
  }
});

router.post('/:id/redeem', async (req: Request, res: Response) => {
  try {
    const orgId = requireOrgId(res, req);
    if (!orgId) return;
    if (!isUuid(req.params.id)) {
      res.status(400).json({ success: false, message: 'Invalid referral id' });
      return;
    }
    const parsed = RedeemCommissionSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        success: false,
        message: 'Invalid redeem payload',
        errors: parsed.error.flatten().fieldErrors,
      });
      return;
    }
    const payout = await ReferralsService.redeemCommission(
      orgId,
      getUserId(res),
      req.params.id,
      parsed.data,
    );
    res.status(201).json({ success: true, data: payout });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    const status = msg.includes('not found') ? 404 : 400;
    res.status(status).json({ success: false, message: msg });
  }
});

router.patch('/commissions/:commissionId', async (req: Request, res: Response) => {
  try {
    const orgId = requireOrgId(res, req);
    if (!orgId) return;
    if (!isUuid(req.params.commissionId)) {
      res.status(400).json({ success: false, message: 'Invalid commission id' });
      return;
    }
    const parsed = EditCommissionSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        success: false,
        message: 'Invalid commission update payload',
        errors: parsed.error.flatten().fieldErrors,
      });
      return;
    }
    const updated = await ReferralsService.editCommission(
      orgId,
      getUserId(res),
      req.params.commissionId,
      parsed.data,
    );
    res.json({ success: true, data: updated });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    const status = msg.includes('not found') ? 404 : 400;
    res.status(status).json({ success: false, message: msg });
  }
});

export default router;
