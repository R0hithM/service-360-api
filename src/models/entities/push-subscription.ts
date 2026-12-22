import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { unixTimestampTransformer } from '../../utils/unix-time';

/** A browser/device Web Push subscription owned by one user (see push_notifications.sql). */
@Entity({ name: 'push_subscriptions' })
@Index('idx_push_subscriptions_org_user', ['organizationId', 'userId'])
export class PushSubscription {
  @PrimaryGeneratedColumn('uuid', { name: 'subscription_id' })
  subscriptionId!: string;

  @Column({ type: 'uuid', name: 'organization_id' })
  organizationId!: string;

  @Column({ type: 'uuid', name: 'user_id' })
  userId!: string;

  @Column({ type: 'text', unique: true })
  endpoint!: string;

  @Column({ type: 'text' })
  p256dh!: string;

  @Column({ type: 'text' })
  auth!: string;

  @Column({ type: 'varchar', length: 255, name: 'user_agent', nullable: true })
  userAgent!: string | null;

  @Column({ type: 'integer', name: 'failure_count', default: 0 })
  failureCount!: number;

  @Column({
    type: 'bigint',
    name: 'last_success_date',
    nullable: true,
    transformer: unixTimestampTransformer,
  })
  lastSuccessDate!: number | null;

  @Column({ type: 'bigint', name: 'created_date', transformer: unixTimestampTransformer })
  createdDate!: number;

  @Column({ type: 'bigint', name: 'updated_date', transformer: unixTimestampTransformer })
  updatedDate!: number;
}
