import { NextFunction, Request, Response, Router } from 'express';
import { Container } from 'typedi';
import { ApiError } from '../../models/api-error';
import { DocumentShareService } from './document-share.service';

const service = Container.get(DocumentShareService);
const publicDocumentsRouter = Router();

publicDocumentsRouter.get(
  '/documents/:token',
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { buffer, cacheHit, filename } = await service.resolvePublicPdf(req.params.token);
      const isDownload = req.query.download === '1' || req.query.download === 'true';
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader(
        'Content-Disposition',
        `${isDownload ? 'attachment' : 'inline'}; filename="${filename}"`,
      );
      res.setHeader('X-PDF-Cache', cacheHit ? 'HIT' : 'MISS');
      res.send(buffer);
    } catch (error) {
      next(error instanceof ApiError ? error : new ApiError('PublicDocument.get', String(error)));
    }
  },
);

export default publicDocumentsRouter;
