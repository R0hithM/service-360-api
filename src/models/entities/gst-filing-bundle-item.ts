import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { unixTimestampTransformer } from '../../utils/unix-time';

@Entity({ name: 'gst_filing_bundle_items' })
@Index('idx_gst_bundle_items_bundle', ['organizationId', 'bundleId'])
@Index('idx_gst_bundle_items_order', ['organizationId', 'salesOrderId'])
export class GstFilingBundleItem {
  @PrimaryGeneratedColumn('uuid', { name: 'bundle_item_id' })
  bundleItemId!: string;

  @Column({ type: 'uuid', name: 'organization_id' })
  organizationId!: string;

  @Column({ type: 'uuid', name: 'bundle_id' })
  bundleId!: string;

  @Column({ type: 'uuid', name: 'sales_order_id' })
  salesOrderId!: string;

  @Column({ type: 'boolean', name: 'is_deleted', default: false })
  isDeleted!: boolean;

  @Column({ type: 'bigint', name: 'created_date', transformer: unixTimestampTransformer })
  createdDate!: number;
}
