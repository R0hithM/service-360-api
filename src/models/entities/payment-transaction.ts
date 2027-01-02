import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { unixTimestampTransformer } from '../../utils/unix-time';
import { numericTransformer, requiredNumericTransformer } from '../../utils/numeric';

@Entity({ name: 'payment_transactions' })
@Index('idx_payment_transactions_org', ['organizationId'])
@Index('idx_payment_transactions_cust', ['customerId'])
@Index('idx_payment_transactions_date', ['paymentDate'])
@Index('idx_payment_transactions_org_date', ['organizationId', 'paymentDate'], { where: 'is_deleted = FALSE' })
@Index('idx_payment_transactions_receipt', ['receiptNumber'])
export class PaymentTransaction {
  @PrimaryGeneratedColumn('uuid', { name: 'payment_transaction_id' })
  paymentTransactionId!: string;

  @Column({ type: 'uuid', name: 'organization_id' })
  organizationId!: string;

  @Column({ type: 'varchar', length: 50, name: 'receipt_number' })
  receiptNumber!: string;

  @Column({ type: 'uuid', name: 'customer_id', nullable: true })
  customerId!: string | null;

  @Column({ type: 'varchar', length: 255, name: 'customer_name' })
  customerName!: string;

  @Column({ type: 'varchar', length: 50, name: 'customer_phone', nullable: true })
  customerPhone!: string | null;

  @Column({ type: 'bigint', name: 'payment_date', transformer: unixTimestampTransformer })
  paymentDate!: number;

  @Column({ type: 'varchar', length: 50, name: 'payment_mode', default: 'Cash' })
  paymentMode!: string;

  @Column({ type: 'varchar', length: 100, name: 'transaction_reference', nullable: true })
  transactionReference!: string | null;

  @Column({ type: 'numeric', precision: 12, scale: 2, name: 'total_amount', default: 0, transformer: requiredNumericTransformer })
  totalAmount!: number;

  @Column({ type: 'numeric', precision: 12, scale: 2, name: 'allocated_amount', default: 0, transformer: requiredNumericTransformer })
  allocatedAmount!: number;

  @Column({ type: 'numeric', precision: 12, scale: 2, name: 'unallocated_amount', default: 0, transformer: requiredNumericTransformer })
  unallocatedAmount!: number;

  @Column({ type: 'bigint', name: 'next_promised_date', nullable: true, transformer: unixTimestampTransformer })
  nextPromisedDate!: number | null;

  @Column({ type: 'uuid', name: 'collected_by', nullable: true })
  collectedBy!: string | null;

  @Column({ type: 'varchar', length: 255, name: 'collected_by_name', nullable: true })
  collectedByName!: string | null;

  @Column({ type: 'numeric', precision: 12, scale: 2, name: 'cash_handed_over', nullable: true, transformer: numericTransformer })
  cashHandedOver!: number | null;

  @Column({ type: 'numeric', precision: 12, scale: 2, name: 'office_verified_cash', nullable: true, transformer: numericTransformer })
  officeVerifiedCash!: number | null;

  @Column({ type: 'numeric', precision: 12, scale: 2, name: 'cash_shortfall', nullable: true, transformer: numericTransformer })
  cashShortfall!: number | null;

  @Column({ type: 'varchar', length: 255, name: 'shortfall_reason', nullable: true })
  shortfallReason!: string | null;

  @Column({ type: 'text', nullable: true })
  notes!: string | null;

  @Column({ type: 'varchar', length: 50, default: 'Completed' })
  status!: string; // 'Completed', 'Reversed', 'Cancelled'

  @Column({ type: 'text', name: 'reversal_reason', nullable: true })
  reversalReason!: string | null;

  @Column({ type: 'bigint', name: 'reversal_date', nullable: true, transformer: unixTimestampTransformer })
  reversalDate!: number | null;

  @Column({ type: 'uuid', name: 'reversed_by', nullable: true })
  reversedBy!: string | null;

  @Column({ type: 'boolean', name: 'is_deleted', default: false })
  isDeleted!: boolean;

  @Column({ type: 'numeric', precision: 12, scale: 2, name: 'gst_amount', default: 0, transformer: requiredNumericTransformer })
  gstAmount?: number;

  @Column({ type: 'varchar', length: 50, name: 'import_source', nullable: true })
  importSource?: string | null;

  @Column({ type: 'varchar', length: 120, name: 'external_ref', nullable: true })
  externalRef?: string | null;

  @Column({ type: 'boolean', name: 'is_historical', default: false })
  isHistorical?: boolean;

  @Column({ type: 'uuid', name: 'created_by', nullable: true })
  createdBy!: string | null;

  @Column({ type: 'uuid', name: 'updated_by', nullable: true })
  updatedBy!: string | null;

  @Column({ type: 'bigint', name: 'created_date', transformer: unixTimestampTransformer })
  createdDate!: number;

  @Column({ type: 'bigint', name: 'updated_date', transformer: unixTimestampTransformer })
  updatedDate!: number;
}
