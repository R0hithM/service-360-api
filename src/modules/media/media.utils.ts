import { randomUUID } from 'crypto';
import { AllowedMimeType } from './media.config';

const EXTENSION_BY_MIME: Record<AllowedMimeType, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
};

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/**
 * Detects the real image type from the file's magic bytes. The client-supplied
 * MIME type and filename are never trusted on their own.
 */
export function detectImageMime(buffer: Buffer): AllowedMimeType | null {
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg';
  }
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(PNG_SIGNATURE)) {
    return 'image/png';
  }
  if (
    buffer.length >= 12 &&
    buffer.toString('ascii', 0, 4) === 'RIFF' &&
    buffer.toString('ascii', 8, 12) === 'WEBP'
  ) {
    return 'image/webp';
  }
  if (buffer.length >= 5 && buffer.subarray(0, 5).toString('ascii') === '%PDF-') {
    return 'application/pdf';
  }
  return null;
}

export const detectFileMime = detectImageMime;

export function extensionForMime(mime: AllowedMimeType): string {
  return EXTENSION_BY_MIME[mime];
}

/**
 * Builds an unguessable, tenant-scoped object key. The user's filename is
 * never part of the key (avoids path traversal, collisions and PII leakage).
 *
 *   {organizationId}/{entityType}/{yyyy}/{mm}/{uuid}.{ext}
 */
export function buildStorageKey(params: {
  organizationId: string;
  entityType: string;
  mime: AllowedMimeType;
  now?: Date;
  id?: string;
}): string {
  const now = params.now ?? new Date();
  const yyyy = String(now.getUTCFullYear());
  const mm = String(now.getUTCMonth() + 1).padStart(2, '0');
  const id = params.id ?? randomUUID();
  return `${params.organizationId}/${params.entityType}/${yyyy}/${mm}/${id}.${extensionForMime(params.mime)}`;
}

/** Reduces a client filename to something safe to store for display only. */
export function sanitizeOriginalName(name: string | undefined | null): string | null {
  if (!name) return null;
  const base = name.split(/[\\/]/).pop() ?? '';
  // eslint-disable-next-line no-control-regex
  const cleaned = base.replace(/[\u0000-\u001f\u007f]/g, '').trim();
  return cleaned ? cleaned.slice(0, 255) : null;
}
