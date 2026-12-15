import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { requiredNumericTransformer } from '../../utils/numeric';
import { unixTimestampTransformer } from '../../utils/unix-time';

@Entity({ name: 'staff_allowances' })
@Index('idx_staff_allowances_org_staff_month', ['organizationId', 'staffMemberId', 'monthYear'])
export class StaffAllowance {
  @PrimaryGeneratedColumn('uuid', { name: 'allowance_id' })
  allowanceId!: string;

  @Column({ type: 'uuid', name: 'organization_id' })
  organizationId!: string;

  @Column({ type: 'uuid', name: 'staff_member_id' })
  staffMemberId!: string;

  @Column({ type: 'text' })
  title!: string;

  @Column({ type: 'varchar', length: 30, default: 'Reimbursement' })
  category!: 'Fixed' | 'Reimbursement' | 'Incentive';

  @Column({ type: 'numeric', precision: 12, scale: 2, default: 0, transformer: requiredNumericTransformer })
  amount!: number;

  @Column({ type: 'varchar', length: 7, name: 'month_year' })
  monthYear!: string;

  @Column({ type: 'varchar', length: 20, default: 'Pending' })
  status!: 'Pending' | 'Approved' | 'Paid' | 'Rejected';

  @Column({ type: 'text', nullable: true })
  notes!: string | null;

  @Column({ type: 'uuid', name: 'approved_by', nullable: true })
  approvedBy!: string | null;

  @Column({ type: 'bigint', name: 'created_date', transformer: unixTimestampTransformer })
  createdDate!: number;

  @Column({ type: 'bigint', name: 'updated_date', transformer: unixTimestampTransformer })
  updatedDate!: number;
}
