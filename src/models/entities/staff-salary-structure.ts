import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { requiredNumericTransformer } from '../../utils/numeric';
import { unixTimestampTransformer } from '../../utils/unix-time';

@Entity({ name: 'staff_salary_structures' })
@Index('uq_staff_salary_structures_org_staff', ['organizationId', 'staffMemberId'], { unique: true })
export class StaffSalaryStructure {
  @PrimaryGeneratedColumn('uuid', { name: 'salary_structure_id' })
  salaryStructureId!: string;

  @Column({ type: 'uuid', name: 'organization_id' })
  organizationId!: string;

  @Column({ type: 'uuid', name: 'staff_member_id' })
  staffMemberId!: string;

  @Column({ type: 'numeric', precision: 12, scale: 2, default: 0, name: 'basic_salary', transformer: requiredNumericTransformer })
  basicSalary!: number;

  @Column({ type: 'numeric', precision: 12, scale: 2, default: 0, transformer: requiredNumericTransformer })
  hra!: number;

  @Column({ type: 'numeric', precision: 12, scale: 2, default: 0, name: 'conveyance_allowance', transformer: requiredNumericTransformer })
  conveyanceAllowance!: number;

  @Column({ type: 'numeric', precision: 12, scale: 2, default: 0, name: 'medical_allowance', transformer: requiredNumericTransformer })
  medicalAllowance!: number;

  @Column({ type: 'numeric', precision: 12, scale: 2, default: 0, name: 'special_allowance', transformer: requiredNumericTransformer })
  specialAllowance!: number;

  @Column({ type: 'numeric', precision: 12, scale: 2, default: 0, name: 'pf_deduction', transformer: requiredNumericTransformer })
  pfDeduction!: number;

  @Column({ type: 'numeric', precision: 12, scale: 2, default: 0, name: 'esi_deduction', transformer: requiredNumericTransformer })
  esiDeduction!: number;

  @Column({ type: 'numeric', precision: 12, scale: 2, default: 0, name: 'tds_deduction', transformer: requiredNumericTransformer })
  tdsDeduction!: number;

  @Column({ type: 'varchar', length: 64, name: 'bank_account_number', nullable: true })
  bankAccountNumber!: string | null;

  @Column({ type: 'varchar', length: 32, name: 'ifsc_code', nullable: true })
  ifscCode!: string | null;

  @Column({ type: 'varchar', length: 32, name: 'pan_number', nullable: true })
  panNumber!: string | null;

  @Column({ type: 'varchar', length: 32, name: 'uan_number', nullable: true })
  uanNumber!: string | null;

  @Column({ type: 'bigint', name: 'created_date', transformer: unixTimestampTransformer })
  createdDate!: number;

  @Column({ type: 'bigint', name: 'updated_date', transformer: unixTimestampTransformer })
  updatedDate!: number;

  @Column({ type: 'uuid', name: 'updated_by', nullable: true })
  updatedBy!: string | null;
}
