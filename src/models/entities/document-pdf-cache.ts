import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { unixTimestampTransformer } from '../../utils/unix-time';
import { SnapshotDocumentType } from './document-snapshot';

@Entity({ name: 'document_pdf_cache' })
@Index('idx_document_pdf_cache_lookup', [
  'organizationId',
  'documentType',
  'documentId',
  'templateName',
  'templateVersion',
  'contentHash',
])
export class DocumentPdfCache {
  @PrimaryGeneratedColumn('uuid', { name: 'cache_id' })
  cacheId!: string;

  @Column({ type: 'uuid', name: 'organization_id' })
  organizationId!: string;

  @Column({ type: 'uuid', name: 'snapshot_id', nullable: true })
  snapshotId!: string | null;

  @Column({ type: 'varchar', length: 32, name: 'document_type' })
  documentType!: SnapshotDocumentType;

  @Column({ type: 'varchar', length: 120, name: 'document_id' })
  documentId!: string;

  @Column({ type: 'integer', name: 'document_version', default: 1 })
  documentVersion!: number;

  @Column({ type: 'varchar', length: 64, name: 'template_name' })
  templateName!: string;

  @Column({ type: 'varchar', length: 32, name: 'template_version', default: '1.0.0' })
  templateVersion!: string;

  @Column({ type: 'varchar', length: 64, name: 'content_hash' })
  contentHash!: string;

  @Column({ type: 'varchar', length: 255, name: 'storage_key' })
  storageKey!: string;

  @Column({ type: 'bigint', name: 'expires_at', transformer: unixTimestampTransformer })
  expiresAt!: number;

  @Column({ type: 'bigint', name: 'created_date', transformer: unixTimestampTransformer })
  createdDate!: number;
}
