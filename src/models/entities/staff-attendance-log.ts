import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { unixTimestampTransformer } from '../../utils/unix-time';

@Entity({ name: 'staff_attendance_logs' })
@Index('idx_staff_att_logs_org_staff_date', ['organizationId', 'staffMemberId', 'workDate'])
export class StaffAttendanceLog {
  @PrimaryGeneratedColumn('uuid', { name: 'attendance_log_id' })
  attendanceLogId!: string;

  @Column({ type: 'uuid', name: 'organization_id' })
  organizationId!: string;

  @Column({ type: 'uuid', name: 'staff_member_id' })
  staffMemberId!: string;

  @Column({ type: 'varchar', length: 10, name: 'work_date' })
  workDate!: string;

  @Column({ type: 'varchar', length: 20, default: 'Present' })
  status!: string;

  @Column({
    type: 'bigint',
    name: 'login_at',
    nullable: true,
    transformer: unixTimestampTransformer,
  })
  loginAt!: number | null;

  @Column({
    type: 'bigint',
    name: 'logout_at',
    nullable: true,
    transformer: unixTimestampTransformer,
  })
  logoutAt!: number | null;

  @Column({ type: 'text', nullable: true })
  location!: string | null;

  @Column({ type: 'int', name: 'gross_minutes', default: 0 })
  grossMinutes!: number;

  @Column({ type: 'int', name: 'total_break_minutes', default: 0 })
  totalBreakMinutes!: number;

  @Column({ type: 'int', name: 'net_minutes', default: 0 })
  netMinutes!: number;

  @Column({ type: 'varchar', length: 10, name: 'week_off_moved_from', nullable: true })
  weekOffMovedFrom!: string | null;

  @Column({ type: 'text', name: 'week_off_moved_reason', nullable: true })
  weekOffMovedReason!: string | null;

  @Column({ type: 'boolean', name: 'is_deleted', default: false })
  isDeleted!: boolean;

  @Column({ type: 'uuid', name: 'created_by', nullable: true })
  createdBy!: string | null;

  @Column({ type: 'uuid', name: 'updated_by', nullable: true })
  updatedBy!: string | null;

  @Column({ type: 'bigint', name: 'created_date', transformer: unixTimestampTransformer })
  createdDate!: number;

  @Column({ type: 'bigint', name: 'updated_date', transformer: unixTimestampTransformer })
  updatedDate!: number;
}
