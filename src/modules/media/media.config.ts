/**
 * Registry of entity types that may own media, with per-type upload rules.
 *
 * To let a new module store files (e.g. customer photos, damage images),
 * add one entry here and pass the same `entityType` from the UI. No schema
 * or endpoint changes are needed.
 */
export const IMAGE_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export const DOCUMENT_MIME_TYPES = [...IMAGE_MIME_TYPES, 'application/pdf'] as const;

export type AllowedMimeType = (typeof DOCUMENT_MIME_TYPES)[number];

export interface MediaEntityTypeConfig {
  /** Max files that may be attached to one entity. */
  maxFiles: number;
  /** Max size of a single file in MB (also capped by env MEDIA_MAX_FILE_SIZE_MB). */
  maxSizeMb: number;
  /** Allowed MIME types (checked against the file's actual bytes). */
  mimeTypes: readonly AllowedMimeType[];
}

export const MEDIA_ENTITY_TYPES = {
  product: { maxFiles: 8, maxSizeMb: 10, mimeTypes: IMAGE_MIME_TYPES },
  customer_document: { maxFiles: 10, maxSizeMb: 10, mimeTypes: DOCUMENT_MIME_TYPES },
  sales_invoice_attachment: { maxFiles: 5, maxSizeMb: 10, mimeTypes: DOCUMENT_MIME_TYPES },
  purchase_invoice_attachment: { maxFiles: 5, maxSizeMb: 10, mimeTypes: DOCUMENT_MIME_TYPES },
  customer_product_attachment: { maxFiles: 5, maxSizeMb: 10, mimeTypes: DOCUMENT_MIME_TYPES },
  staff_document: { maxFiles: 10, maxSizeMb: 10, mimeTypes: DOCUMENT_MIME_TYPES },
  supplier_document: { maxFiles: 10, maxSizeMb: 10, mimeTypes: DOCUMENT_MIME_TYPES },
  expense_receipt: { maxFiles: 5, maxSizeMb: 10, mimeTypes: DOCUMENT_MIME_TYPES },
  service_bill_scan: { maxFiles: 5, maxSizeMb: 10, mimeTypes: DOCUMENT_MIME_TYPES },
  service_request_start: { maxFiles: 5, maxSizeMb: 10, mimeTypes: IMAGE_MIME_TYPES },
  service_request_complete: { maxFiles: 5, maxSizeMb: 10, mimeTypes: IMAGE_MIME_TYPES },
  support_ticket: { maxFiles: 3, maxSizeMb: 10, mimeTypes: IMAGE_MIME_TYPES },
} as const satisfies Record<string, MediaEntityTypeConfig>;

export type MediaEntityType = keyof typeof MEDIA_ENTITY_TYPES;

export const MEDIA_ENTITY_TYPE_KEYS = Object.keys(MEDIA_ENTITY_TYPES) as [
  MediaEntityType,
  ...MediaEntityType[],
];

export function getEntityTypeConfig(entityType: MediaEntityType): MediaEntityTypeConfig {
  return MEDIA_ENTITY_TYPES[entityType];
}

/** Hard cap on files in one upload request, across all entity types. */
export const MEDIA_MAX_FILES_PER_REQUEST = Math.max(
  ...Object.values(MEDIA_ENTITY_TYPES).map((c) => c.maxFiles),
);

/** Uploads not attached to an entity within this window are purged. */
export const MEDIA_ORPHAN_TTL_HOURS = 24;
export const MEDIA_ORPHAN_SWEEP_INTERVAL_MS = 60 * 60 * 1000;

/** Object keys are immutable (uuid), so browsers/CDN may cache forever. */
export const MEDIA_CACHE_CONTROL = 'public, max-age=31536000, immutable';
