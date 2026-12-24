import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { unixTimestampTransformer } from '../../utils/unix-time';

export type NextServiceDateChangeSource =
  | 'INSTALLATION_APPROVAL'
  | 'AMC_ACTIVATION'
  | 'SERVICE_APPROVAL'
  | 'BULK_APPROVAL'
  | 'MANUAL_EDIT';

@Entity({ name: 'next_service_date_history' })
@Index('idx_nsd_history_org_product', ['organizationId', 'customerProductId'])
@Index('idx_nsd_history_org_customer', ['organizationId', 'customerId'])
@Index('idx_nsd_history_new_date', ['organizationId', 'newDate'])
@Index('idx_nsd_history_category', ['organizationId', 'serviceCategory'])
export class NextServiceDateHistory {
  @PrimaryGeneratedColumn('uuid', { name: 'history_id' })
  historyId!: string;

  @Column({ type: 'uuid', name: 'organization_id' })
  organizationId!: string;

  @Column({ type: 'uuid', name: 'customer_id' })
  customerId!: string;

  @Column({ type: 'uuid', name: 'customer_product_id' })
  customerProductId!: string;

  @Column({ type: 'uuid', name: 'service_request_id', nullable: true })
  serviceRequestId!: string | null;

  @Column({ type: 'uuid', name: 'amc_contract_id', nullable: true })
  amcContractId!: string | null;

  @Column({ type: 'varchar', length: 30, name: 'service_category' })
  serviceCategory!: string;

  @Column({ type: 'varchar', length: 30, name: 'previous_date', nullable: true })
  previousDate!: string | null;

  @Column({ type: 'varchar', length: 30, name: 'new_date' })
  newDate!: string;

  @Column({ type: 'varchar', length: 40, name: 'change_source' })
  changeSource!: NextServiceDateChangeSource;

  @Column({ type: 'text', nullable: true })
  reason!: string | null;

  @Column({ type: 'varchar', length: 150, name: 'changed_by', nullable: true })
  changedBy!: string | null;

  @Column({ type: 'uuid', name: 'changed_by_id', nullable: true })
  changedById!: string | null;

  @Column({ type: 'bigint', name: 'changed_at', transformer: unixTimestampTransformer })
  changedAt!: number;
}
