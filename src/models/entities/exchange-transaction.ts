import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { unixTimestampTransformer } from '../../utils/unix-time';

@Entity({ name: 'exchange_transactions' })
@Index('idx_exchange_transactions_org', ['organizationId'])
@Index('idx_exchange_transactions_customer', ['customerId'])
@Index('idx_exchange_transactions_invoice', ['invoiceId'])
@Index('idx_exchange_transactions_status', ['status'])
export class ExchangeTransaction {
  @PrimaryGeneratedColumn('uuid', { name: 'exchange_transaction_id' })
  exchangeTransactionId!: string;

  @Column({ type: 'uuid', name: 'organization_id' })
  organizationId!: string;

  @Column({ type: 'uuid', name: 'customer_id', nullable: true })
  customerId!: string | null;

  @Column({ type: 'uuid', name: 'invoice_id', nullable: true })
  invoiceId!: string | null;

  @Column({ type: 'varchar', length: 100, name: 'invoice_number', nullable: true })
  invoiceNumber!: string | null;

  @Column({ type: 'uuid', name: 'new_product_id', nullable: true })
  newProductId!: string | null;

  @Column({ type: 'varchar', length: 255, name: 'exchange_product_name' })
  exchangeProductName!: string;

  @Column({ type: 'numeric', precision: 12, scale: 2, name: 'offer_price', default: 0 })
  offerPrice!: number;

  @Column({ type: 'text', name: 'exchange_image_url', nullable: true })
  exchangeImageUrl!: string | null;

  @Column({ type: 'varchar', length: 50, default: 'Received' })
  status!: string;

  @Column({ type: 'varchar', length: 100, nullable: true })
  brand!: string | null;

  @Column({ type: 'varchar', length: 100, name: 'model_number', nullable: true })
  modelNumber!: string | null;

  @Column({ type: 'varchar', length: 100, name: 'serial_number', nullable: true })
  serialNumber!: string | null;

  @Column({ type: 'varchar', length: 100, name: 'product_condition', nullable: true })
  productCondition!: string | null;

  @Column({ type: 'text', nullable: true })
  notes!: string | null;

  @Column({ type: 'boolean', name: 'is_deleted', default: false })
  isDeleted!: boolean;

  @Column({ type: 'uuid', name: 'created_by', nullable: true })
  createdBy!: string | null;

  @Column({ type: 'uuid', name: 'updated_by', nullable: true })
  updatedBy!: string | null;

  @Column({ type: 'bigint', name: 'created_date', transformer: unixTimestampTransformer })
  createdDate!: number;

  @Column({ type: 'bigint', name: 'updated_date', transformer: unixTimestampTransformer })
  updatedDate!: number;
}
