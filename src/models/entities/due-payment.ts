import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { unixTimestampTransformer } from '../../utils/unix-time';
import { requiredNumericTransformer } from '../../utils/numeric';

@Entity({ name: 'due_payments' })
@Index('idx_due_payments_org', ['organizationId'])
@Index('idx_due_payments_cust', ['customerId'])
@Index('idx_due_payments_status', ['status'])
@Index('idx_due_payments_due_date', ['dueDate'])
@Index('idx_due_payments_out', ['outstandingAmount'])
export class DuePayment {
  @PrimaryGeneratedColumn('uuid', { name: 'due_payment_id' })
  duePaymentId!: string;

  @Column({ type: 'uuid', name: 'organization_id' })
  organizationId!: string;

  @Column({ type: 'uuid', name: 'invoice_id', unique: true })
  invoiceId!: string;

  @Column({ type: 'uuid', name: 'customer_id', nullable: true })
  customerId!: string | null;

  @Column({ type: 'varchar', length: 255, name: 'customer_name' })
  customerName!: string;

  @Column({ type: 'varchar', length: 50, name: 'customer_phone', nullable: true })
  customerPhone!: string | null;

  @Column({ type: 'varchar', length: 50, name: 'invoice_category' })
  invoiceCategory!: string;

  @Column({ type: 'varchar', length: 30, name: 'revenue_stream', nullable: true })
  revenueStream?: string | null;

  @Column({ type: 'uuid', name: 'product_category_id', nullable: true })
  productCategoryId?: string | null;

  @Column({ type: 'numeric', precision: 12, scale: 2, name: 'original_amount', default: 0, transformer: requiredNumericTransformer })
  originalAmount!: number;

  @Column({ type: 'numeric', precision: 12, scale: 2, name: 'paid_amount', default: 0, transformer: requiredNumericTransformer })
  paidAmount!: number;

  @Column({ type: 'numeric', precision: 12, scale: 2, name: 'outstanding_amount', default: 0, transformer: requiredNumericTransformer })
  outstandingAmount!: number;

  @Column({ type: 'bigint', name: 'due_date', nullable: true, transformer: unixTimestampTransformer })
  dueDate!: number | null;

  @Column({ type: 'varchar', length: 50, default: 'Pending' })
  status!: string; // 'Pending', 'Partially Paid', 'Overdue', 'Settled'

  @Column({ type: 'int', name: 'reminder_count', default: 0 })
  reminderCount!: number;

  @Column({ type: 'bigint', name: 'last_reminder_date', nullable: true, transformer: unixTimestampTransformer })
  lastReminderDate!: number | null;

  @Column({ type: 'text', nullable: true })
  notes!: string | null;

  @Column({ type: 'boolean', name: 'is_deleted', default: false })
  isDeleted!: boolean;

  @Column({ type: 'uuid', name: 'created_by', nullable: true })
  createdBy!: string | null;

  @Column({ type: 'uuid', name: 'updated_by', nullable: true })
  updatedBy!: string | null;

  @Column({
    type: 'bigint',
    name: 'created_date',
    transformer: unixTimestampTransformer,
  })
  createdDate!: number;

  @Column({
    type: 'bigint',
    name: 'updated_date',
    transformer: unixTimestampTransformer,
  })
  updatedDate!: number;
}

