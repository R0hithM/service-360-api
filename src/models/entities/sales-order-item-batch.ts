import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { requiredNumericTransformer } from '../../utils/numeric';
import { unixTimestampTransformer } from '../../utils/unix-time';

@Entity({ name: 'sales_order_item_batches' })
@Index('idx_soib_org_order', ['organizationId', 'salesOrderId'])
@Index('idx_soib_item', ['salesOrderItemId'])
@Index('idx_soib_batch', ['batchId'])
export class SalesOrderItemBatch {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'uuid', name: 'organization_id' })
  organizationId!: string;

  @Column({ type: 'uuid', name: 'sales_order_id' })
  salesOrderId!: string;

  @Column({ type: 'uuid', name: 'sales_order_item_id' })
  salesOrderItemId!: string;

  @Column({ type: 'uuid', name: 'batch_id' })
  batchId!: string;

  @Column({ type: 'varchar', length: 100, name: 'batch_number' })
  batchNumber!: string;

  @Column({ type: 'date', name: 'manufacturing_date', nullable: true })
  manufacturingDate!: string | null;

  @Column({ type: 'date', name: 'expiry_date', nullable: true })
  expiryDate!: string | null;

  @Column({ type: 'int' })
  quantity!: number;

  @Column({
    type: 'numeric',
    precision: 12,
    scale: 2,
    default: 0,
    name: 'unit_cost',
    transformer: requiredNumericTransformer,
  })
  unitCost!: number;

  @Column({ type: 'bigint', name: 'created_date', transformer: unixTimestampTransformer })
  createdDate!: number;
}
