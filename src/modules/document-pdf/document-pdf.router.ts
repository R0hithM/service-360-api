import { NextFunction, Request, Response, Router } from 'express';
import { Container } from 'typedi';
import { JwtPayload } from '../../middlewares/auth';
import { validate } from '../../middlewares/validation';
import { ApiError } from '../../models/api-error';
import { documentPdfSchemas, GenerateDocumentPdfInput } from './document-pdf.schema';
import { DocumentPdfService } from './document-pdf.service';

const service = Container.get(DocumentPdfService);
const documentPdfRouter = Router();

documentPdfRouter.post(
  '/pdf',
  validate({ body: documentPdfSchemas.generate }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const user = res.locals.user as JwtPayload;
      const input = req.body as GenerateDocumentPdfInput;
      const { buffer, cacheHit } = await service.generateOrGetCachedPdf(user.organizationId, input);
      const safeName = (input.filename || `${input.documentType}-${input.documentId}.pdf`).replace(
        /[^a-zA-Z0-9._-]/g,
        '_',
      );
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
      res.setHeader('X-PDF-Cache', cacheHit ? 'HIT' : 'MISS');
      res.send(buffer);
    } catch (error) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(new ApiError('DocumentPdf.generate', error instanceof Error ? error.message : String(error)));
    }
  },
);

export default documentPdfRouter;
