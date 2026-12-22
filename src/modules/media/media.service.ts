import { Service } from 'typedi';
import { dbConfig } from '../../config/db';
import { env } from '../../config/env';
import { ApiError } from '../../models/api-error';
import { MediaAsset } from '../../models/entities/media-asset';
import { logger } from '../../utils/logger';
import { unixSeconds } from '../../utils/unix-time';
import {
  MEDIA_CACHE_CONTROL,
  MEDIA_ORPHAN_TTL_HOURS,
  MediaEntityType,
  getEntityTypeConfig,
} from './media.config';
import { MediaRepository } from './media.repository';
import { OrganizationUsageLimitsService } from '../superadmin/usage/usage-limits.service';
import { AttachMediaInput, IncomingFile, MediaAssetDto, MediaRef } from './media.schema';
import { buildStorageKey, detectImageMime, sanitizeOriginalName } from './media.utils';
import { R2StorageProvider } from './storage/r2.storage';
import { StorageProvider } from './storage/storage.provider';

export function toMediaAssetDto(row: MediaAsset, createdByName?: string | null): MediaAssetDto {
  return {
    mediaId: row.mediaId,
    entityType: row.entityType,
    entityId: row.entityId,
    url: row.url,
    contentType: row.contentType,
    sizeBytes: Number(row.sizeBytes) || 0,
    originalName: row.originalName,
    category: row.category ?? null,
    sortOrder: row.sortOrder,
    isPrimary: row.isPrimary,
    createdDate: row.createdDate,
    createdByName: createdByName ?? null,
  };
}

function toMediaRef(row: MediaAsset): MediaRef {
  return { mediaId: row.mediaId, url: row.url, isPrimary: row.isPrimary, sortOrder: row.sortOrder };
}

/** Effective per-file size limit in bytes for an entity type. */
export function maxFileBytes(entityType: MediaEntityType): number {
  const mb = Math.min(getEntityTypeConfig(entityType).maxSizeMb, env.MEDIA_MAX_FILE_SIZE_MB);
  return Math.floor(mb * 1024 * 1024);
}

/**
 * Checks a single file against the entity type's rules and returns its real
 * MIME type (from the file bytes). Throws ApiError on any violation.
 */
export function validateFile(entityType: MediaEntityType, file: IncomingFile): string {
  const config = getEntityTypeConfig(entityType);
  const label = sanitizeOriginalName(file.originalname) ?? 'file';
  if (!file.buffer || file.size === 0) {
    throw new ApiError('Media.invalidFile', `"${label}" is empty.`);
  }
  const limit = maxFileBytes(entityType);
  if (file.size > limit) {
    throw new ApiError(
      'Media.fileTooLarge',
      `"${label}" is larger than ${Math.round(limit / (1024 * 1024))} MB.`,
    );
  }
  const detected = detectImageMime(file.buffer);
  if (!detected || !config.mimeTypes.includes(detected)) {
    const allowedLabel = config.mimeTypes.includes('application/pdf' as never)
      ? 'JPG, PNG, WEBP, PDF'
      : 'JPG, PNG, WEBP';
    throw new ApiError(
      'Media.unsupportedType',
      `"${label}" is not a supported file. Allowed: ${allowedLabel}.`,
    );
  }
  return detected;
}

@Service()
export class MediaService {
  private readonly storage: StorageProvider;

  constructor(
    private readonly mediaRepository: MediaRepository,
    storage: R2StorageProvider,
  ) {
    this.storage = storage;
  }

  /**
   * Validates, stores and records uploaded files. Without `entityId` the rows
   * are pending until {@link attach} links them; with `entityId` they are
   * appended to that entity right away.
   */
  async upload(params: {
    organizationId: string;
    userId: string;
    entityType: MediaEntityType;
    entityId?: string;
    category?: string;
    files: IncomingFile[];
  }): Promise<MediaAssetDto[]> {
    const { organizationId, userId, entityType, entityId, category, files } = params;
    const config = getEntityTypeConfig(entityType);

    if (files.length === 0) {
      throw new ApiError('Media.upload', 'No files were uploaded. Send them in the "files" field.');
    }
    if (files.length > config.maxFiles) {
      throw new ApiError('Media.tooManyFiles', `You can upload at most ${config.maxFiles} files.`);
    }

    // Validate everything before touching storage so a bad file fails fast.
    const mimes = files.map((file) => validateFile(entityType, file));
    const totalIncomingBytes = files.reduce((sum, f) => sum + Number(f.size || f.buffer?.length || 0), 0);
    await OrganizationUsageLimitsService.assertWithinLimit(
      organizationId,
      'file_storage',
      totalIncomingBytes,
    );

    let startOrder = 0;
    if (entityId) {
      if (!(await this.mediaRepository.ownerExists(entityType, entityId, organizationId))) {
        throw new ApiError('Media.upload', `The ${entityType} was not found.`);
      }
      const existing = await this.mediaRepository.countByEntity(organizationId, entityType, entityId);
      if (existing + files.length > config.maxFiles) {
        throw new ApiError(
          'Media.tooManyFiles',
          `A ${entityType} can have at most ${config.maxFiles} files (it already has ${existing}).`,
        );
      }
      startOrder = existing;
    }

    const saved: MediaAssetDto[] = [];
    for (let i = 0; i < files.length; i += 1) {
      const file = files[i];
      const mime = mimes[i] as (typeof config.mimeTypes)[number];
      const key = buildStorageKey({ organizationId, entityType, mime });

      await this.storage.putObject({
        key,
        body: file.buffer,
        contentType: mime,
        cacheControl: MEDIA_CACHE_CONTROL,
      });

      try {
        const now = unixSeconds();
        const row = await this.mediaRepository.insert({
          organizationId,
          entityType,
          entityId: entityId ?? null,
          storageKey: key,
          url: this.storage.getPublicUrl(key),
          contentType: mime,
          sizeBytes: file.size,
          originalName: sanitizeOriginalName(file.originalname),
          category: category?.trim() ? category.trim().slice(0, 100) : null,
          sortOrder: startOrder + i,
          isPrimary: Boolean(entityId) && startOrder + i === 0,
          isDeleted: false,
          createdBy: userId || null,
          createdDate: now,
          updatedDate: now,
        });
        saved.push(toMediaAssetDto(row));
      } catch (error) {
        // Keep storage and DB consistent: drop the object we just wrote.
        await this.safeDeleteObjects([key]);
        throw error;
      }
    }
    return saved;
  }

  async list(
    organizationId: string,
    entityType: MediaEntityType,
    entityId: string,
  ): Promise<MediaAssetDto[]> {
    const rows = await this.mediaRepository.findByEntity(organizationId, entityType, entityId);
    if (rows.length === 0) return [];
    const userIds = [...new Set(rows.map((r) => r.createdBy).filter((id): id is string => Boolean(id)))];
    const userNames = new Map<string, string>();
    if (userIds.length > 0) {
      try {
        const users = (await dbConfig.query(
          `SELECT user_id AS id, full_name AS name FROM users WHERE organization_id = $1 AND user_id = ANY($2::uuid[])`,
          [organizationId, userIds],
        )) as Array<{ id: string; name: string }>;
        for (const u of users) userNames.set(u.id, u.name);
      } catch {
        // ignore user name lookup failure
      }
    }
    return rows.map((row) => toMediaAssetDto(row, row.createdBy ? userNames.get(row.createdBy) : null));
  }

  /**
   * Makes `mediaIds` (in this order) the complete media set of an entity.
   * The first id becomes primary. Media currently on the entity but missing
   * from the list are removed (rows soft-deleted, objects deleted from storage).
   */
  async attach(organizationId: string, input: AttachMediaInput): Promise<MediaAssetDto[]> {
    const { entityType, entityId, mediaIds } = input;
    const config = getEntityTypeConfig(entityType);
    if (mediaIds.length > config.maxFiles) {
      throw new ApiError('Media.tooManyFiles', `A ${entityType} can have at most ${config.maxFiles} files.`);
    }

    const removedKeys = await this.mediaRepository.transaction(async (manager) => {
      if (!(await this.mediaRepository.ownerExists(entityType, entityId, organizationId, manager))) {
        throw new ApiError('Media.attach', `The ${entityType} was not found.`);
      }

      const requested = await this.mediaRepository.findActiveByIds(
        organizationId,
        entityType,
        mediaIds,
        manager,
      );
      if (requested.length !== mediaIds.length) {
        throw new ApiError('Media.attach', 'One or more images were not found or were already removed.');
      }
      const foreign = requested.find((row) => row.entityId !== null && row.entityId !== entityId);
      if (foreign) {
        throw new ApiError('Media.attach', 'One or more images belong to a different record.');
      }

      const current = await this.mediaRepository.findByEntity(
        organizationId,
        entityType,
        entityId,
        manager,
      );
      const keep = new Set(mediaIds);
      const removed = current.filter((row) => !keep.has(row.mediaId));

      const now = unixSeconds();
      await this.mediaRepository.softDelete(
        removed.map((row) => row.mediaId),
        now,
        manager,
      );
      for (let i = 0; i < mediaIds.length; i += 1) {
        await this.mediaRepository.update(
          mediaIds[i],
          { entityId, sortOrder: i, isPrimary: i === 0, updatedDate: now },
          manager,
        );
      }
      return removed.map((row) => row.storageKey);
    });

    await this.safeDeleteObjects(removedKeys);
    return this.list(organizationId, entityType, entityId);
  }

  async remove(organizationId: string, mediaId: string): Promise<void> {
    const removedKey = await this.mediaRepository.transaction(async (manager) => {
      const row = await this.mediaRepository.findActiveById(organizationId, mediaId, manager);
      if (!row) {
        throw new ApiError('Media.delete', 'Image not found.');
      }
      const { isPrimary: wasPrimary, entityId, entityType, storageKey } = row;
      const now = unixSeconds();
      await this.mediaRepository.softDelete([row.mediaId], now, manager);

      // Keep exactly one primary on the owning entity.
      if (wasPrimary && entityId) {
        const remaining = await this.mediaRepository.findByEntity(
          organizationId,
          entityType,
          entityId,
          manager,
        );
        if (remaining.length > 0) {
          await this.mediaRepository.update(
            remaining[0].mediaId,
            { isPrimary: true, updatedDate: now },
            manager,
          );
        }
      }
      return storageKey;
    });
    await this.safeDeleteObjects([removedKey]);
  }

  /**
   * Batched lookup used to embed images in other modules' list/detail
   * responses: one query for many entities, grouped by entity id.
   */
  async findRefsByEntities(
    organizationId: string,
    entityType: MediaEntityType,
    entityIds: string[],
  ): Promise<Map<string, MediaRef[]>> {
    const byEntity = new Map<string, MediaRef[]>();
    const unique = [...new Set(entityIds.filter(Boolean))];
    if (unique.length === 0) return byEntity;
    const rows = await this.mediaRepository.findByEntities(organizationId, entityType, unique);
    for (const row of rows) {
      if (!row.entityId) continue;
      const list = byEntity.get(row.entityId) ?? [];
      list.push(toMediaRef(row));
      byEntity.set(row.entityId, list);
    }
    return byEntity;
  }

  /** Deletes uploads that were never attached (e.g. the user closed the form). */
  async purgeOrphans(olderThanHours = MEDIA_ORPHAN_TTL_HOURS, batchSize = 200): Promise<number> {
    const cutoff = unixSeconds() - olderThanHours * 3600;
    const orphans = await this.mediaRepository.findOrphans(cutoff, batchSize);
    if (orphans.length === 0) return 0;
    await this.mediaRepository.softDelete(
      orphans.map((row) => row.mediaId),
      unixSeconds(),
    );
    await this.safeDeleteObjects(orphans.map((row) => row.storageKey));
    return orphans.length;
  }

  /** Storage deletes are best effort: a failure must never fail the user's request. */
  private async safeDeleteObjects(keys: string[]): Promise<void> {
    await Promise.all(
      keys.map(async (key) => {
        try {
          await this.storage.deleteObject(key);
        } catch (error) {
          logger.warn('Media: failed to delete object from storage', {
            key,
            error: error instanceof Error ? error.message : String(error),
          });
        }
      }),
    );
  }
}
