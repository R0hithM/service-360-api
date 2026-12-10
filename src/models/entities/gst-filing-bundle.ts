import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { requiredNumericTransformer } from '../../utils/numeric';
import { unixTimestampTransformer } from '../../utils/unix-time';

@Entity({ name: 'gst_filing_bundles' })
@Index('uq_gst_filing_bundles_org_code', ['organizationId', 'bundleCode'], { unique: true })
@Index('idx_gst_filing_bundles_org_period', ['organizationId', 'returnPeriod'])
@Index('idx_gst_filing_bundles_org_status', ['organizationId', 'filingStatus'])
export class GstFilingBundle {
  @PrimaryGeneratedColumn('uuid', { name: 'bundle_id' })
  bundleId!: string;

  @Column({ type: 'uuid', name: 'organization_id' })
  organizationId!: string;

  @Column({ type: 'varchar', length: 60, name: 'bundle_code' })
  bundleCode!: string;

  @Column({ type: 'varchar', length: 180 })
  title!: string;

  /** 'B2B' | 'B2C' | 'MIXED' */
  @Column({ type: 'varchar', length: 20, default: 'B2C' })
  segment!: string;

  /** 'YYYY-MM' */
  @Column({ type: 'varchar', length: 10, name: 'return_period' })
  returnPeriod!: string;

  /** 'Draft' | 'Filed' */
  @Column({ type: 'varchar', length: 20, name: 'filing_status', default: 'Filed' })
  filingStatus!: string;

  @Column({
    type: 'bigint',
    name: 'filing_date',
    nullable: true,
    transformer: unixTimestampTransformer,
  })
  filingDate!: number | null;

  @Column({ type: 'varchar', length: 120, name: 'arn_reference', nullable: true })
  arnReference!: string | null;

  @Column({ type: 'text', nullable: true })
  notes!: string | null;

  @Column({ type: 'int', name: 'invoice_count', default: 0 })
  invoiceCount!: number;

  @Column({
    type: 'numeric',
    precision: 14,
    scale: 2,
    default: 0,
    name: 'taxable_amount',
    transformer: requiredNumericTransformer,
  })
  taxableAmount!: number;

  @Column({
    type: 'numeric',
    precision: 14,
    scale: 2,
    default: 0,
    name: 'cgst_amount',
    transformer: requiredNumericTransformer,
  })
  cgstAmount!: number;

  @Column({
    type: 'numeric',
    precision: 14,
    scale: 2,
    default: 0,
    name: 'sgst_amount',
    transformer: requiredNumericTransformer,
  })
  sgstAmount!: number;

  @Column({
    type: 'numeric',
    precision: 14,
    scale: 2,
    default: 0,
    name: 'igst_amount',
    transformer: requiredNumericTransformer,
  })
  igstAmount!: number;

  @Column({
    type: 'numeric',
    precision: 14,
    scale: 2,
    default: 0,
    name: 'tax_amount',
    transformer: requiredNumericTransformer,
  })
  taxAmount!: number;

  @Column({
    type: 'numeric',
    precision: 14,
    scale: 2,
    default: 0,
    name: 'grand_total',
    transformer: requiredNumericTransformer,
  })
  grandTotal!: number;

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
