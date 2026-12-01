import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { unixTimestampTransformer } from '../../utils/unix-time';
import { SnapshotDocumentType } from './document-snapshot';

@Entity({ name: 'document_share_tokens' })
@Index('idx_document_share_tokens_doc', ['organizationId', 'documentType', 'documentId', 'createdDate'])
export class DocumentShareToken {
  @PrimaryGeneratedColumn('uuid', { name: 'token_id' })
  tokenId!: string;

  @Column({ type: 'uuid', name: 'organization_id' })
  organizationId!: string;

  @Column({ type: 'varchar', length: 32, name: 'document_type' })
  documentType!: SnapshotDocumentType;

  @Column({ type: 'varchar', length: 120, name: 'document_id' })
  documentId!: string;

  @Column({ type: 'uuid', name: 'snapshot_id' })
  snapshotId!: string;

  @Index('uq_document_share_token_hash', { unique: true })
  @Column({ type: 'varchar', length: 64, name: 'token_hash', unique: true })
  tokenHash!: string;

  @Column({ type: 'bigint', name: 'expires_at', transformer: unixTimestampTransformer })
  expiresAt!: number;

  @Column({ type: 'bigint', name: 'revoked_at', nullable: true, transformer: unixTimestampTransformer })
  revokedAt!: number | null;

  @Column({ type: 'uuid', name: 'created_by', nullable: true })
  createdBy!: string | null;

  @Column({ type: 'bigint', name: 'created_date', transformer: unixTimestampTransformer })
  createdDate!: number;
}
