import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { requiredNumericTransformer } from '../../utils/numeric';
import { unixTimestampTransformer } from '../../utils/unix-time';

@Entity({ name: 'staff_leave_requests' })
@Index('idx_staff_leaves_org_staff', ['organizationId', 'staffMemberId', 'fromDate', 'toDate'])
export class StaffLeaveRequest {
  @PrimaryGeneratedColumn('uuid', { name: 'leave_request_id' })
  leaveRequestId!: string;

  @Column({ type: 'uuid', name: 'organization_id' })
  organizationId!: string;

  @Column({ type: 'uuid', name: 'staff_member_id' })
  staffMemberId!: string;

  @Column({ type: 'varchar', length: 50 })
  code!: string;

  @Column({ type: 'varchar', length: 30, name: 'leave_type', default: 'Full Day Leave' })
  leaveType!: string;

  @Column({ type: 'varchar', length: 10, name: 'from_date' })
  fromDate!: string;

  @Column({ type: 'varchar', length: 10, name: 'to_date' })
  toDate!: string;

  @Column({
    type: 'numeric',
    precision: 5,
    scale: 2,
    default: 1,
    transformer: requiredNumericTransformer,
  })
  days!: number;

  @Column({ type: 'boolean', name: 'is_half_day', default: false })
  isHalfDay!: boolean;

  @Column({ type: 'text' })
  reason!: string;

  @Column({ type: 'varchar', length: 20, default: 'Pending' })
  status!: string;

  @Column({ type: 'uuid', name: 'reviewed_by', nullable: true })
  reviewedBy!: string | null;

  @Column({
    type: 'bigint',
    name: 'reviewed_at',
    nullable: true,
    transformer: unixTimestampTransformer,
  })
  reviewedAt!: number | null;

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
