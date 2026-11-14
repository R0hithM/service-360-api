import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { unixTimestampTransformer } from '../../utils/unix-time';

@Entity({ name: 'customer_spare_parts' })
@Index('idx_customer_spare_parts_cust', ['customerId'])
@Index('idx_customer_spare_parts_order', ['salesOrderId'])
@Index('idx_customer_spare_parts_spare', ['sparePartId'])
export class CustomerSparePart {
  @PrimaryGeneratedColumn('uuid', { name: 'customer_spare_part_id' })
  customerSparePartId!: string;

  @Column({ type: 'uuid', name: 'organization_id' })
  organizationId!: string;

  @Column({ type: 'uuid', name: 'customer_id' })
  customerId!: string;

  @Column({ type: 'uuid', name: 'spare_part_id', nullable: true })
  sparePartId!: string | null;

  @Column({ type: 'uuid', name: 'sales_order_id', nullable: true })
  salesOrderId!: string | null;

  @Column({ type: 'varchar', length: 100, name: 'invoice_number', nullable: true })
  invoiceNumber!: string | null;

  @Column({ type: 'varchar', length: 255, name: 'part_name' })
  partName!: string;

  @Column({ type: 'varchar', length: 100, name: 'part_code', nullable: true })
  partCode!: string | null;

  @Column({ type: 'varchar', length: 100, nullable: true })
  sku!: string | null;

  @Column({ type: 'varchar', length: 100, name: 'part_category', default: 'General' })
  partCategory!: string;

  @Column({ type: 'int', default: 1 })
  quantity!: number;

  @Column({ type: 'numeric', precision: 12, scale: 2, name: 'unit_price', default: 0 })
  unitPrice!: number;

  @Column({ type: 'numeric', precision: 12, scale: 2, name: 'total_price', default: 0 })
  totalPrice!: number;

  @Column({ type: 'varchar', length: 50, name: 'sale_date' })
  saleDate!: string;

  @Column({ type: 'varchar', length: 50, name: 'replacement_due_date', nullable: true })
  replacementDueDate!: string | null;

  @Column({ type: 'varchar', length: 50, default: 'Installed' })
  status!: string;

  @Column({ type: 'uuid', name: 'technician_id', nullable: true })
  technicianId!: string | null;

  @Column({ type: 'varchar', length: 255, name: 'technician_name', nullable: true })
  technicianName!: string | null;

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

