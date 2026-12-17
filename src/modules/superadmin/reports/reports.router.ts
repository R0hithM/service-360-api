import { Router } from 'express';
import { Container } from 'typedi';
import { requireSuperAdmin, SuperAdminContext } from '../superadmin.middleware';
import { SuperAdminReportsService } from './reports.service';

const reportsRouter = Router();
const service = Container.get(SuperAdminReportsService);

reportsRouter.get('/:type/export', requireSuperAdmin, async (req, res, next) => {
  try {
    const sa = res.locals.superAdmin as SuperAdminContext;
    const fromTs = req.query.fromTs ? Number(req.query.fromTs) : undefined;
    const toTs = req.query.toTs ? Number(req.query.toTs) : undefined;
    const { filename, csv } = await service.generateCsvReport(
      req.params.type,
      sa.superAdminId,
      fromTs,
      toTs,
      req.ip,
    );
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(csv);
  } catch (err) {
    next(err);
  }
});

export default reportsRouter;
