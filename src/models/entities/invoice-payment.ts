import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { unixTimestampTransformer } from '../../utils/unix-time';
import { requiredNumericTransformer } from '../../utils/numeric';

@Entity({ name: 'invoice_payments' })
@Index('idx_invoice_payments_org', ['organizationId'])
@Index('idx_invoice_payments_invoice', ['invoiceId'])
@Index('idx_invoice_payments_customer', ['customerId'])
@Index('idx_invoice_payments_org_date', ['organizationId', 'paymentDate'], { where: 'is_reversed = FALSE' })
export class InvoicePayment {
  @PrimaryGeneratedColumn('uuid', { name: 'payment_id' })
  paymentId!: string;

  @Column({ type: 'uuid', name: 'organization_id' })
  organizationId!: string;

  @Column({ type: 'uuid', name: 'invoice_id' })
  invoiceId!: string;

  @Column({ type: 'uuid', name: 'customer_id', nullable: true })
  customerId!: string | null;

  @Column({ type: 'varchar', length: 50, name: 'payment_mode' })
  paymentMode!: string;

  @Column({ type: 'numeric', precision: 12, scale: 2, transformer: requiredNumericTransformer })
  amount!: number;

  @Column({ type: 'bigint', name: 'payment_date', transformer: unixTimestampTransformer })
  paymentDate!: number;

  @Column({ type: 'varchar', length: 100, name: 'reference_no', nullable: true })
  referenceNo!: string | null;

  @Column({ type: 'uuid', name: 'payment_transaction_id', nullable: true })
  paymentTransactionId!: string | null;

  @Column({ type: 'varchar', length: 50, name: 'receipt_number', nullable: true })
  receiptNumber!: string | null;

  @Column({ type: 'varchar', length: 40, name: 'payment_source', nullable: true })
  paymentSource!: string | null;

  @Column({ type: 'boolean', name: 'is_reversed', default: false })
  isReversed!: boolean;

  @Column({ type: 'text', nullable: true })
  notes!: string | null;

  @Column({ type: 'bigint', name: 'created_date', transformer: unixTimestampTransformer })
  createdDate!: number;

  @Column({ type: 'bigint', name: 'updated_date', transformer: unixTimestampTransformer })
  updatedDate!: number;

  @Column({ type: 'uuid', name: 'created_by', nullable: true })
  createdBy!: string | null;

  @Column({ type: 'uuid', name: 'updated_by', nullable: true })
  updatedBy!: string | null;
}

