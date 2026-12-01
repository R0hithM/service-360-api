import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { requiredNumericTransformer } from '../../utils/numeric';
import { unixTimestampTransformer } from '../../utils/unix-time';

/**
 * One payment received from the customer against a sales order (partial or
 * multiple payments allowed). Every insert/delete recomputes the header
 * amountPaid / balanceDue in the same transaction.
 */
@Entity({ name: 'sales_order_payments' })
@Index('idx_sales_order_payments_organization_id', ['organizationId'])
@Index('idx_sales_order_payments_sales_order', ['salesOrderId', 'paymentDate'])
@Index('idx_sales_order_payments_org_date', ['organizationId', 'paymentDate'])
export class SalesOrderPayment {
  @PrimaryGeneratedColumn('uuid', { name: 'sales_order_payment_id' })
  salesOrderPaymentId!: string;

  @Column({ type: 'uuid', name: 'organization_id' })
  organizationId!: string;

  @Column({ type: 'uuid', name: 'sales_order_id' })
  salesOrderId!: string;

  @Column({ type: 'uuid', name: 'payment_mode_id' })
  paymentModeId!: string;

  @Column({
    type: 'numeric',
    precision: 12,
    scale: 2,
    name: 'amount',
    transformer: requiredNumericTransformer,
  })
  amount!: number;

  @Column({ type: 'bigint', name: 'payment_date', transformer: unixTimestampTransformer })
  paymentDate!: number;

  /** UTR / cheque / transaction id. */
  @Column({ type: 'varchar', length: 100, name: 'reference_no', nullable: true })
  referenceNo!: string | null;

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
