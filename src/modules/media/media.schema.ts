import { z } from 'zod';
import { MEDIA_ENTITY_TYPE_KEYS, MEDIA_ENTITY_TYPES, MediaEntityType } from './media.config';

const MAX_ATTACH_IDS = Math.max(...Object.values(MEDIA_ENTITY_TYPES).map((c) => c.maxFiles));

const entityTypeSchema = z.enum(MEDIA_ENTITY_TYPE_KEYS);

const optionalUuid = z.preprocess(
  (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
  z.string().uuid().optional(),
);

export const mediaSchemas = {
  /** Multipart text fields of POST /api/media (files are handled by multer). */
  upload: z
    .object({
      entityType: entityTypeSchema,
      entityId: optionalUuid,
      category: z.string().trim().max(100).optional(),
    })
    .strict(),
  list: z
    .object({
      entityType: entityTypeSchema,
      entityId: z.string().uuid(),
    })
    .strict(),
  attach: z
    .object({
      entityType: entityTypeSchema,
      entityId: z.string().uuid(),
      mediaIds: z
        .array(z.string().uuid())
        .max(MAX_ATTACH_IDS)
        .refine((ids) => new Set(ids).size === ids.length, 'mediaIds must be unique'),
    })
    .strict(),
  idParams: z.object({ id: z.string().uuid() }).strict(),
};

export type UploadMediaFields = z.infer<typeof mediaSchemas.upload>;
export type ListMediaQuery = z.infer<typeof mediaSchemas.list>;

/** Body of PUT /api/media/attach. Order of `mediaIds` is the display order; the first is primary. */
export interface AttachMediaInput {
  entityType: MediaEntityType;
  entityId: string;
  mediaIds: string[];
}

/** Public shape of a stored media item. */
export interface MediaAssetDto {
  mediaId: string;
  entityType: string;
  /** Null while the upload is pending (not yet attached to a saved record). */
  entityId: string | null;
  /** Absolute public URL of the file. */
  url: string;
  contentType: string;
  sizeBytes: number;
  originalName: string | null;
  category?: string | null;
  sortOrder: number;
  isPrimary: boolean;
  createdDate: number;
  createdByName?: string | null;
}

/** Compact image reference embedded in other records (e.g. ProductRecord.images). */
export interface MediaRef {
  mediaId: string;
  url: string;
  isPrimary: boolean;
  sortOrder: number;
}

export interface MediaListResponse {
  success: true;
  data: MediaAssetDto[];
}

export interface MediaDeleteResponse {
  success: true;
  data: { mediaId: string };
}

/** Minimal file shape the service needs (decoupled from multer's type). */
export interface IncomingFile {
  buffer: Buffer;
  size: number;
  mimetype: string;
  originalname: string;
}
