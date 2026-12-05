import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { unixTimestampTransformer } from '../../utils/unix-time';

@Entity({ name: 'customer_activity_logs' })
@Index('idx_customer_activity_logs_customer', ['organizationId', 'customerId', 'createdDate'])
export class CustomerActivityLog {
  @PrimaryGeneratedColumn('uuid', { name: 'customer_activity_log_id' })
  customerActivityLogId!: string;

  @Column({ type: 'uuid', name: 'organization_id' })
  organizationId!: string;

  @Column({ type: 'uuid', name: 'customer_id' })
  customerId!: string;

  @Column({ type: 'varchar', length: 50 })
  category!: string;

  @Column({ type: 'varchar', length: 200 })
  title!: string;

  @Column({ type: 'text' })
  description!: string;

  @Column({ type: 'varchar', length: 120, name: 'reference_id', nullable: true })
  referenceId!: string | null;

  @Column({ type: 'uuid', name: 'performed_by', nullable: true })
  performedBy!: string | null;

  @Column({ type: 'varchar', length: 150, name: 'performed_by_name', nullable: true })
  performedByName!: string | null;

  @Column({ type: 'bigint', name: 'created_date', transformer: unixTimestampTransformer })
  createdDate!: number;
}
