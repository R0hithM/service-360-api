import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { unixTimestampTransformer } from '../../utils/unix-time';

export type UserSessionStatus = 'active' | 'logged_out' | 'expired' | 'revoked';
export type UserLogoutType = 'confirmed_logout' | 'session_expired' | 'revoked';

@Entity({ name: 'user_sessions' })
@Index('idx_user_sessions_org_login', ['organizationId', 'loginAt'])
@Index('idx_user_sessions_user_status', ['userId', 'sessionStatus'])
@Index('idx_user_sessions_status_expires', ['sessionStatus', 'expiresAt'])
export class UserSession {
  @PrimaryGeneratedColumn('uuid', { name: 'session_id' })
  sessionId!: string;

  @Column({ type: 'uuid', name: 'user_id' })
  userId!: string;

  @Column({ type: 'uuid', name: 'organization_id' })
  organizationId!: string;

  @Column({ type: 'varchar', length: 128, name: 'session_identifier', unique: true })
  sessionIdentifier!: string;

  @Column({ type: 'bigint', name: 'login_at', transformer: unixTimestampTransformer })
  loginAt!: number;

  @Column({ type: 'bigint', name: 'logout_at', nullable: true, transformer: unixTimestampTransformer })
  logoutAt!: number | null;

  @Column({ type: 'bigint', name: 'last_seen_at', transformer: unixTimestampTransformer })
  lastSeenAt!: number;

  @Column({ type: 'bigint', name: 'expires_at', transformer: unixTimestampTransformer })
  expiresAt!: number;

  @Column({ type: 'varchar', length: 24, name: 'session_status', default: 'active' })
  sessionStatus!: UserSessionStatus;

  @Column({ type: 'varchar', length: 24, name: 'logout_type', nullable: true })
  logoutType!: UserLogoutType | null;

  @Column({ type: 'int', name: 'duration_seconds', nullable: true })
  durationSeconds!: number | null;

  @Column({ type: 'varchar', length: 64, name: 'device_type', nullable: true })
  deviceType!: string | null;

  @Column({ type: 'varchar', length: 255, name: 'browser_info', nullable: true })
  browserInfo!: string | null;

  @Column({ type: 'varchar', length: 64, name: 'ip_address', nullable: true })
  ipAddress!: string | null;

  /** SHA-256 of the current refresh token. Null for sessions older than refresh tokens. */
  @Index('idx_user_sessions_refresh_hash', { unique: true })
  @Column({ type: 'varchar', length: 64, name: 'refresh_token_hash', nullable: true, select: false })
  refreshTokenHash!: string | null;

  /** The token before the last rotation; accepted for a short grace period. */
  @Index('idx_user_sessions_prev_refresh_hash')
  @Column({ type: 'varchar', length: 64, name: 'prev_refresh_token_hash', nullable: true, select: false })
  prevRefreshTokenHash!: string | null;

  @Column({ type: 'bigint', name: 'refresh_rotated_at', nullable: true, transformer: unixTimestampTransformer })
  refreshRotatedAt!: number | null;
}
