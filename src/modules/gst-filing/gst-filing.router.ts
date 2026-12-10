import { Router, Response } from 'express';
import { JwtPayload } from '../../middlewares/auth';
import { validate } from '../../middlewares/validation';
import { ApiError } from '../../models/api-error';
import {
  CreateGstBundleInput,
  createGstBundleSchema,
  GstBundlesQuery,
  gstBundlesQuerySchema,
  gstBundleIdParamsSchema,
  GstExportQuery,
  gstExportQuerySchema,
  GstInvoicesQuery,
  gstInvoicesQuerySchema,
  UpdateGstBundleInput,
  updateGstBundleSchema,
  updateGstSettingsSchema,
} from './gst-filing.schema';
import { GstFilingService } from './gst-filing.service';

const gstFilingRouter = Router();

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function currentUser(res: Response): JwtPayload {
  return res.locals.user as JwtPayload;
}

function wrapError(scope: string, error: unknown): ApiError {
  return new ApiError(scope, error instanceof Error ? error.message : String(error));
}

gstFilingRouter.get(
  '/invoices',
  validate({ query: gstInvoicesQuerySchema }),
  async (req, res, next) => {
    try {
      const { organizationId } = currentUser(res);
      const data = await GstFilingService.listInvoices(
        organizationId,
        req.query as unknown as GstInvoicesQuery,
      );
      res.json({ success: true, data });
    } catch (error: unknown) {
      next(error instanceof ApiError ? error : wrapError('GstFiling.invoices', error));
    }
  },
);

gstFilingRouter.get(
  '/export',
  validate({ query: gstExportQuerySchema }),
  async (req, res, next) => {
    try {
      const { organizationId } = currentUser(res);
      const { filename, csv } = await GstFilingService.exportCsv(
        organizationId,
        req.query as unknown as GstExportQuery,
      );
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.send(csv);
    } catch (error: unknown) {
      next(error instanceof ApiError ? error : wrapError('GstFiling.export', error));
    }
  },
);

gstFilingRouter.get(
  '/bundles',
  validate({ query: gstBundlesQuerySchema }),
  async (req, res, next) => {
    try {
      const { organizationId } = currentUser(res);
      const data = await GstFilingService.listBundles(
        organizationId,
        req.query as unknown as GstBundlesQuery,
      );
      res.json({ success: true, data });
    } catch (error: unknown) {
      next(error instanceof ApiError ? error : wrapError('GstFiling.bundles', error));
    }
  },
);

gstFilingRouter.get(
  '/bundles/:bundleId',
  validate({ params: gstBundleIdParamsSchema }),
  async (req, res, next) => {
    try {
      const { organizationId } = currentUser(res);
      const { bundleId } = req.params as unknown as { bundleId: string };
      const data = await GstFilingService.getBundleDetail(organizationId, bundleId);
      res.json({ success: true, data });
    } catch (error: unknown) {
      next(error instanceof ApiError ? error : wrapError('GstFiling.bundleDetail', error));
    }
  },
);

gstFilingRouter.post(
  '/bundles',
  validate({ body: createGstBundleSchema }),
  async (req, res, next) => {
    try {
      const { organizationId, userId } = currentUser(res);
      const actorId = userId && UUID_REGEX.test(userId) ? userId : null;
      const data = await GstFilingService.createBundle(
        organizationId,
        actorId,
        req.body as CreateGstBundleInput,
      );
      res.status(201).json({ success: true, data });
    } catch (error: unknown) {
      next(error instanceof ApiError ? error : wrapError('GstFiling.createBundle', error));
    }
  },
);

gstFilingRouter.patch(
  '/bundles/:bundleId',
  validate({ params: gstBundleIdParamsSchema, body: updateGstBundleSchema }),
  async (req, res, next) => {
    try {
      const { organizationId, userId } = currentUser(res);
      const { bundleId } = req.params as unknown as { bundleId: string };
      const actorId = userId && UUID_REGEX.test(userId) ? userId : null;
      const data = await GstFilingService.updateBundle(
        organizationId,
        bundleId,
        actorId,
        req.body as UpdateGstBundleInput,
      );
      res.json({ success: true, data });
    } catch (error: unknown) {
      next(error instanceof ApiError ? error : wrapError('GstFiling.updateBundle', error));
    }
  },
);

gstFilingRouter.delete(
  '/bundles/:bundleId',
  validate({ params: gstBundleIdParamsSchema }),
  async (req, res, next) => {
    try {
      const { organizationId, userId } = currentUser(res);
      const { bundleId } = req.params as unknown as { bundleId: string };
      const actorId = userId && UUID_REGEX.test(userId) ? userId : null;
      await GstFilingService.deleteBundle(organizationId, bundleId, actorId);
      res.json({ success: true, data: { deleted: true } });
    } catch (error: unknown) {
      next(error instanceof ApiError ? error : wrapError('GstFiling.deleteBundle', error));
    }
  },
);

gstFilingRouter.patch(
  '/settings',
  validate({ body: updateGstSettingsSchema }),
  async (req, res, next) => {
    try {
      const { organizationId } = currentUser(res);
      const { gstStartDate } = req.body as { gstStartDate: number | null };
      const data = await GstFilingService.updateGstSettings(organizationId, gstStartDate);
      res.json({ success: true, data });
    } catch (error: unknown) {
      next(error instanceof ApiError ? error : wrapError('GstFiling.settings', error));
    }
  },
);

export default gstFilingRouter;
