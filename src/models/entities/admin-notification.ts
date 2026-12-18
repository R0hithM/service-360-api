import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { unixTimestampTransformer } from '../../utils/unix-time';

@Entity({ name: 'admin_notifications' })
@Index('idx_admin_notifications_org_created', ['organizationId', 'createdDate'])
@Index('idx_admin_notifications_org_unread', ['organizationId', 'isRead', 'createdDate'])
export class AdminNotification {
  @PrimaryGeneratedColumn('uuid', { name: 'notification_id' })
  notificationId!: string;

  @Column({ type: 'uuid', name: 'organization_id' })
  organizationId!: string;

  @Column({ type: 'varchar', length: 50, name: 'event_type' })
  eventType!: string;

  @Column({ type: 'varchar', length: 255 })
  title!: string;

  @Column({ type: 'text' })
  message!: string;

  @Column({ type: 'varchar', length: 255, name: 'actor_name', nullable: true })
  actorName!: string | null;

  @Column({ type: 'varchar', length: 120, name: 'reference_id', nullable: true })
  referenceId!: string | null;

  @Column({ type: 'varchar', length: 255, name: 'reference_route', nullable: true })
  referenceRoute!: string | null;

  @Column({ type: 'boolean', name: 'is_read', default: false })
  isRead!: boolean;

  @Column({ type: 'bigint', name: 'created_date', transformer: unixTimestampTransformer })
  createdDate!: number;
}
