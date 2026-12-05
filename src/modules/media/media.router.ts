import { NextFunction, Request, Response, Router } from 'express';
import multer from 'multer';
import { Container } from 'typedi';
import { env } from '../../config/env';
import { JwtPayload } from '../../middlewares/auth';
import { validate } from '../../middlewares/validation';
import { ApiError } from '../../models/api-error';
import { MEDIA_MAX_FILES_PER_REQUEST, MediaEntityType } from './media.config';
import { MediaController } from './media.controller';
import { AttachMediaInput, ListMediaQuery, UploadMediaFields, mediaSchemas } from './media.schema';

const controller = Container.get(MediaController);
const mediaRouter = Router();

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

/**
 * Files are buffered in memory (bounded by the limits below) and streamed to
 * R2 by the service; nothing touches the container's disk. Per-entity-type
 * limits are enforced again in MediaService.
 */
const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: Math.floor(env.MEDIA_MAX_FILE_SIZE_MB * 1024 * 1024),
    files: MEDIA_MAX_FILES_PER_REQUEST,
    fields: 10,
    fieldSize: 1024,
  },
}).array('files', MEDIA_MAX_FILES_PER_REQUEST);

const MULTER_MESSAGES: Partial<Record<multer.ErrorCode, string>> = {
  LIMIT_FILE_SIZE: `A file is larger than ${env.MEDIA_MAX_FILE_SIZE_MB} MB.`,
  LIMIT_FILE_COUNT: `You can upload at most ${MEDIA_MAX_FILES_PER_REQUEST} files at once.`,
  LIMIT_UNEXPECTED_FILE: 'Files must be sent in the "files" field.',
};

function parseMultipart(req: Request, res: Response, next: NextFunction): void {
  if (!req.is('multipart/form-data')) {
    next(new ApiError('Media.upload', 'Content-Type must be multipart/form-data.'));
    return;
  }
  upload(req, res, (error: unknown) => {
    if (!error) {
      next();
      return;
    }
    if (error instanceof multer.MulterError) {
      next(new ApiError('Media.upload', MULTER_MESSAGES[error.code] ?? error.message));
      return;
    }
    forward('Media.upload', error, next);
  });
}

mediaRouter.post(
  '/',
  parseMultipart,
  validate({ body: mediaSchemas.upload }),
  async (req, res, next) => {
    try {
      const { organizationId, userId } = currentUser(res);
      const fields = req.body as UploadMediaFields;
      const result = await controller.upload(
        fields.entityType,
        (req.files as Express.Multer.File[]) ?? [],
        fields.entityId,
        fields.category,
        organizationId,
        userId,
      );
      res.status(201).json(result);
    } catch (error: unknown) {
      forward('Media.upload', error, next);
    }
  },
);

mediaRouter.get('/', validate({ query: mediaSchemas.list }), async (req, res, next) => {
  try {
    const { organizationId } = currentUser(res);
    const query = req.query as unknown as ListMediaQuery;
    res.json(
      await controller.list(query.entityType as MediaEntityType, query.entityId, organizationId),
    );
  } catch (error: unknown) {
    forward('Media.list', error, next);
  }
});

mediaRouter.put('/attach', validate({ body: mediaSchemas.attach }), async (req, res, next) => {
  try {
    const { organizationId } = currentUser(res);
    res.json(await controller.attach(req.body as AttachMediaInput, organizationId));
  } catch (error: unknown) {
    forward('Media.attach', error, next);
  }
});

mediaRouter.delete('/:id', validate({ params: mediaSchemas.idParams }), async (req, res, next) => {
  try {
    const { organizationId } = currentUser(res);
    res.json(await controller.remove(req.params.id, organizationId));
  } catch (error: unknown) {
    forward('Media.delete', error, next);
  }
});

export default mediaRouter;
