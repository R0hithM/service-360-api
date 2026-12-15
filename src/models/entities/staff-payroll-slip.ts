import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { requiredNumericTransformer } from '../../utils/numeric';
import { unixTimestampTransformer } from '../../utils/unix-time';

@Entity({ name: 'staff_payroll_slips' })
@Index('uq_staff_payroll_slips_org_staff_month', ['organizationId', 'staffMemberId', 'monthYear'], { unique: true })
export class StaffPayrollSlip {
  @PrimaryGeneratedColumn('uuid', { name: 'payroll_slip_id' })
  payrollSlipId!: string;

  @Column({ type: 'uuid', name: 'organization_id' })
  organizationId!: string;

  @Column({ type: 'uuid', name: 'staff_member_id' })
  staffMemberId!: string;

  @Column({ type: 'varchar', length: 7, name: 'month_year' })
  monthYear!: string;

  @Column({ type: 'numeric', precision: 6, scale: 2, default: 0, name: 'working_days', transformer: requiredNumericTransformer })
  workingDays!: number;

  @Column({ type: 'numeric', precision: 6, scale: 2, default: 0, name: 'present_days', transformer: requiredNumericTransformer })
  presentDays!: number;

  @Column({ type: 'numeric', precision: 6, scale: 2, default: 0, name: 'leave_days', transformer: requiredNumericTransformer })
  leaveDays!: number;

  @Column({ type: 'numeric', precision: 6, scale: 2, default: 0, name: 'half_days', transformer: requiredNumericTransformer })
  halfDays!: number;

  @Column({ type: 'numeric', precision: 6, scale: 2, default: 0, name: 'absent_days', transformer: requiredNumericTransformer })
  absentDays!: number;

  @Column({ type: 'numeric', precision: 12, scale: 2, default: 0, name: 'basic_pay', transformer: requiredNumericTransformer })
  basicPay!: number;

  @Column({ type: 'numeric', precision: 12, scale: 2, default: 0, transformer: requiredNumericTransformer })
  hra!: number;

  @Column({ type: 'numeric', precision: 12, scale: 2, default: 0, name: 'allowances_total', transformer: requiredNumericTransformer })
  allowancesTotal!: number;

  @Column({ type: 'numeric', precision: 12, scale: 2, default: 0, name: 'incentive_amount', transformer: requiredNumericTransformer })
  incentiveAmount!: number;

  @Column({ type: 'numeric', precision: 12, scale: 2, default: 0, name: 'deductions_total', transformer: requiredNumericTransformer })
  deductionsTotal!: number;

  @Column({ type: 'numeric', precision: 12, scale: 2, default: 0, name: 'net_pay', transformer: requiredNumericTransformer })
  netPay!: number;

  @Column({ type: 'varchar', length: 20, default: 'Draft', name: 'payment_status' })
  paymentStatus!: 'Draft' | 'Processed' | 'Paid';

  @Column({ type: 'bigint', name: 'paid_date', nullable: true, transformer: unixTimestampTransformer })
  paidDate!: number | null;

  @Column({ type: 'varchar', length: 120, name: 'payment_reference', nullable: true })
  paymentReference!: string | null;

  @Column({ type: 'bigint', name: 'created_date', transformer: unixTimestampTransformer })
  createdDate!: number;

  @Column({ type: 'bigint', name: 'updated_date', transformer: unixTimestampTransformer })
  updatedDate!: number;
}
