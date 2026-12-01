import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { unixTimestampTransformer } from '../../utils/unix-time';

export type SnapshotDocumentType = 'sales_invoice' | 'purchase_invoice' | 'quotation';

@Entity({ name: 'document_snapshots' })
@Index('uq_document_snapshot_version', ['organizationId', 'documentType', 'documentId', 'version'], { unique: true })
export class DocumentSnapshot {
  @PrimaryGeneratedColumn('uuid', { name: 'snapshot_id' })
  snapshotId!: string;

  @Column({ type: 'uuid', name: 'organization_id' })
  organizationId!: string;

  @Column({ type: 'varchar', length: 32, name: 'document_type' })
  documentType!: SnapshotDocumentType;

  @Column({ type: 'varchar', length: 120, name: 'document_id' })
  documentId!: string;

  @Column({ type: 'integer', default: 1 })
  version!: number;

  @Column({ type: 'varchar', length: 64, name: 'template_name' })
  templateName!: string;

  @Column({ type: 'varchar', length: 32, name: 'template_version', default: '1.0.0' })
  templateVersion!: string;

  @Column({ type: 'jsonb', name: 'branding_snapshot_json' })
  brandingSnapshotJson!: Record<string, unknown>;

  @Column({ type: 'jsonb', name: 'document_data_json' })
  documentDataJson!: Record<string, unknown>;

  @Column({ type: 'bigint', name: 'created_date', transformer: unixTimestampTransformer })
  createdDate!: number;
}
