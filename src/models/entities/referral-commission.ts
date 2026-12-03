import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { requiredNumericTransformer } from '../../utils/numeric';
import { unixTimestampTransformer } from '../../utils/unix-time';

export type ReferralCommissionStatus =
  | 'Pending'
  | 'Approved'
  | 'Completed'
  | 'Paid'
  | 'On Hold'
  | 'Reversed';

@Entity({ name: 'referral_commissions' })
@Index('uq_ref_comm_org_inv_line', ['organizationId', 'invoiceId', 'invoiceLineKey'], {
  unique: true,
})
@Index('idx_ref_comm_org_referral', ['organizationId', 'referralId'])
@Index('idx_ref_comm_org_status', ['organizationId', 'status'])
@Index('idx_ref_comm_invoice', ['organizationId', 'invoiceId'])
export class ReferralCommission {
  @PrimaryGeneratedColumn('uuid', { name: 'referral_commission_id' })
  referralCommissionId!: string;

  @Column({ type: 'uuid', name: 'organization_id' })
  organizationId!: string;

  @Column({ type: 'uuid', name: 'referral_id' })
  referralId!: string;

  @Column({ type: 'uuid', name: 'customer_id', nullable: true })
  customerId!: string | null;

  @Column({ type: 'uuid', name: 'invoice_id', nullable: true })
  invoiceId!: string | null;

  @Column({ type: 'varchar', length: 100, name: 'invoice_number', nullable: true })
  invoiceNumber!: string | null;

  @Column({ type: 'uuid', name: 'customer_product_id', nullable: true })
  customerProductId!: string | null;

  @Column({ type: 'uuid', name: 'product_id', nullable: true })
  productId!: string | null;

  @Column({ type: 'varchar', length: 255, name: 'product_name' })
  productName!: string;

  @Column({ type: 'varchar', length: 100, nullable: true })
  sku!: string | null;

  @Column({ type: 'varchar', length: 100, name: 'invoice_line_key' })
  invoiceLineKey!: string;

  @Column({
    type: 'numeric',
    precision: 12,
    scale: 2,
    default: 1,
    transformer: requiredNumericTransformer,
  })
  quantity!: number;

  @Column({
    type: 'numeric',
    name: 'unit_selling_price',
    precision: 12,
    scale: 2,
    default: 0,
    transformer: requiredNumericTransformer,
  })
  unitSellingPrice!: number;

  @Column({
    type: 'numeric',
    name: 'taxable_value',
    precision: 12,
    scale: 2,
    default: 0,
    transformer: requiredNumericTransformer,
  })
  taxableValue!: number;

  @Column({ type: 'varchar', length: 20, name: 'commission_type' })
  commissionType!: 'Fixed Amount' | 'Percentage';

  @Column({
    type: 'numeric',
    name: 'commission_rate_or_amount',
    precision: 12,
    scale: 2,
    default: 0,
    transformer: requiredNumericTransformer,
  })
  commissionRateOrAmount!: number;

  @Column({
    type: 'numeric',
    name: 'commission_amount',
    precision: 12,
    scale: 2,
    default: 0,
    transformer: requiredNumericTransformer,
  })
  commissionAmount!: number;

  @Column({ type: 'varchar', length: 20, default: 'Pending' })
  status!: ReferralCommissionStatus;

  @Column({ type: 'uuid', name: 'approved_by', nullable: true })
  approvedBy!: string | null;

  @Column({
    type: 'bigint',
    name: 'approved_at',
    nullable: true,
    transformer: unixTimestampTransformer,
  })
  approvedAt!: number | null;

  @Column({
    type: 'bigint',
    name: 'paid_at',
    nullable: true,
    transformer: unixTimestampTransformer,
  })
  paidAt!: number | null;

  @Column({ type: 'varchar', length: 50, name: 'payment_mode', nullable: true })
  paymentMode!: string | null;

  @Column({ type: 'varchar', length: 150, name: 'payment_reference', nullable: true })
  paymentReference!: string | null;

  @Column({ type: 'text', name: 'payment_notes', nullable: true })
  paymentNotes!: string | null;

  @Column({
    type: 'bigint',
    name: 'reversed_at',
    nullable: true,
    transformer: unixTimestampTransformer,
  })
  reversedAt!: number | null;

  @Column({ type: 'text', name: 'reversal_reason', nullable: true })
  reversalReason!: string | null;

  @Column({ type: 'uuid', name: 'reversed_by', nullable: true })
  reversedBy!: string | null;

  @Column({ type: 'varchar', length: 30, name: 'sale_date' })
  saleDate!: string;

  @Column({ type: 'uuid', name: 'created_by', nullable: true })
  createdBy!: string | null;

  @Column({ type: 'uuid', name: 'updated_by', nullable: true })
  updatedBy!: string | null;

  @Column({ type: 'bigint', name: 'created_date', transformer: unixTimestampTransformer })
  createdDate!: number;

  @Column({ type: 'bigint', name: 'updated_date', transformer: unixTimestampTransformer })
  updatedDate!: number;
}
