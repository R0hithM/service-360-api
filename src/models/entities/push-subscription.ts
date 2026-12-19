import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { unixTimestampTransformer } from '../../utils/unix-time';

@Entity({ name: 'push_subscriptions' })
@Index('uq_push_subscriptions_user_endpoint', ['userId', 'subscriptionEndpoint'], { unique: true })
@Index('idx_push_subscriptions_org_active', ['organizationId', 'isActive'])
@Index('idx_push_subscriptions_user_active', ['userId', 'isActive'])
export class PushSubscription {
  @PrimaryGeneratedColumn('uuid', { name: 'subscription_id' })
  subscriptionId!: string;

  @Column({ type: 'uuid', name: 'user_id' })
  userId!: string;

  @Column({ type: 'uuid', name: 'organization_id', nullable: true })
  organizationId!: string | null;

  @Column({ type: 'varchar', length: 20, name: 'principal_type', default: 'erp_user' })
  principalType!: string;

  @Column({ type: 'text', name: 'subscription_endpoint' })
  subscriptionEndpoint!: string;

  @Column({ type: 'text', name: 'p256dh_key' })
  p256dhKey!: string;

  @Column({ type: 'text', name: 'auth_key' })
  authKey!: string;

  @Column({ type: 'varchar', length: 40, name: 'device_type', nullable: true })
  deviceType!: string | null;

  @Column({ type: 'varchar', length: 80, name: 'browser_name', nullable: true })
  browserName!: string | null;

  @Column({ type: 'varchar', length: 80, nullable: true })
  platform!: string | null;

  @Column({ type: 'boolean', name: 'installed_pwa', default: false })
  installedPwa!: boolean;

  @Column({ type: 'varchar', length: 20, name: 'notification_permission', default: 'granted' })
  notificationPermission!: string;

  @Column({ type: 'boolean', name: 'is_active', default: true })
  isActive!: boolean;

  @Column({ type: 'bigint', name: 'last_successful_delivery', nullable: true, transformer: unixTimestampTransformer })
  lastSuccessfulDelivery!: number | null;

  @Column({ type: 'text', name: 'last_error', nullable: true })
  lastError!: string | null;

  @Column({ type: 'bigint', name: 'created_date', transformer: unixTimestampTransformer })
  createdDate!: number;

  @Column({ type: 'bigint', name: 'updated_date', transformer: unixTimestampTransformer })
  updatedDate!: number;
}
