import { Column, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import { unixTimestampTransformer } from '../../utils/unix-time';
import { Customer } from './customer';
import { Organization } from './organization';
import { Product } from './product';
import { SalesOrder } from './sales-order';

export type CustomerProductType = 'catalog' | 'existing';

@Entity({ name: 'customer_products' })
@Index('idx_customer_products_org_id', ['organizationId'])
@Index('idx_customer_products_org_customer', ['organizationId', 'customerId'])
@Index('idx_customer_products_created_date', ['organizationId', 'createdDate'])
@Index('idx_customer_products_serial', ['organizationId', 'serialNumber'])
@Index('idx_customer_products_status', ['organizationId', 'status'])
@Index('idx_customer_products_category', ['organizationId', 'categoryId'])
export class CustomerProduct {
  @PrimaryGeneratedColumn('uuid', { name: 'customer_product_id' })
  customerProductId!: string;

  @Column({ type: 'uuid', name: 'organization_id' })
  organizationId!: string;

  @ManyToOne(() => Organization, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'organization_id' })
  organization?: Organization;

  @Column({ type: 'uuid', name: 'customer_id' })
  customerId!: string;

  @ManyToOne(() => Customer, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'customer_id' })
  customer?: Customer;

  @Column({ type: 'varchar', length: 30, name: 'product_type', default: 'catalog' })
  productType!: CustomerProductType;

  @Column({ type: 'uuid', name: 'product_id', nullable: true })
  productId!: string | null;

  @ManyToOne(() => Product, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'product_id' })
  product?: Product | null;

  @Column({ type: 'uuid', name: 'category_id', nullable: true })
  categoryId!: string | null;

  @Column({ type: 'varchar', length: 255, name: 'product_name' })
  productName!: string;

  @Column({ type: 'varchar', length: 100, nullable: true })
  brand!: string | null;

  @Column({ type: 'varchar', length: 150, name: 'model_name', nullable: true })
  modelName!: string | null;

  @Column({ type: 'varchar', length: 100, nullable: true })
  sku!: string | null;

  @Column({ type: 'int', default: 1 })
  quantity!: number;

  @Column({ type: 'numeric', precision: 12, scale: 2, default: 0 })
  price!: number;

  @Column({ type: 'varchar', length: 100, name: 'invoice_number', nullable: true })
  invoiceNumber!: string | null;


  @Column({ type: 'varchar', length: 100, name: 'serial_number', nullable: true })
  serialNumber!: string | null;

  @Column({ type: 'varchar', length: 10, name: 'purchase_year', nullable: true })
  purchaseYear!: string | null;

  @Column({ type: 'varchar', length: 30, name: 'purchase_date', nullable: true })
  purchaseDate!: string | null;

  @Column({ type: 'varchar', length: 100, name: 'reference_by', nullable: true })
  referenceBy!: string | null;

  @Column({ type: 'varchar', length: 100, name: 'warranty_code', nullable: true })
  warrantyCode!: string | null;

  @Column({ type: 'varchar', length: 50, name: 'warranty_timeline', nullable: true })
  warrantyTimeline!: string | null;

  @Column({ type: 'varchar', length: 30, name: 'warranty_start_date', nullable: true })
  warrantyStartDate!: string | null;

  @Column({ type: 'varchar', length: 30, name: 'warranty_end_date', nullable: true })
  warrantyEndDate!: string | null;

  @Column({ type: 'varchar', length: 30, name: 'first_service_date', nullable: true })
  firstServiceDate!: string | null;

  @Column({ type: 'varchar', length: 30, name: 'next_service_date', nullable: true })
  nextServiceDate!: string | null;

  @Column({ type: 'varchar', length: 30, name: 'last_completed_service_date', nullable: true })
  lastCompletedServiceDate!: string | null;

  @Column({
    type: 'bigint',
    name: 'next_service_date_updated_at',
    nullable: true,
    transformer: unixTimestampTransformer,
  })
  nextServiceDateUpdatedAt!: number | null;

  @Column({ type: 'varchar', length: 150, name: 'next_service_date_updated_by', nullable: true })
  nextServiceDateUpdatedBy!: string | null;

  @Column({ type: 'int', name: 'service_interval_months', nullable: true })
  serviceIntervalMonths!: number | null;

  @Column({ type: 'boolean', name: 'installation_required', default: false })
  installationRequired!: boolean;

  @Column({ type: 'boolean', name: 'service_required', default: true })
  serviceRequired!: boolean;

  @Column({ type: 'varchar', length: 30, name: 'installation_date', nullable: true })
  installationDate!: string | null;

  @Column({ type: 'varchar', length: 50, name: 'installation_time_slot', nullable: true })
  installationTimeSlot!: string | null;

  @Column({ type: 'uuid', name: 'installation_technician_id', nullable: true })
  installationTechnicianId!: string | null;

  @Column({ type: 'varchar', length: 150, name: 'installation_technician_name', nullable: true })
  installationTechnicianName!: string | null;

  @Column({ type: 'text', name: 'installation_note', nullable: true })
  installationNote!: string | null;

  @Column({ type: 'varchar', length: 50, name: 'installation_status', default: 'Pending' })
  installationStatus!: string;

  @Column({ type: 'varchar', length: 50, name: 'registration_status', default: 'Pending' })
  registrationStatus!: string;

  @Column({ type: 'uuid', name: 'sales_order_id', nullable: true })
  salesOrderId!: string | null;

  @Column({ type: 'uuid', name: 'sales_order_item_id', nullable: true })
  salesOrderItemId!: string | null;

  @Column({ type: 'int', name: 'unit_index', default: 1 })
  unitIndex!: number;

  @ManyToOne(() => SalesOrder, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'sales_order_id' })
  salesOrder?: SalesOrder | null;

  @Column({ type: 'varchar', length: 50, default: 'Active' })
  status!: string;

  @Column({ type: 'text', nullable: true })
  notes!: string | null;

  @Column({ type: 'text', name: 'image_url', nullable: true })
  imageUrl!: string | null;

  @Column({ type: 'text', name: 'installed_image_url', nullable: true })
  installedImageUrl!: string | null;

  @Column({ type: 'boolean', name: 'is_deleted', default: false })
  isDeleted!: boolean;

  @Column({ type: 'varchar', length: 20, name: 'source_type', nullable: true })
  sourceType!: 'lead_source' | 'referral' | null;

  @Column({ type: 'uuid', name: 'lead_source_id', nullable: true })
  leadSourceId!: string | null;

  @Column({ type: 'uuid', name: 'referral_id', nullable: true })
  referralId!: string | null;

  @Column({ type: 'varchar', length: 50, name: 'import_source', nullable: true })
  importSource?: string | null;

  @Column({ type: 'varchar', length: 120, name: 'external_ref', nullable: true })
  externalRef?: string | null;

  @Column({ type: 'uuid', name: 'created_by', nullable: true })
  createdBy!: string | null;

  @Column({ type: 'uuid', name: 'updated_by', nullable: true })
  updatedBy!: string | null;

  @Column({
    type: 'bigint',
    name: 'created_date',
    transformer: unixTimestampTransformer,
  })
  createdDate!: number;

  @Column({
    type: 'bigint',
    name: 'updated_date',
    transformer: unixTimestampTransformer,
  })
  updatedDate!: number;
}

