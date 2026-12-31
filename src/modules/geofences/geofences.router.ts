import { Router, Response } from 'express';
import { Container } from 'typedi';
import { JwtPayload } from '../../middlewares/auth';
import { requirePermission } from '../../middlewares/permission';
import { validate } from '../../middlewares/validation';
import { ApiError } from '../../models/api-error';
import { geofenceSchemas } from './geofences.schema';
import { GeofencesService } from './geofences.service';

const geofencesRouter = Router();
const geofencesService = Container.get(GeofencesService);

function currentUser(res: Response): JwtPayload {
  return res.locals.user as JwtPayload;
}

function wrapError(scope: string, err: unknown): ApiError {
  if (err instanceof ApiError) return err;
  return new ApiError(scope, err instanceof Error ? err.message : String(err));
}

geofencesRouter.get('/', async (req, res, next) => {
  try {
    const { organizationId } = currentUser(res);
    const search = typeof req.query.search === 'string' ? req.query.search : undefined;
    const data = await geofencesService.list(organizationId, search);
    res.json({ success: true, data });
  } catch (err) {
    next(wrapError('Geofences.list', err));
  }
});

geofencesRouter.get('/options', async (_req, res, next) => {
  try {
    const { organizationId } = currentUser(res);
    const data = await geofencesService.listOptions(organizationId);
    res.json({ success: true, data });
  } catch (err) {
    next(wrapError('Geofences.options', err));
  }
});

geofencesRouter.post(
  '/',
  requirePermission('masters:create', 'masters:edit', 'staff:create', 'staff:edit'),
  validate({ body: geofenceSchemas.create }),
  async (req, res, next) => {
    try {
      const { organizationId, userId } = currentUser(res);
      const data = await geofencesService.create(organizationId, req.body, userId);
      res.status(201).json({ success: true, data });
    } catch (err) {
      next(wrapError('Geofences.create', err));
    }
  },
);

geofencesRouter.put(
  '/:id',
  requirePermission('masters:edit', 'staff:edit'),
  validate({ params: geofenceSchemas.idParams, body: geofenceSchemas.update }),
  async (req, res, next) => {
    try {
      const { organizationId, userId } = currentUser(res);
      const data = await geofencesService.update(
        organizationId,
        String(req.params.id),
        req.body,
        userId,
      );
      res.json({ success: true, data });
    } catch (err) {
      next(wrapError('Geofences.update', err));
    }
  },
);

geofencesRouter.delete(
  '/:id',
  requirePermission('masters:delete', 'masters:edit', 'staff:edit'),
  validate({ params: geofenceSchemas.idParams }),
  async (req, res, next) => {
    try {
      const { organizationId, userId } = currentUser(res);
      const data = await geofencesService.softDelete(organizationId, String(req.params.id), userId);
      res.json({ success: true, data });
    } catch (err) {
      next(wrapError('Geofences.delete', err));
    }
  },
);

export default geofencesRouter;
