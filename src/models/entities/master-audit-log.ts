import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { unixTimestampTransformer } from '../../utils/unix-time';

export type MasterAuditAction = 'INSERT' | 'UPDATE' | 'DELETE';

export type MasterFieldChanges = Record<string, { old: unknown; new: unknown }>;

@Entity({ name: 'master_audit_log' })
@Index('idx_master_audit_log_organization_id', ['organizationId'])
@Index('idx_master_audit_log_table_record', ['masterTable', 'recordId'])
@Index('idx_master_audit_log_performed_date', ['performedDate'])
export class MasterAuditLog {
  @PrimaryGeneratedColumn('uuid', { name: 'audit_id' })
  auditId!: string;

  @Column({ type: 'uuid', name: 'organization_id' })
  organizationId!: string;

  @Column({ type: 'varchar', length: 50, name: 'master_table' })
  masterTable!: string;

  @Column({ type: 'uuid', name: 'record_id' })
  recordId!: string;

  @Column({ type: 'varchar', length: 20 })
  action!: MasterAuditAction;

  @Column({ type: 'jsonb', name: 'field_changes', nullable: true })
  fieldChanges!: MasterFieldChanges | null;

  @Column({ type: 'uuid', name: 'performed_by', nullable: true })
  performedBy!: string | null;

  @Column({
    type: 'bigint',
    name: 'performed_date',
    transformer: unixTimestampTransformer,
  })
  performedDate!: number;
}
