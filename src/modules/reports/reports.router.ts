import { Router, Response } from 'express';
import { JwtPayload } from '../../middlewares/auth';
import { requirePermission } from '../../middlewares/permission';
import { validate } from '../../middlewares/validation';
import { ApiError } from '../../models/api-error';
import { ReportKey, ReportQueryParams, reportsSchemas } from './reports.schema';
import { ReportsService } from './reports.service';

const reportsRouter = Router();

function currentUser(res: Response): JwtPayload {
  return res.locals.user as JwtPayload;
}

function wrapError(scope: string, error: unknown): ApiError {
  return new ApiError(scope, error instanceof Error ? error.message : String(error));
}

// GET /api/reports/catalog — returns metadata for all 18 ERP reports across 5 categories.
reportsRouter.get('/catalog', (_req, res) => {
  res.json({ success: true, data: ReportsService.getCatalog() });
});

// GET /api/reports/:reportKey/export — streams RFC-4180 CSV for the filtered report.
reportsRouter.get(
  '/:reportKey/export',
  requirePermission('reports:export'),
  validate({ params: reportsSchemas.params, query: reportsSchemas.query }),
  async (req, res, next) => {
    try {
      const { organizationId } = currentUser(res);
      const { reportKey } = req.params as unknown as { reportKey: ReportKey };
      const query = req.query as unknown as ReportQueryParams;
      const { filename, csv } = await ReportsService.exportCsv(organizationId, reportKey, query);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.send(csv);
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('Reports.export', error));
    }
  },
);

// GET /api/reports/:reportKey — executes a parameterized, tenant-scoped report query.
reportsRouter.get(
  '/:reportKey',
  validate({ params: reportsSchemas.params, query: reportsSchemas.query }),
  async (req, res, next) => {
    try {
      const { organizationId } = currentUser(res);
      const { reportKey } = req.params as unknown as { reportKey: ReportKey };
      const query = req.query as unknown as ReportQueryParams;
      const data = await ReportsService.runReport(organizationId, reportKey, query);
      res.json({ success: true, data });
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('Reports.run', error));
    }
  },
);

export default reportsRouter;
