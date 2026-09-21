import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { requiredNumericTransformer } from '../../utils/numeric';
import { unixTimestampTransformer } from '../../utils/unix-time';

/**
 * Product interest line on a lead. unitMrp is a snapshot of products.mrp at
 * the time the line was added; lineMrp is a DB-generated stored column
 * (quantity * unit_mrp) and is never written by the application.
 */
@Entity({ name: 'lead_products' })
@Index('uq_lead_products_lead_product', ['leadId', 'productId'], { unique: true })
@Index('idx_lead_products_organization_id', ['organizationId'])
@Index('idx_lead_products_lead', ['organizationId', 'leadId'])
@Index('idx_lead_products_product', ['organizationId', 'productId'])
export class LeadProduct {
  @PrimaryGeneratedColumn('uuid', { name: 'lead_product_id' })
  leadProductId!: string;

  @Column({ type: 'uuid', name: 'organization_id' })
  organizationId!: string;

  @Column({ type: 'uuid', name: 'lead_id' })
  leadId!: string;

  @Column({ type: 'uuid', name: 'product_id' })
  productId!: string;

  @Column({ type: 'int' })
  quantity!: number;

  @Column({
    type: 'numeric',
    precision: 12,
    scale: 2,
    name: 'unit_mrp',
    transformer: requiredNumericTransformer,
  })
  unitMrp!: number;

  /** DB-generated stored column — read-only from the application's side. */
  @Column({
    type: 'numeric',
    precision: 12,
    scale: 2,
    name: 'line_mrp',
    insert: false,
    update: false,
    transformer: requiredNumericTransformer,
  })
  lineMrp!: number;

  @Column({ type: 'bigint', name: 'created_date', transformer: unixTimestampTransformer })
  createdDate!: number;

  @Column({
    type: 'bigint',
    name: 'updated_date',
    nullable: true,
    transformer: unixTimestampTransformer,
  })
  updatedDate!: number | null;
}
