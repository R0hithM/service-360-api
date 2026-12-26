import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { unixTimestampTransformer } from '../../utils/unix-time';

@Entity({ name: 'audit_logs' })
@Index('idx_audit_logs_org_created', ['organizationId', 'createdDate'])
@Index('idx_audit_logs_org_module_action', ['organizationId', 'module', 'action'])
@Index('idx_audit_logs_org_actor', ['organizationId', 'actorUserId'])
@Index('idx_audit_logs_org_entity', ['organizationId', 'entityType', 'entityId', 'createdDate'])
@Index('idx_audit_logs_org_staff', ['organizationId', 'staffId', 'createdDate'])
export class AuditLog {
  @PrimaryGeneratedColumn('uuid', { name: 'audit_log_id' })
  auditLogId!: string;

  @Column({ name: 'organization_id', type: 'uuid' })
  organizationId!: string;

  @Column({ name: 'actor_user_id', type: 'uuid', nullable: true })
  actorUserId!: string | null;

  @Column({ name: 'actor_name', type: 'varchar', length: 150 })
  actorName!: string;

  @Column({ name: 'actor_role', type: 'varchar', length: 100, nullable: true })
  actorRole!: string | null;

  @Column({ name: 'staff_id', type: 'uuid', nullable: true })
  staffId!: string | null;

  @Column({ name: 'module', type: 'varchar', length: 60 })
  module!: string;

  @Column({ name: 'action', type: 'varchar', length: 40 })
  action!: string;

  @Column({ name: 'entity_type', type: 'varchar', length: 60 })
  entityType!: string;

  @Column({ name: 'entity_id', type: 'varchar', length: 120, nullable: true })
  entityId!: string | null;

  @Column({ name: 'entity_label', type: 'varchar', length: 255, nullable: true })
  entityLabel!: string | null;

  @Column({ name: 'description', type: 'text' })
  description!: string;

  @Column({ name: 'severity', type: 'varchar', length: 20, default: 'info' })
  severity!: 'info' | 'success' | 'warning' | 'destructive';

  @Column({ name: 'status', type: 'varchar', length: 20, default: 'Success' })
  status!: 'Success' | 'Failed';

  @Column({ name: 'old_value', type: 'jsonb', nullable: true })
  oldValue!: Record<string, unknown> | null;

  @Column({ name: 'new_value', type: 'jsonb', nullable: true })
  newValue!: Record<string, unknown> | null;

  @Column({ name: 'ip_address', type: 'varchar', length: 64, nullable: true })
  ipAddress!: string | null;

  @Column({ name: 'user_agent', type: 'varchar', length: 255, nullable: true })
  userAgent!: string | null;

  @Column({ name: 'created_date', type: 'bigint', transformer: unixTimestampTransformer })
  createdDate!: number;
}
