import { Router, Response } from 'express';
import { Container } from 'typedi';
import { JwtPayload } from '../../middlewares/auth';
import { adminMiddleware } from '../../middlewares/admin';
import { validate } from '../../middlewares/validation';
import { ApiError } from '../../models/api-error';
import { MasterService } from './master.service';
import { MASTER_RESOURCE_KEYS, MasterResourceKey } from './masters.config';
import { ListMastersQuery, mastersSchemas, schemasForResource } from './masters.schema';

const masterService = Container.get(MasterService);
const mastersRouter = Router();

function currentUser(res: Response): JwtPayload {
  return res.locals.user as JwtPayload;
}

function mountResource(resource: MasterResourceKey): Router {
  const resourceRouter = Router({ mergeParams: true });
  const bodySchemas = schemasForResource(resource);

  resourceRouter.get('/', validate({ query: mastersSchemas.list }), async (req, res, next) => {
    try {
      const { organizationId } = currentUser(res);
      const query = req.query as unknown as ListMastersQuery;
      const result = await masterService.list(resource, organizationId, query);
      res.json(result);
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(new ApiError('Masters.list', error instanceof Error ? error.message : String(error)));
    }
  });

  resourceRouter.get(
    '/:id/audit',
    validate({ params: mastersSchemas.idParams }),
    async (req, res, next) => {
      try {
        const { organizationId } = currentUser(res);
        const result = await masterService.getAudit(resource, organizationId, req.params.id);
        res.json(result);
      } catch (error: unknown) {
        if (error instanceof ApiError) {
          next(error);
          return;
        }
        next(new ApiError('Masters.getAudit', error instanceof Error ? error.message : String(error)));
      }
    },
  );

  resourceRouter.get(
    '/:id',
    validate({ params: mastersSchemas.idParams }),
    async (req, res, next) => {
      try {
        const { organizationId } = currentUser(res);
        const result = await masterService.getById(resource, organizationId, req.params.id);
        res.json(result);
      } catch (error: unknown) {
        if (error instanceof ApiError) {
          next(error);
          return;
        }
        next(new ApiError('Masters.getById', error instanceof Error ? error.message : String(error)));
      }
    },
  );

  resourceRouter.post(
    '/',
    adminMiddleware,
    validate({ body: bodySchemas.create }),
    async (req, res, next) => {
      try {
        const { organizationId, userId } = currentUser(res);
        const result = await masterService.create(resource, organizationId, userId, req.body);
        res.status(201).json(result);
      } catch (error: unknown) {
        if (error instanceof ApiError) {
          next(error);
          return;
        }
        next(new ApiError('Masters.create', error instanceof Error ? error.message : String(error)));
      }
    },
  );

  resourceRouter.put(
    '/:id',
    adminMiddleware,
    validate({ params: mastersSchemas.idParams, body: bodySchemas.update }),
    async (req, res, next) => {
      try {
        const { organizationId, userId } = currentUser(res);
        const result = await masterService.update(
          resource,
          organizationId,
          userId,
          req.params.id,
          req.body,
        );
        res.json(result);
      } catch (error: unknown) {
        if (error instanceof ApiError) {
          next(error);
          return;
        }
        next(new ApiError('Masters.update', error instanceof Error ? error.message : String(error)));
      }
    },
  );

  resourceRouter.delete(
    '/:id',
    adminMiddleware,
    validate({ params: mastersSchemas.idParams }),
    async (req, res, next) => {
      try {
        const { organizationId, userId } = currentUser(res);
        const result = await masterService.softDelete(
          resource,
          organizationId,
          userId,
          req.params.id,
        );
        res.json({ success: result });
      } catch (error: unknown) {
        if (error instanceof ApiError) {
          next(error);
          return;
        }
        next(
          new ApiError('Masters.softDelete', error instanceof Error ? error.message : String(error)),
        );
      }
    },
  );

  return resourceRouter;
}

for (const resource of MASTER_RESOURCE_KEYS) {
  mastersRouter.use(`/${resource}`, mountResource(resource));
}

export default mastersRouter;
