import { Column, Entity, Index, PrimaryGeneratedColumn, Unique } from 'typeorm';
import { unixTimestampTransformer } from '../../utils/unix-time';

@Entity({ name: 'organization_storage_breakdown' })
@Unique(['organizationId', 'storageCategory'])
@Index('idx_org_storage_breakdown_org', ['organizationId', 'storageSizeBytes'])
export class OrganizationStorageBreakdown {
  @PrimaryGeneratedColumn('uuid', { name: 'storage_breakdown_id' })
  storageBreakdownId!: string;

  @Column({ type: 'uuid', name: 'organization_id' })
  organizationId!: string;

  @Column({ type: 'varchar', length: 64, name: 'storage_category' })
  storageCategory!: string;

  @Column({ type: 'integer', name: 'file_count', default: 0 })
  fileCount!: number;

  @Column({ type: 'bigint', name: 'storage_size_bytes', default: 0, transformer: unixTimestampTransformer })
  storageSizeBytes!: number;

  @Column({ type: 'bigint', name: 'calculated_at', transformer: unixTimestampTransformer })
  calculatedAt!: number;
}
