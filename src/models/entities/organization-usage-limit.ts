import { Column, Entity, PrimaryColumn } from 'typeorm';
import { unixTimestampTransformer } from '../../utils/unix-time';

@Entity({ name: 'organization_usage_limits' })
export class OrganizationUsageLimit {
  @PrimaryColumn({ type: 'uuid', name: 'organization_id' })
  organizationId!: string;

  @Column({ type: 'integer', name: 'max_users', nullable: true })
  maxUsers!: number | null;

  @Column({ type: 'integer', name: 'max_customers', nullable: true })
  maxCustomers!: number | null;

  @Column({ type: 'integer', name: 'max_invoices', nullable: true })
  maxInvoices!: number | null;

  @Column({
    type: 'bigint',
    name: 'max_database_bytes',
    nullable: true,
    transformer: unixTimestampTransformer,
  })
  maxDatabaseBytes!: number | null;

  @Column({
    type: 'bigint',
    name: 'max_file_storage_bytes',
    nullable: true,
    transformer: unixTimestampTransformer,
  })
  maxFileStorageBytes!: number | null;

  @Column({ type: 'boolean', name: 'enforce_limits', default: false })
  enforceLimits!: boolean;

  @Column({ type: 'uuid', name: 'updated_by', nullable: true })
  updatedBy!: string | null;

  @Column({ type: 'bigint', name: 'updated_at', transformer: unixTimestampTransformer })
  updatedAt!: number;
}
