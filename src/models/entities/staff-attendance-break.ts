import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { unixTimestampTransformer } from '../../utils/unix-time';

@Entity({ name: 'staff_attendance_breaks' })
@Index('idx_staff_att_breaks_log', ['organizationId', 'attendanceLogId'])
export class StaffAttendanceBreak {
  @PrimaryGeneratedColumn('uuid', { name: 'attendance_break_id' })
  attendanceBreakId!: string;

  @Column({ type: 'uuid', name: 'organization_id' })
  organizationId!: string;

  @Column({ type: 'uuid', name: 'attendance_log_id' })
  attendanceLogId!: string;

  @Column({ type: 'uuid', name: 'staff_member_id' })
  staffMemberId!: string;

  @Column({ type: 'varchar', length: 30, name: 'break_type', default: 'Short Break' })
  breakType!: string;

  @Column({
    type: 'bigint',
    name: 'requested_at',
    transformer: unixTimestampTransformer,
  })
  requestedAt!: number;

  @Column({ type: 'varchar', length: 20, name: 'request_status', default: 'Approved' })
  requestStatus!: string;

  @Column({ type: 'int', name: 'planned_minutes', default: 15 })
  plannedMinutes!: number;

  @Column({
    type: 'bigint',
    name: 'started_at',
    nullable: true,
    transformer: unixTimestampTransformer,
  })
  startedAt!: number | null;

  @Column({
    type: 'bigint',
    name: 'ended_at',
    nullable: true,
    transformer: unixTimestampTransformer,
  })
  endedAt!: number | null;

  @Column({ type: 'int', name: 'duration_minutes', default: 0 })
  durationMinutes!: number;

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
