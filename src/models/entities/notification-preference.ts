import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { unixTimestampTransformer } from '../../utils/unix-time';

@Entity({ name: 'notification_preferences' })
@Index('uq_notification_preferences_user', ['userId'], { unique: true })
export class NotificationPreference {
  @PrimaryGeneratedColumn('uuid', { name: 'preference_id' })
  preferenceId!: string;

  @Column({ type: 'uuid', name: 'user_id' })
  userId!: string;

  @Column({ type: 'uuid', name: 'organization_id', nullable: true })
  organizationId!: string | null;

  @Column({ type: 'boolean', name: 'push_enabled', default: true })
  pushEnabled!: boolean;

  @Column({ type: 'boolean', name: 'customer_alerts', default: true })
  customerAlerts!: boolean;

  @Column({ type: 'boolean', name: 'purchase_alerts', default: true })
  purchaseAlerts!: boolean;

  @Column({ type: 'boolean', name: 'sales_alerts', default: true })
  salesAlerts!: boolean;

  @Column({ type: 'boolean', name: 'payment_alerts', default: true })
  paymentAlerts!: boolean;

  @Column({ type: 'boolean', name: 'inventory_alerts', default: true })
  inventoryAlerts!: boolean;

  @Column({ type: 'boolean', name: 'service_alerts', default: true })
  serviceAlerts!: boolean;

  @Column({ type: 'boolean', name: 'system_alerts', default: true })
  systemAlerts!: boolean;

  @Column({ type: 'bigint', name: 'created_date', transformer: unixTimestampTransformer })
  createdDate!: number;

  @Column({ type: 'bigint', name: 'updated_date', transformer: unixTimestampTransformer })
  updatedDate!: number;
}
