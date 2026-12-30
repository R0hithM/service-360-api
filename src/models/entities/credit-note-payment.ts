import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { requiredNumericTransformer } from '../../utils/numeric';
import { unixTimestampTransformer } from '../../utils/unix-time';

/**
 * Individual deposit / installment payment recorded against a Credit Note (`CNP-00001`).
 * Allows a customer to pay multiple installments (e.g., 10% + 10%) before final invoice conversion,
 * preserving each payment's exact date/time, payment mode, reference number, and receipt number.
 */
@Entity({ name: 'credit_note_payments' })
@Index('uq_cnp_org_receipt', ['organizationId', 'receiptNumber'], { unique: true })
@Index('idx_cnp_org_cn', ['organizationId', 'creditNoteId'])
@Index('idx_cnp_org_date', ['organizationId', 'paymentDate'])
export class CreditNotePayment {
  @PrimaryGeneratedColumn('uuid', { name: 'payment_id' })
  paymentId!: string;

  @Column({ type: 'uuid', name: 'organization_id' })
  organizationId!: string;

  @Column({ type: 'uuid', name: 'credit_note_id' })
  creditNoteId!: string;

  @Column({ type: 'varchar', length: 50, name: 'receipt_number' })
  receiptNumber!: string;

  @Column({
    type: 'numeric',
    precision: 12,
    scale: 2,
    transformer: requiredNumericTransformer,
  })
  amount!: number;

  @Column({ type: 'uuid', name: 'payment_mode_id', nullable: true })
  paymentModeId!: string | null;

  @Column({ type: 'varchar', length: 50, name: 'payment_mode' })
  paymentMode!: string;

  @Column({ type: 'varchar', length: 100, name: 'reference_no', nullable: true })
  referenceNo!: string | null;

  @Column({ type: 'bigint', name: 'payment_date', transformer: unixTimestampTransformer })
  paymentDate!: number;

  @Column({ type: 'text', nullable: true })
  notes!: string | null;

  @Column({ type: 'boolean', name: 'is_deleted', default: false })
  isDeleted!: boolean;

  @Column({ type: 'uuid', name: 'created_by', nullable: true })
  createdBy!: string | null;

  @Column({ type: 'bigint', name: 'created_date', transformer: unixTimestampTransformer })
  createdDate!: number;

  @Column({ type: 'uuid', name: 'updated_by', nullable: true })
  updatedBy!: string | null;

  @Column({ type: 'bigint', name: 'updated_date', transformer: unixTimestampTransformer })
  updatedDate!: number;
}
