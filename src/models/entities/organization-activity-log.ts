import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { unixTimestampTransformer } from '../../utils/unix-time';

@Entity({ name: 'organization_activity_logs' })
@Index('idx_org_activity_logs_org_created', ['organizationId', 'createdAt'])
@Index('idx_org_activity_logs_user_created', ['userId', 'createdAt'])
@Index('idx_org_activity_logs_type_created', ['activityType', 'createdAt'])
export class OrganizationActivityLog {
  @PrimaryGeneratedColumn('uuid', { name: 'activity_id' })
  activityId!: string;

  @Column({ type: 'uuid', name: 'organization_id' })
  organizationId!: string;

  @Column({ type: 'uuid', name: 'user_id', nullable: true })
  userId!: string | null;

  @Column({ type: 'varchar', length: 255, name: 'actor_name', nullable: true })
  actorName!: string | null;

  @Column({ type: 'varchar', length: 64, name: 'activity_type' })
  activityType!: string;

  @Column({ type: 'text' })
  description!: string;

  @Column({ type: 'varchar', length: 120, name: 'reference_id', nullable: true })
  referenceId!: string | null;

  @Column({ type: 'bigint', name: 'created_at', transformer: unixTimestampTransformer })
  createdAt!: number;
}
