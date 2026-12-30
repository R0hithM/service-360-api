import { Column, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import { QuotationStatus } from './simple-masters';
import { requiredNumericTransformer } from '../../utils/numeric';
import { unixTimestampTransformer } from '../../utils/unix-time';

/**
 * One row per sales quotation. `code` is the human-readable id (QT00001)
 * allocated from organization_code_sequences exactly like leads and
 * customers. Customer name, phone, and address are snapshotted so a quote can
 * exist before a customer record does. Header money columns are denormalized
 * so list views never sum lines. gst_option/extra_discount_type are
 * app-owned VARCHAR flags, not masters. Status is data-driven through the
 * quotation_statuses master. List views hide rows where isDeleted is TRUE.
 */
@Entity({ name: 'quotations' })
@Index('uq_quotations_org_id', ['organizationId', 'quotationId'], { unique: true })
@Index('uq_quotations_org_code', ['organizationId', 'code'], { unique: true })
@Index('idx_quotations_organization_id', ['organizationId'])
@Index('idx_quotations_org_created', ['organizationId', 'createdDate'])
@Index('idx_quotations_org_status', ['organizationId', 'quotationStatusId'])
@Index('idx_quotations_org_quote_date', ['organizationId', 'quoteDate'])
@Index('idx_quotations_org_phone', ['organizationId', 'customerPhone'])
@Index('idx_quotations_customer', ['customerId'])
@Index('idx_quotations_lead', ['leadId'])
@Index('idx_quotations_referral', ['organizationId', 'referralId'], {
  where: 'referral_id IS NOT NULL',
})
export class Quotation {
  @PrimaryGeneratedColumn('uuid', { name: 'quotation_id' })
  quotationId!: string;

  @Column({ type: 'uuid', name: 'organization_id' })
  organizationId!: string;

  @Column({ type: 'varchar', length: 50 })
  code!: string;

  /** Optional link when the quote is raised for an existing customer. */
  @Column({ type: 'uuid', name: 'customer_id', nullable: true })
  customerId!: string | null;

  @Column({ type: 'varchar', length: 255, name: 'customer_name' })
  customerName!: string;

  @Column({ type: 'varchar', length: 20, name: 'customer_phone' })
  customerPhone!: string;

  @Column({ type: 'text', nullable: true })
  address!: string | null;

  @Column({ type: 'varchar', length: 20, name: 'source_type', default: 'lead_source' })
  sourceType!: 'lead_source' | 'referral';

  @Column({ type: 'uuid', name: 'lead_source_id', nullable: true })
  leadSourceId!: string | null;

  @Column({ type: 'uuid', name: 'referral_id', nullable: true })
  referralId!: string | null;

  /** Required by the API when the source is a reference person. */
  @Column({ type: 'varchar', length: 255, name: 'referrer_name', nullable: true })
  referrerName!: string | null;

  @Column({ type: 'varchar', length: 20, name: 'referrer_phone', nullable: true })
  referrerPhone!: string | null;

  /** Set when the quotation is started from a lead. */
  @Column({ type: 'uuid', name: 'lead_id', nullable: true })
  leadId!: string | null;

  @Column({ type: 'bigint', name: 'quote_date', transformer: unixTimestampTransformer })
  quoteDate!: number;

  @Column({ type: 'bigint', name: 'valid_until', transformer: unixTimestampTransformer })
  validUntil!: number;

  @Column({ type: 'varchar', length: 10, name: 'gst_option', default: 'excluded' })
  gstOption!: string;

  @Column({ type: 'varchar', length: 10, name: 'extra_discount_type', default: 'amount' })
  extraDiscountType!: string;

  /** Quotation-level discount input, interpreted with extraDiscountType. */
  @Column({
    type: 'numeric',
    precision: 12,
    scale: 2,
    default: 0,
    name: 'extra_discount_value',
    transformer: requiredNumericTransformer,
  })
  extraDiscountValue!: number;

  @Column({
    type: 'numeric',
    precision: 12,
    scale: 2,
    default: 0,
    name: 'gross_mrp',
    transformer: requiredNumericTransformer,
  })
  grossMrp!: number;

  @Column({
    type: 'numeric',
    precision: 12,
    scale: 2,
    default: 0,
    name: 'item_discount_amount',
    transformer: requiredNumericTransformer,
  })
  itemDiscountAmount!: number;

  /** Rupee value of the quotation-level discount (extraDiscountValue applied). */
  @Column({
    type: 'numeric',
    precision: 12,
    scale: 2,
    default: 0,
    name: 'overall_discount_amount',
    transformer: requiredNumericTransformer,
  })
  overallDiscountAmount!: number;

  @Column({
    type: 'numeric',
    precision: 12,
    scale: 2,
    default: 0,
    name: 'net_taxable_amount',
    transformer: requiredNumericTransformer,
  })
  netTaxableAmount!: number;

  @Column({
    type: 'numeric',
    precision: 12,
    scale: 2,
    default: 0,
    name: 'tax_amount',
    transformer: requiredNumericTransformer,
  })
  taxAmount!: number;

  @Column({
    type: 'numeric',
    precision: 12,
    scale: 2,
    default: 0,
    name: 'cgst_amount',
    transformer: requiredNumericTransformer,
  })
  cgstAmount!: number;

  @Column({
    type: 'numeric',
    precision: 12,
    scale: 2,
    default: 0,
    name: 'sgst_amount',
    transformer: requiredNumericTransformer,
  })
  sgstAmount!: number;

  @Column({
    type: 'numeric',
    precision: 12,
    scale: 2,
    default: 0,
    name: 'igst_amount',
    transformer: requiredNumericTransformer,
  })
  igstAmount!: number;

  /** May be negative (grandTotal minus the unrounded net taxable + tax). */
  @Column({
    type: 'numeric',
    precision: 12,
    scale: 2,
    default: 0,
    name: 'round_off',
    transformer: requiredNumericTransformer,
  })
  roundOff!: number;

  @Column({
    type: 'numeric',
    precision: 12,
    scale: 2,
    default: 0,
    name: 'grand_total',
    transformer: requiredNumericTransformer,
  })
  grandTotal!: number;

  @Column({ type: 'uuid', name: 'quotation_status_id' })
  quotationStatusId!: string;

  /** quotation_statuses master row backing quotation_status_id (joined for DTOs). */
  @ManyToOne(() => QuotationStatus, { createForeignKeyConstraints: false })
  @JoinColumn({ name: 'quotation_status_id' })
  quotationStatus?: QuotationStatus | null;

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
