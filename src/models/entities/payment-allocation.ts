import { Column, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import { unixTimestampTransformer } from '../../utils/unix-time';
import { requiredNumericTransformer } from '../../utils/numeric';
import { PaymentTransaction } from './payment-transaction';
import { Invoice } from './invoice';

@Entity({ name: 'payment_allocations' })
@Index('idx_allocations_payment', ['paymentTransactionId'])
@Index('idx_allocations_invoice', ['invoiceId'])
@Index('idx_allocations_org', ['organizationId'])
export class PaymentAllocation {
  @PrimaryGeneratedColumn('uuid', { name: 'allocation_id' })
  allocationId!: string;

  @Column({ type: 'uuid', name: 'organization_id' })
  organizationId!: string;

  @Column({ type: 'uuid', name: 'payment_transaction_id' })
  paymentTransactionId!: string;

  @ManyToOne(() => PaymentTransaction, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'payment_transaction_id' })
  paymentTransaction?: PaymentTransaction;

  @Column({ type: 'uuid', name: 'invoice_id' })
  invoiceId!: string;

  @ManyToOne(() => Invoice, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'invoice_id' })
  invoice?: Invoice;

  @Column({ type: 'numeric', precision: 12, scale: 2, name: 'allocated_amount', transformer: requiredNumericTransformer })
  allocatedAmount!: number;

  @Column({ type: 'numeric', precision: 12, scale: 2, name: 'previous_balance_due', transformer: requiredNumericTransformer })
  previousBalanceDue!: number;

  @Column({ type: 'numeric', precision: 12, scale: 2, name: 'new_balance_due', transformer: requiredNumericTransformer })
  newBalanceDue!: number;

  @Column({ type: 'text', nullable: true })
  notes!: string | null;

  @Column({ type: 'bigint', name: 'created_date', transformer: unixTimestampTransformer })
  createdDate!: number;
}
