import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { unixTimestampTransformer } from '../../utils/unix-time';

/**
 * A single stored object (image, document, ...) in object storage (Cloudflare R2).
 *
 * Polymorphic ownership via (`entityType`, `entityId`) lets any module attach
 * media without schema changes. `entityId === null` means the file was uploaded
 * but not yet attached to a saved record (pending); see MediaService.purgeOrphans.
 *
 * Schema: media_assets.sql (also in POSTGRES_DB.sql / db.sql).
 */
@Entity({ name: 'media_assets' })
@Index('uq_media_assets_storage_key', ['storageKey'], { unique: true })
@Index('idx_media_assets_entity', ['organizationId', 'entityType', 'entityId'])
export class MediaAsset {
  @PrimaryGeneratedColumn('uuid', { name: 'media_id' })
  mediaId!: string;

  @Column({ type: 'uuid', name: 'organization_id' })
  organizationId!: string;

  @Column({ type: 'varchar', length: 50, name: 'entity_type' })
  entityType!: string;

  @Column({ type: 'uuid', name: 'entity_id', nullable: true })
  entityId!: string | null;

  @Column({ type: 'varchar', length: 512, name: 'storage_key' })
  storageKey!: string;

  @Column({ type: 'text' })
  url!: string;

  @Column({ type: 'varchar', length: 100, name: 'content_type' })
  contentType!: string;

  @Column({ type: 'int', name: 'size_bytes', default: 0 })
  sizeBytes!: number;

  @Column({ type: 'varchar', length: 255, name: 'original_name', nullable: true })
  originalName!: string | null;

  @Column({ type: 'varchar', length: 100, nullable: true })
  category!: string | null;

  @Column({ type: 'int', name: 'sort_order', default: 0 })
  sortOrder!: number;

  @Column({ type: 'boolean', name: 'is_primary', default: false })
  isPrimary!: boolean;

  @Column({ type: 'boolean', name: 'is_deleted', default: false })
  isDeleted!: boolean;

  @Column({ type: 'uuid', name: 'created_by', nullable: true })
  createdBy!: string | null;

  @Column({ type: 'bigint', name: 'created_date', transformer: unixTimestampTransformer })
  createdDate!: number;

  @Column({ type: 'bigint', name: 'updated_date', transformer: unixTimestampTransformer })
  updatedDate!: number;
}
