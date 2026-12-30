import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { requiredNumericTransformer } from '../../utils/numeric';
import { unixTimestampTransformer } from '../../utils/unix-time';

/**
 * Outbound refund & settlement record (`RFD-00001`).
 * Tracks refunds returned directly from a Credit Note (`credit_note`)
 * or from Customer Advance Payments (`advance_payment`), plus any eligible
 * received portion retained into the customer's general advance pool.
 */
@Entity({ name: 'customer_refunds' })
@Index('uq_customer_refunds_org_id', ['organizationId', 'refundId'], { unique: true })
@Index('uq_customer_refunds_org_code', ['organizationId', 'code'], { unique: true })
@Index('idx_customer_refunds_org', ['organizationId'])
@Index('idx_customer_refunds_org_date', ['organizationId', 'refundDate'], { where: 'is_deleted = FALSE' })
export class CustomerRefund {
  @PrimaryGeneratedColumn('uuid', { name: 'refund_id' })
  refundId!: string;

  @Column({ type: 'uuid', name: 'organization_id' })
  organizationId!: string;

  @Column({ type: 'varchar', length: 40 })
  code!: string;

  @Column({ type: 'uuid', name: 'customer_id', nullable: true })
  customerId!: string | null;

  /** 'credit_note' | 'advance_payment' */
  @Column({ type: 'varchar', length: 30, name: 'refund_source' })
  refundSource!: string;

  @Column({ type: 'uuid', name: 'credit_note_id', nullable: true })
  creditNoteId!: string | null;

  @Column({ type: 'uuid', name: 'source_invoice_id', nullable: true })
  sourceInvoiceId!: string | null;

  @Column({
    type: 'numeric',
    precision: 12,
    scale: 2,
    default: 0,
    name: 'requested_amount',
    transformer: requiredNumericTransformer,
  })
  requestedAmount!: number;

  @Column({
    type: 'numeric',
    precision: 12,
    scale: 2,
    default: 0,
    name: 'refund_amount',
    transformer: requiredNumericTransformer,
  })
  refundAmount!: number;

  @Column({
    type: 'numeric',
    precision: 12,
    scale: 2,
    default: 0,
    name: 'retained_to_advance_amount',
    transformer: requiredNumericTransformer,
  })
  retainedToAdvanceAmount!: number;

  @Column({
    type: 'numeric',
    precision: 12,
    scale: 2,
    default: 0,
    name: 'unsettled_balance_snapshot',
    transformer: requiredNumericTransformer,
  })
  unsettledBalanceSnapshot!: number;

  @Column({
    type: 'numeric',
    precision: 12,
    scale: 2,
    default: 0,
    name: 'eligible_before',
    transformer: requiredNumericTransformer,
  })
  eligibleBefore!: number;

  @Column({
    type: 'numeric',
    precision: 12,
    scale: 2,
    default: 0,
    name: 'eligible_after',
    transformer: requiredNumericTransformer,
  })
  eligibleAfter!: number;

  @Column({ type: 'uuid', name: 'payment_mode_id', nullable: true })
  paymentModeId!: string | null;

  @Column({ type: 'varchar', length: 100, name: 'payment_mode' })
  paymentMode!: string;

  @Column({ type: 'varchar', length: 120, name: 'reference_no', nullable: true })
  referenceNo!: string | null;

  @Column({ type: 'bigint', name: 'refund_date', transformer: unixTimestampTransformer })
  refundDate!: number;

  @Column({ type: 'text', nullable: true })
  notes!: string | null;

  /** 'Completed' | 'Reversed' | 'Cancelled' */
  @Column({ type: 'varchar', length: 30, default: 'Completed' })
  status!: string;

  @Column({ type: 'varchar', length: 100, name: 'idempotency_key', nullable: true })
  idempotencyKey!: string | null;

  @Column({ type: 'boolean', name: 'is_deleted', default: false })
  isDeleted!: boolean;

  @Column({ type: 'uuid', name: 'created_by', nullable: true })
  createdBy!: string | null;

  @Column({ type: 'uuid', name: 'updated_by', nullable: true })
  updatedBy!: string | null;

  @Column({ type: 'bigint', name: 'created_date', transformer: unixTimestampTransformer })
  createdDate!: number;

  @Column({ type: 'bigint', name: 'updated_date', transformer: unixTimestampTransformer })
  updatedDate!: number;
}
