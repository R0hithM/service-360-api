import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { numericTransformer, requiredNumericTransformer } from '../../utils/numeric';
import { unixTimestampTransformer } from '../../utils/unix-time';

/**
 * Monthly role-specific KPI targets assigned to a staff member (`Field Agent`
 * or `Office / Sales Staff`). Actual achievements are aggregated dynamically
 * from service requests, installations, AMC visits/contracts, leads,
 * quotations, sales orders, complaints, and collections.
 */
@Entity({ name: 'staff_targets' })
@Index('idx_staff_targets_org_month', ['organizationId', 'targetMonth'])
@Index('idx_staff_targets_org_staff_month', ['organizationId', 'staffMemberId', 'targetMonth'])
@Index('uq_staff_targets_active_metric', ['organizationId', 'staffMemberId', 'targetMonth', 'metricKey'], {
  unique: true,
  where: 'is_deleted = FALSE',
})
export class StaffTarget {
  @PrimaryGeneratedColumn('uuid', { name: 'staff_target_id' })
  staffTargetId!: string;

  @Column({ type: 'uuid', name: 'organization_id' })
  organizationId!: string;

  @Column({ type: 'uuid', name: 'staff_member_id' })
  staffMemberId!: string;

  /** Target month in YYYY-MM (IST). */
  @Column({ type: 'varchar', length: 7, name: 'target_month' })
  targetMonth!: string;

  @Column({ type: 'varchar', length: 60, name: 'metric_key' })
  metricKey!: string;

  @Column({ type: 'varchar', length: 120, name: 'metric_label' })
  metricLabel!: string;

  @Column({ type: 'varchar', length: 20, default: 'count' })
  unit!: string;

  @Column({
    type: 'numeric',
    precision: 14,
    scale: 2,
    name: 'target_value',
    default: 0,
    transformer: requiredNumericTransformer,
  })
  targetValue!: number;

  @Column({
    type: 'numeric',
    precision: 5,
    scale: 2,
    default: 0,
    transformer: numericTransformer,
  })
  weightage!: number | null;

  @Column({ type: 'text', name: 'incentive_note', nullable: true })
  incentiveNote!: string | null;

  @Column({ type: 'boolean', name: 'is_active', default: true })
  isActive!: boolean;

  @Column({ type: 'boolean', name: 'is_deleted', default: false })
  isDeleted!: boolean;

  @Column({ type: 'bigint', name: 'created_date', transformer: unixTimestampTransformer })
  createdDate!: number;

  @Column({ type: 'bigint', name: 'updated_date', transformer: unixTimestampTransformer })
  updatedDate!: number;

  @Column({ type: 'uuid', name: 'created_by', nullable: true })
  createdBy!: string | null;

  @Column({ type: 'uuid', name: 'updated_by', nullable: true })
  updatedBy!: string | null;
}
