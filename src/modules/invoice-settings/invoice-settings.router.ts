import { NextFunction, Request, Response, Router } from 'express';
import { Container } from 'typedi';
import { adminMiddleware } from '../../middlewares/admin';
import { JwtPayload } from '../../middlewares/auth';
import { validate } from '../../middlewares/validation';
import { ApiError } from '../../models/api-error';
import { InvoiceSettingsController } from './invoice-settings.controller';
import { InvoiceBrandingUpdateInput, invoiceSettingsSchemas } from './invoice-settings.schema';

const controller = Container.get(InvoiceSettingsController);
const invoiceSettingsRouter = Router();

function currentUser(res: Response): JwtPayload {
  return res.locals.user as JwtPayload;
}

function forward(scope: string, error: unknown, next: NextFunction): void {
  if (error instanceof ApiError) {
    next(error);
    return;
  }
  next(new ApiError(scope, error instanceof Error ? error.message : String(error)));
}

invoiceSettingsRouter.get('/invoice-branding', async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const user = currentUser(res);
    const result = await controller.getInvoiceBranding(user.organizationId);
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.json(result);
  } catch (error) {
    forward('InvoiceSettings.getBranding', error, next);
  }
});

invoiceSettingsRouter.put(
  '/invoice-branding',
  adminMiddleware,
  validate({ body: invoiceSettingsSchemas.update }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const user = currentUser(res);
      const result = await controller.updateInvoiceBranding(
        req.body as InvoiceBrandingUpdateInput,
        user.organizationId,
      );
      res.json(result);
    } catch (error) {
      forward('InvoiceSettings.updateBranding', error, next);
    }
  },
);

export default invoiceSettingsRouter;
