import { EntityManager, In, IsNull, LessThan } from 'typeorm';
import { Service } from 'typedi';
import { dbConfig } from '../../config/db';
import { MediaAsset } from '../../models/entities/media-asset';

/**
 * Tables that own media, used to verify an entity exists in the caller's
 * organization before files are attached to it. Values are static (never
 * user input), so interpolating them into SQL is safe.
 */
const OWNER_TABLES: Record<string, { table: string; idColumn: string }> = {
  product: { table: 'products', idColumn: 'product_id' },
  customer_document: { table: 'customers', idColumn: 'customer_id' },
};

@Service()
export class MediaRepository {
  private repo(manager?: EntityManager) {
    return (manager ?? dbConfig.manager).getRepository(MediaAsset);
  }

  transaction<T>(work: (manager: EntityManager) => Promise<T>): Promise<T> {
    return dbConfig.transaction(work);
  }

  async ownerExists(
    entityType: string,
    entityId: string,
    organizationId: string,
    manager?: EntityManager,
  ): Promise<boolean> {
    const owner = OWNER_TABLES[entityType];
    if (!owner) {
      // Entity type without a registered owner table: nothing to verify.
      return true;
    }
    const rows: unknown[] = await (manager ?? dbConfig.manager).query(
      `SELECT 1 FROM ${owner.table} WHERE ${owner.idColumn} = $1 AND organization_id = $2 LIMIT 1`,
      [entityId, organizationId],
    );
    return rows.length > 0;
  }

  insert(row: Partial<MediaAsset>, manager?: EntityManager): Promise<MediaAsset> {
    const repo = this.repo(manager);
    return repo.save(repo.create(row));
  }

  findActiveById(
    organizationId: string,
    mediaId: string,
    manager?: EntityManager,
  ): Promise<MediaAsset | null> {
    return this.repo(manager).findOne({
      where: { mediaId, organizationId, isDeleted: false },
    });
  }

  findActiveByIds(
    organizationId: string,
    entityType: string,
    mediaIds: string[],
    manager?: EntityManager,
  ): Promise<MediaAsset[]> {
    if (mediaIds.length === 0) return Promise.resolve([]);
    return this.repo(manager).find({
      where: { organizationId, entityType, mediaId: In(mediaIds), isDeleted: false },
      lock: manager ? { mode: 'pessimistic_write' } : undefined,
    });
  }

  findByEntity(
    organizationId: string,
    entityType: string,
    entityId: string,
    manager?: EntityManager,
  ): Promise<MediaAsset[]> {
    return this.repo(manager).find({
      where: { organizationId, entityType, entityId, isDeleted: false },
      order: { sortOrder: 'ASC', createdDate: 'ASC' },
    });
  }

  findByEntities(
    organizationId: string,
    entityType: string,
    entityIds: string[],
  ): Promise<MediaAsset[]> {
    if (entityIds.length === 0) return Promise.resolve([]);
    return this.repo().find({
      where: { organizationId, entityType, entityId: In(entityIds), isDeleted: false },
      order: { sortOrder: 'ASC', createdDate: 'ASC' },
    });
  }

  countByEntity(
    organizationId: string,
    entityType: string,
    entityId: string,
    manager?: EntityManager,
  ): Promise<number> {
    return this.repo(manager).count({
      where: { organizationId, entityType, entityId, isDeleted: false },
    });
  }

  async update(
    mediaId: string,
    patch: Partial<MediaAsset>,
    manager?: EntityManager,
  ): Promise<void> {
    await this.repo(manager).update({ mediaId }, patch);
  }

  async softDelete(mediaIds: string[], now: number, manager?: EntityManager): Promise<void> {
    if (mediaIds.length === 0) return;
    await this.repo(manager).update(
      { mediaId: In(mediaIds) },
      { isDeleted: true, isPrimary: false, updatedDate: now },
    );
  }

  /** Pending uploads (never attached) created before `createdBefore`. */
  findOrphans(createdBefore: number, limit: number): Promise<MediaAsset[]> {
    return this.repo().find({
      where: { entityId: IsNull(), isDeleted: false, createdDate: LessThan(createdBefore) },
      order: { createdDate: 'ASC' },
      take: limit,
    });
  }
}
