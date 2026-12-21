import { Router, Response } from 'express';
import { JwtPayload } from '../../middlewares/auth';
import { resolveUserPermissions } from '../../middlewares/permission';
import { validate } from '../../middlewares/validation';
import { ApiError } from '../../models/api-error';
import { GlobalSearchQuery, globalSearchQuerySchema } from './global-search.schema';
import { GlobalSearchService } from './global-search.service';

const globalSearchRouter = Router();

globalSearchRouter.get(
  '/',
  validate({ query: globalSearchQuerySchema }),
  async (req, res: Response, next) => {
    try {
      const user = res.locals.user as JwtPayload;
      const resolved = await resolveUserPermissions(res, user);
      if (!resolved) {
        res.status(403).json({
          success: false,
          message: 'Forbidden: no active security role assigned',
        });
        return;
      }

      const { q, category, limit, offset, sort } = req.query as unknown as GlobalSearchQuery;
      const data = await GlobalSearchService.search(
        user.organizationId,
        q,
        category,
        resolved,
        { limit, offset, sort },
      );
      res.json({ success: true, data });
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(new ApiError('GlobalSearch.search', error instanceof Error ? error.message : String(error)));
    }
  },
);

export default globalSearchRouter;
