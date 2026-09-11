import { Router, Response } from 'express';
import { Container } from 'typedi';
import { JwtPayload } from '../../middlewares/auth';
import { adminMiddleware } from '../../middlewares/admin';
import { validate } from '../../middlewares/validation';
import { ApiError } from '../../models/api-error';
import { MastersController } from './masters.controller';
import { MASTER_RESOURCE_KEYS, MasterResourceKey } from './masters.config';
import { ListMastersQuery, mastersSchemas, schemasForResource } from './masters.schema';

const mastersController = Container.get(MastersController);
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
      const result = await mastersController.list(
        resource,
        query.page,
        query.limit,
        query.search,
        query.isActive,
        organizationId,
      );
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
        const result = await mastersController.getAudit(resource, req.params.id, organizationId);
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
        const result = await mastersController.getById(resource, req.params.id, organizationId);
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
        const result = await mastersController.create(resource, req.body, organizationId, userId);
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
        const result = await mastersController.update(
          resource,
          req.params.id,
          req.body,
          organizationId,
          userId,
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
        const result = await mastersController.softDelete(
          resource,
          req.params.id,
          organizationId,
          userId,
        );
        res.json(result);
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
