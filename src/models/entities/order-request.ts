import { Column, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import { unixTimestampTransformer } from '../../utils/unix-time';
import { Organization } from './organization';
import { Supplier } from './supplier';
import { User } from './user';

export interface OrderRequestItemPayload {
  id?: string;
  itemType?: 'product' | 'spare_part';
  productId?: string | null;
  sparePartId?: string | null;
  productName: string;
  sku?: string | null;
  hsn?: string | null;
  qty: number;
}

@Entity({ name: 'order_requests' })
@Index('uq_order_requests_org_number', ['organizationId', 'requestNo'], { unique: true })
@Index('idx_order_requests_organization_id', ['organizationId'])
@Index('idx_order_requests_status', ['organizationId', 'status'])
@Index('idx_order_requests_supplier', ['organizationId', 'supplierId'])
export class OrderRequest {
  @PrimaryGeneratedColumn('uuid', { name: 'order_request_id' })
  orderRequestId!: string;

  @Column({ type: 'uuid', name: 'organization_id' })
  organizationId!: string;

  @ManyToOne(() => Organization, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'organization_id' })
  organization?: Organization;

  @Column({ type: 'varchar', length: 50, name: 'request_no' })
  requestNo!: string;

  @Column({ type: 'varchar', length: 50, name: 'code' })
  code!: string;

  @Column({ type: 'uuid', name: 'supplier_id', nullable: true })
  supplierId!: string | null;

  @ManyToOne(() => Supplier, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'supplier_id' })
  supplier?: Supplier | null;

  @Column({ type: 'varchar', length: 255, name: 'supplier_name' })
  supplierName!: string;

  @Column({ type: 'varchar', length: 50, name: 'supplier_type', default: 'Registered Supplier' })
  supplierType!: string;

  @Column({ type: 'varchar', length: 30, name: 'supplier_phone', nullable: true })
  supplierPhone!: string | null;

  @Column({ type: 'varchar', length: 30, name: 'guest_phone', nullable: true })
  guestPhone!: string | null;

  @Column({ type: 'varchar', length: 30, name: 'order_date' })
  orderDate!: string;

  @Column({ type: 'varchar', length: 30, name: 'expected_delivery_date' })
  expectedDeliveryDate!: string;

  @Column({ type: 'jsonb', default: () => "'[]'" })
  items!: OrderRequestItemPayload[];

  @Column({ type: 'int', name: 'total_items', default: 0 })
  totalItems!: number;

  @Column({ type: 'int', name: 'total_quantity', default: 0 })
  totalQuantity!: number;

  @Column({ type: 'text', nullable: true })
  notes!: string | null;

  @Column({ type: 'varchar', length: 50, default: 'Pending' })
  status!: string;

  @Column({ type: 'uuid', name: 'converted_purchase_order_id', nullable: true })
  convertedPurchaseOrderId!: string | null;

  @Column({ type: 'uuid', name: 'created_by', nullable: true })
  createdBy!: string | null;

  @ManyToOne(() => User, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'created_by' })
  creator?: User | null;

  @Column({ type: 'bigint', name: 'created_date', transformer: unixTimestampTransformer })
  createdDate!: number;

  @Column({ type: 'bigint', name: 'updated_date', transformer: unixTimestampTransformer })
  updatedDate!: number;
}

