import { Column, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import { unixTimestampTransformer } from '../../utils/unix-time';
import { ExpenseForPerson } from './expense-for-person';
import { Organization } from './organization';
import { StaffMember } from './staff-member';
import { User } from './user';

@Entity({ name: 'expenses' })
@Index('uq_expenses_org_number', ['organizationId', 'expenseNumber'], { unique: true })
@Index('idx_expenses_organization_id', ['organizationId'])
@Index('idx_expenses_created_date', ['organizationId', 'createdDate'])
@Index('idx_expenses_expense_date', ['organizationId', 'expenseDate'])
@Index('idx_expenses_category', ['organizationId', 'expenseCategory'])
@Index('idx_expenses_technician', ['organizationId', 'technicianId'])
@Index('idx_expenses_expense_for_person', ['organizationId', 'expenseForPersonId'])
export class Expense {
  @PrimaryGeneratedColumn('uuid', { name: 'expense_id' })
  expenseId!: string;

  @Column({ type: 'uuid', name: 'organization_id' })
  organizationId!: string;

  @ManyToOne(() => Organization, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'organization_id' })
  organization?: Organization;

  @Column({ type: 'varchar', length: 50, name: 'expense_number' })
  expenseNumber!: string;

  @Column({ type: 'varchar', length: 50, name: 'code' })
  code!: string;

  @Column({ type: 'varchar', length: 20, name: 'expense_date' })
  expenseDate!: string;

  @Column({ type: 'varchar', length: 100, name: 'expense_category' })
  expenseCategory!: string;

  @Column({ type: 'varchar', length: 50, name: 'expense_for', default: 'Office' })
  expenseFor!: string;

  @Column({ type: 'uuid', name: 'technician_id', nullable: true })
  technicianId!: string | null;

  @ManyToOne(() => StaffMember, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'technician_id' })
  technician?: StaffMember | null;

  @Column({ type: 'varchar', length: 100, name: 'technician_name', nullable: true })
  technicianName!: string | null;

  @Column({ type: 'uuid', name: 'expense_for_person_id', nullable: true })
  expenseForPersonId!: string | null;

  @ManyToOne(() => ExpenseForPerson, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'expense_for_person_id' })
  expenseForPerson?: ExpenseForPerson | null;

  @Column({ type: 'varchar', length: 150, name: 'expense_for_person_name', nullable: true })
  expenseForPersonName!: string | null;

  @Column({ type: 'varchar', length: 20, name: 'expense_for_person_phone', nullable: true })
  expenseForPersonPhone!: string | null;

  @Column({ type: 'varchar', length: 150, name: 'expense_for_person_purpose', nullable: true })
  expenseForPersonPurpose!: string | null;

  @Column({ type: 'varchar', length: 150, name: 'paid_to', nullable: true })
  paidTo!: string | null;

  @Column({ type: 'varchar', length: 50, name: 'payment_mode', default: 'Cash' })
  paymentMode!: string;

  @Column({ type: 'decimal', precision: 12, scale: 2, default: 0 })
  amount!: number;

  @Column({ type: 'varchar', length: 100, name: 'paid_by' })
  paidBy!: string;

  @Column({ type: 'text', nullable: true })
  description!: string | null;

  @Column({ type: 'varchar', length: 255, name: 'receipt_attached', nullable: true })
  receiptAttached!: string | null;

  @Column({ type: 'varchar', length: 500, name: 'receipt_url', nullable: true })
  receiptUrl!: string | null;

  @Column({ type: 'text', nullable: true })
  notes!: string | null;

  @Column({ type: 'uuid', name: 'created_by', nullable: true })
  createdBy!: string | null;

  @ManyToOne(() => User, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'created_by' })
  creator?: User | null;

  @Column({ type: 'bigint', name: 'created_date', transformer: unixTimestampTransformer })
  createdDate!: number;

  @Column({ type: 'bigint', name: 'updated_date', transformer: unixTimestampTransformer })
  updatedDate!: number;
}

