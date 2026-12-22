import { Column, Entity, Index, PrimaryColumn } from 'typeorm';
import { unixTimestampTransformer } from '../../utils/unix-time';

@Entity({ name: 'organization_usage_snapshots' })
@Index('idx_org_usage_snapshots_db_bytes', ['databaseSizeBytes'])
@Index('idx_org_usage_snapshots_file_bytes', ['fileStorageBytes'])
export class OrganizationUsageSnapshot {
  @PrimaryColumn({ type: 'uuid', name: 'organization_id' })
  organizationId!: string;

  @Column({ type: 'integer', name: 'total_users', default: 0 })
  totalUsers!: number;

  @Column({ type: 'integer', name: 'active_users', default: 0 })
  activeUsers!: number;

  @Column({ type: 'integer', name: 'disabled_users', default: 0 })
  disabledUsers!: number;

  @Column({ type: 'integer', name: 'total_customers', default: 0 })
  totalCustomers!: number;

  @Column({ type: 'integer', name: 'total_leads', default: 0 })
  totalLeads!: number;

  @Column({ type: 'integer', name: 'total_products', default: 0 })
  totalProducts!: number;

  @Column({ type: 'integer', name: 'total_inventory_records', default: 0 })
  totalInventoryRecords!: number;

  @Column({ type: 'integer', name: 'total_invoices', default: 0 })
  totalInvoices!: number;

  @Column({ type: 'integer', name: 'total_quotations', default: 0 })
  totalQuotations!: number;

  @Column({ type: 'integer', name: 'total_service_requests', default: 0 })
  totalServiceRequests!: number;

  @Column({ type: 'bigint', name: 'database_size_bytes', default: 0, transformer: unixTimestampTransformer })
  databaseSizeBytes!: number;

  @Column({ type: 'bigint', name: 'customer_db_bytes', default: 0, transformer: unixTimestampTransformer })
  customerDbBytes!: number;

  @Column({ type: 'bigint', name: 'invoice_db_bytes', default: 0, transformer: unixTimestampTransformer })
  invoiceDbBytes!: number;

  @Column({ type: 'bigint', name: 'product_db_bytes', default: 0, transformer: unixTimestampTransformer })
  productDbBytes!: number;

  @Column({ type: 'bigint', name: 'service_db_bytes', default: 0, transformer: unixTimestampTransformer })
  serviceDbBytes!: number;

  @Column({ type: 'bigint', name: 'other_db_bytes', default: 0, transformer: unixTimestampTransformer })
  otherDbBytes!: number;

  @Column({ type: 'bigint', name: 'file_storage_bytes', default: 0, transformer: unixTimestampTransformer })
  fileStorageBytes!: number;

  @Column({ type: 'integer', name: 'file_count', default: 0 })
  fileCount!: number;

  @Column({ type: 'bigint', name: 'calculated_at', transformer: unixTimestampTransformer })
  calculatedAt!: number;
}
