import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { unixTimestampTransformer } from '../../utils/unix-time';

/** `session_active` = first use of an IST day by a user who did not have to log in. */
export type LoginEventType =
  | 'login_success'
  | 'login_failed'
  | 'logout'
  | 'session_expired'
  | 'session_revoked'
  | 'session_active';

export type AuthResultType = 'success' | 'failure';

@Entity({ name: 'login_activity_logs' })
@Index('idx_login_activity_org_ts', ['organizationId', 'eventTimestamp'])
@Index('idx_login_activity_user_ts', ['userId', 'eventTimestamp'])
@Index('idx_login_activity_event_ts', ['eventType', 'eventTimestamp'])
export class LoginActivityLog {
  @PrimaryGeneratedColumn('uuid', { name: 'log_id' })
  logId!: string;

  @Column({ type: 'uuid', name: 'user_id', nullable: true })
  userId!: string | null;

  @Column({ type: 'uuid', name: 'organization_id', nullable: true })
  organizationId!: string | null;

  @Column({ type: 'varchar', length: 255, name: 'username_or_email' })
  usernameOrEmail!: string;

  @Column({ type: 'varchar', length: 100, name: 'role_name', nullable: true })
  roleName!: string | null;

  @Column({ type: 'uuid', name: 'session_id', nullable: true })
  sessionId!: string | null;

  @Column({ type: 'varchar', length: 32, name: 'event_type' })
  eventType!: LoginEventType;

  @Column({ type: 'varchar', length: 20, name: 'authentication_result' })
  authenticationResult!: AuthResultType;

  @Column({ type: 'varchar', length: 64, name: 'failure_reason_code', nullable: true })
  failureReasonCode!: string | null;

  @Column({ type: 'varchar', length: 64, name: 'device_type', nullable: true })
  deviceType!: string | null;

  @Column({ type: 'varchar', length: 255, name: 'browser_info', nullable: true })
  browserInfo!: string | null;

  @Column({ type: 'varchar', length: 64, name: 'ip_address', nullable: true })
  ipAddress!: string | null;

  @Column({ type: 'bigint', name: 'event_timestamp', transformer: unixTimestampTransformer })
  eventTimestamp!: number;

  @Column({ type: 'bigint', name: 'created_at', transformer: unixTimestampTransformer })
  createdAt!: number;
}
