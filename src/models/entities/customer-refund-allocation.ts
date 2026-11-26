import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { requiredNumericTransformer } from '../../utils/numeric';
import { unixTimestampTransformer } from '../../utils/unix-time';

/**
 * Per-source allocation breakdown for an Advance Refund (`Pay to Customer`),
 * linking each payout cleanly to Direct Credit Notes, Retained Product CN Advances,
 * or Unallocated Payment Transactions.
 */
@Entity({ name: 'customer_refund_allocations' })
@Index('idx_refund_alloc_org', ['organizationId'])
@Index('idx_refund_alloc_refund', ['refundId'])
export class CustomerRefundAllocation {
  @PrimaryGeneratedColumn('uuid', { name: 'allocation_id' })
  allocationId!: string;

  @Column({ type: 'uuid', name: 'organization_id' })
  organizationId!: string;

  @Column({ type: 'uuid', name: 'refund_id' })
  refundId!: string;

  /** 'direct_credit_note' | 'retained_product_cn' | 'unallocated_payment_txn' */
  @Column({ type: 'varchar', length: 30, name: 'source_type' })
  sourceType!: string;

  @Column({ type: 'uuid', name: 'credit_note_id', nullable: true })
  creditNoteId!: string | null;

  @Column({ type: 'uuid', name: 'payment_transaction_id', nullable: true })
  paymentTransactionId!: string | null;

  @Column({
    type: 'numeric',
    precision: 12,
    scale: 2,
    name: 'allocated_amount',
    transformer: requiredNumericTransformer,
  })
  allocatedAmount!: number;

  @Column({ type: 'bigint', name: 'created_date', transformer: unixTimestampTransformer })
  createdDate!: number;
}
