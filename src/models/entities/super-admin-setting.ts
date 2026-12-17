import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm';
import { unixTimestampTransformer } from '../../utils/unix-time';

@Entity({ name: 'super_admin_settings' })
export class SuperAdminSetting {
  @PrimaryGeneratedColumn('uuid', { name: 'setting_id' })
  settingId!: string;

  @Column({ type: 'int', name: 'session_timeout_minutes', default: 60 })
  sessionTimeoutMinutes!: number;

  @Column({ type: 'int', name: 'audit_retention_days', default: 365 })
  auditRetentionDays!: number;

  @Column({ type: 'int', name: 'activity_retention_days', default: 180 })
  activityRetentionDays!: number;

  @Column({ type: 'boolean', name: 'notify_failed_logins', default: true })
  notifyFailedLogins!: boolean;

  @Column({ type: 'boolean', name: 'notify_new_orgs', default: true })
  notifyNewOrgs!: boolean;

  @Column({ type: 'varchar', length: 20, name: 'dashboard_default_range', default: '7d' })
  dashboardDefaultRange!: string;

  @Column({ type: 'bigint', name: 'updated_at', transformer: unixTimestampTransformer })
  updatedAt!: number;

  @Column({ type: 'uuid', name: 'updated_by', nullable: true })
  updatedBy!: string | null;
}
