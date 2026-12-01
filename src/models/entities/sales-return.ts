import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { requiredNumericTransformer } from '../../utils/numeric';
import { unixTimestampTransformer } from '../../utils/unix-time';

/**
 * One row per product sales return against a completed sales order.
 * `code` is the human-readable return sequence id (SRTN00001) allocated from organization_code_sequences.
 * Linked to the original sales order and customer.
 */
@Entity({ name: 'sales_returns' })
@Index('uq_sales_returns_org_code', ['organizationId', 'code'], { unique: true })
@Index('idx_sales_returns_organization_id', ['organizationId'])
@Index('idx_sales_returns_return_date', ['organizationId', 'returnDate'], { where: 'is_deleted = FALSE' })
@Index('idx_sales_returns_sales_order', ['salesOrderId'])
@Index('idx_sales_returns_customer', ['customerId'])
export class SalesReturn {
  @PrimaryGeneratedColumn('uuid', { name: 'sales_return_id' })
  salesReturnId!: string;

  @Column({ type: 'uuid', name: 'organization_id' })
  organizationId!: string;

  @Column({ type: 'varchar', length: 50 })
  code!: string;

  @Column({ type: 'uuid', name: 'sales_order_id' })
  salesOrderId!: string;

  @Column({ type: 'varchar', length: 50, name: 'sales_order_code' })
  salesOrderCode!: string;

  @Column({ type: 'uuid', name: 'customer_id', nullable: true })
  customerId!: string | null;

  @Column({ type: 'varchar', length: 255, name: 'customer_name' })
  customerName!: string;

  @Column({ type: 'varchar', length: 20, name: 'customer_phone', nullable: true })
  customerPhone!: string | null;

  @Column({ type: 'bigint', name: 'return_date', transformer: unixTimestampTransformer })
  returnDate!: number;

  /** 'Refund' | 'Replacement' | 'Repair' | 'Store Credit' */
  @Column({ type: 'varchar', length: 30, default: 'Refund' })
  resolution!: string;

  @Column({ type: 'uuid', name: 'payment_mode_id', nullable: true })
  paymentModeId!: string | null;

  @Column({ type: 'varchar', length: 100, name: 'refund_reference', nullable: true })
  refundReference!: string | null;

  @Column({
    type: 'numeric',
    precision: 12,
    scale: 2,
    default: 0,
    name: 'total_taxable_amount',
    transformer: requiredNumericTransformer,
  })
  totalTaxableAmount!: number;

  @Column({
    type: 'numeric',
    precision: 12,
    scale: 2,
    default: 0,
    name: 'total_tax_amount',
    transformer: requiredNumericTransformer,
  })
  totalTaxAmount!: number;

  @Column({
    type: 'numeric',
    precision: 12,
    scale: 2,
    default: 0,
    name: 'total_return_amount',
    transformer: requiredNumericTransformer,
  })
  totalReturnAmount!: number;

  @Column({ type: 'varchar', length: 20, default: 'Completed' })
  status!: string;

  @Column({ type: 'text', nullable: true })
  notes!: string | null;

  @Column({ type: 'boolean', name: 'is_deleted', default: false })
  isDeleted!: boolean;

  @Column({ type: 'bigint', name: 'created_date', transformer: unixTimestampTransformer })
  createdDate!: number;

  @Column({ type: 'bigint', name: 'updated_date', transformer: unixTimestampTransformer })
  updatedDate!: number;

  @Column({ type: 'uuid', name: 'created_by', nullable: true })
  createdBy!: string | null;

  @Column({ type: 'uuid', name: 'updated_by', nullable: true })
  updatedBy!: string | null;
}

