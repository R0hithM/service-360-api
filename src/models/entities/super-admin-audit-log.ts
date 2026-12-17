import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { unixTimestampTransformer } from '../../utils/unix-time';

@Entity({ name: 'super_admin_audit_logs' })
@Index('idx_sa_audit_admin_created', ['superAdminId', 'createdAt'])
@Index('idx_sa_audit_target', ['targetType', 'targetId', 'createdAt'])
export class SuperAdminAuditLog {
  @PrimaryGeneratedColumn('uuid', { name: 'audit_id' })
  auditId!: string;

  @Column({ type: 'uuid', name: 'super_admin_id' })
  superAdminId!: string;

  @Column({ type: 'varchar', length: 80 })
  action!: string;

  @Column({ type: 'varchar', length: 50, name: 'target_type' })
  targetType!: string;

  @Column({ type: 'varchar', length: 128, name: 'target_id', nullable: true })
  targetId!: string | null;

  @Column({ type: 'varchar', length: 20, default: 'success' })
  result!: string;

  @Column({ type: 'jsonb', nullable: true })
  metadata!: Record<string, unknown> | null;

  @Column({ type: 'varchar', length: 64, name: 'ip_address', nullable: true })
  ipAddress!: string | null;

  @Column({ type: 'bigint', name: 'created_at', transformer: unixTimestampTransformer })
  createdAt!: number;
}
