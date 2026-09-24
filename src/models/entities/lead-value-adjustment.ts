import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { requiredNumericTransformer } from '../../utils/numeric';
import { unixTimestampTransformer } from '../../utils/unix-time';

/**
 * Deal-value negotiation history. Reason tags include Customer Budget
 * Request, Competitive Match, Festival Offer, Bulk / Quantity Discount,
 * Other.
 */
@Entity({ name: 'lead_value_adjustments' })
@Index('idx_lead_value_adjustments_organization_id', ['organizationId'])
@Index('idx_lead_value_adjustments_lead', ['leadId', 'createdDate'])
export class LeadValueAdjustment {
  @PrimaryGeneratedColumn('uuid', { name: 'lead_value_adjustment_id' })
  leadValueAdjustmentId!: string;

  @Column({ type: 'uuid', name: 'organization_id' })
  organizationId!: string;

  @Column({ type: 'uuid', name: 'lead_id' })
  leadId!: string;

  @Column({
    type: 'numeric',
    precision: 12,
    scale: 2,
    name: 'catalog_mrp',
    transformer: requiredNumericTransformer,
  })
  catalogMrp!: number;

  @Column({
    type: 'numeric',
    precision: 12,
    scale: 2,
    name: 'previous_value',
    transformer: requiredNumericTransformer,
  })
  previousValue!: number;

  @Column({
    type: 'numeric',
    precision: 12,
    scale: 2,
    name: 'new_value',
    transformer: requiredNumericTransformer,
  })
  newValue!: number;

  @Column({
    type: 'numeric',
    precision: 6,
    scale: 2,
    default: 0,
    name: 'discount_percent',
    transformer: requiredNumericTransformer,
  })
  discountPercent!: number;

  @Column({ type: 'varchar', length: 128, nullable: true })
  reason!: string | null;

  @Column({ type: 'text', nullable: true })
  note!: string | null;

  @Column({ type: 'uuid', name: 'created_by', nullable: true })
  createdBy!: string | null;

  @Column({ type: 'bigint', name: 'created_date', transformer: unixTimestampTransformer })
  createdDate!: number;

  @Column({ type: 'bigint', name: 'updated_date', transformer: unixTimestampTransformer })
  updatedDate!: number;
}
