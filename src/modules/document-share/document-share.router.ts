import { NextFunction, Request, Response, Router } from 'express';
import { Container } from 'typedi';
import { JwtPayload } from '../../middlewares/auth';
import { validate } from '../../middlewares/validation';
import { ApiError } from '../../models/api-error';
import { SnapshotDocumentType } from '../../models/entities/document-snapshot';
import { CreateDocumentShareInput, documentShareSchemas } from './document-share.schema';
import { DocumentShareService } from './document-share.service';

const service = Container.get(DocumentShareService);
const documentShareRouter = Router();

documentShareRouter.post(
  '/share',
  validate({ body: documentShareSchemas.create }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const user = res.locals.user as JwtPayload;
      const input = req.body as CreateDocumentShareInput;
      const created = await service.createShareLink(user.organizationId, user.userId || null, input);
      const baseUrl = `${req.protocol}://${req.get('host')}`;
      const publicUrl = `${baseUrl}/api/public/documents/${created.token}`;
      res.status(201).json({
        success: true,
        data: {
          ...created,
          publicUrl,
        },
      });
    } catch (error) {
      next(error instanceof ApiError ? error : new ApiError('DocumentShare.create', String(error)));
    }
  },
);

documentShareRouter.get(
  '/share/:documentType/:documentId',
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const user = res.locals.user as JwtPayload;
      const { documentType, documentId } = req.params as {
        documentType: SnapshotDocumentType;
        documentId: string;
      };
      const data = await service.listShareLinks(user.organizationId, documentType, documentId);
      res.json({ success: true, data });
    } catch (error) {
      next(error instanceof ApiError ? error : new ApiError('DocumentShare.list', String(error)));
    }
  },
);

documentShareRouter.delete(
  '/share/:tokenId',
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const user = res.locals.user as JwtPayload;
      await service.revokeShareLink(user.organizationId, req.params.tokenId);
      res.json({ success: true });
    } catch (error) {
      next(error instanceof ApiError ? error : new ApiError('DocumentShare.revoke', String(error)));
    }
  },
);

export default documentShareRouter;
