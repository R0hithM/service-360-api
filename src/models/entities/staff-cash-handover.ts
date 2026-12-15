import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { requiredNumericTransformer } from '../../utils/numeric';
import { unixTimestampTransformer } from '../../utils/unix-time';

export type CashHandoverStatus = 'Pending' | 'Approved' | 'Rejected';

@Entity({ name: 'staff_cash_handovers' })
@Index('idx_staff_cash_handovers_org_staff', ['organizationId', 'staffMemberId'])
@Index('idx_staff_cash_handovers_status', ['organizationId', 'status'])
export class StaffCashHandover {
  @PrimaryGeneratedColumn('uuid', { name: 'handover_id' })
  handoverId!: string;

  @Column({ type: 'uuid', name: 'organization_id' })
  organizationId!: string;

  @Column({ type: 'uuid', name: 'staff_member_id' })
  staffMemberId!: string;

  @Column({
    type: 'numeric',
    precision: 12,
    scale: 2,
    name: 'submitted_cash',
    default: 0,
    transformer: requiredNumericTransformer,
  })
  submittedCash!: number;

  @Column({
    type: 'numeric',
    precision: 12,
    scale: 2,
    name: 'submitted_upi',
    default: 0,
    transformer: requiredNumericTransformer,
  })
  submittedUpi!: number;

  @Column({ type: 'varchar', length: 120, name: 'upi_reference', nullable: true })
  upiReference!: string | null;

  @Column({ type: 'text', nullable: true })
  notes!: string | null;

  @Column({ type: 'varchar', length: 20, default: 'Pending' })
  status!: CashHandoverStatus;

  @Column({ type: 'uuid', name: 'submitted_by', nullable: true })
  submittedBy!: string | null;

  @Column({ type: 'bigint', name: 'submitted_at', transformer: unixTimestampTransformer })
  submittedAt!: number;

  @Column({ type: 'uuid', name: 'verified_by', nullable: true })
  verifiedBy!: string | null;

  @Column({ type: 'bigint', name: 'verified_at', nullable: true, transformer: unixTimestampTransformer })
  verifiedAt!: number | null;

  @Column({ type: 'text', name: 'rejection_reason', nullable: true })
  rejectionReason!: string | null;
}
