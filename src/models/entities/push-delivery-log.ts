import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { unixTimestampTransformer } from '../../utils/unix-time';

@Entity({ name: 'push_delivery_logs' })
@Index('idx_push_delivery_logs_org_created', ['organizationId', 'createdDate'])
@Index('idx_push_delivery_logs_user_created', ['userId', 'createdDate'])
export class PushDeliveryLog {
  @PrimaryGeneratedColumn('uuid', { name: 'delivery_id' })
  deliveryId!: string;

  @Column({ type: 'uuid', name: 'subscription_id', nullable: true })
  subscriptionId!: string | null;

  @Column({ type: 'uuid', name: 'user_id' })
  userId!: string;

  @Column({ type: 'uuid', name: 'organization_id', nullable: true })
  organizationId!: string | null;

  @Column({ type: 'varchar', length: 40, name: 'event_category' })
  eventCategory!: string;

  @Column({ type: 'varchar', length: 60, name: 'event_type' })
  eventType!: string;

  @Column({ type: 'varchar', length: 20 })
  status!: string;

  @Column({ type: 'int', name: 'http_status', nullable: true })
  httpStatus!: number | null;

  @Column({ type: 'text', name: 'error_message', nullable: true })
  errorMessage!: string | null;

  @Column({ type: 'int', name: 'attempt_count', default: 1 })
  attemptCount!: number;

  @Column({ type: 'bigint', name: 'created_date', transformer: unixTimestampTransformer })
  createdDate!: number;
}
