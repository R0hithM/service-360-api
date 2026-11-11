import { Column, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import { unixTimestampTransformer } from '../../utils/unix-time';
import { Organization } from './organization';
import { Product } from './product';
import { SparePart } from './spare-part';
import { User } from './user';

@Entity({ name: 'inventory_transactions' })
@Index('idx_inventory_transactions_organization_id', ['organizationId'])
@Index('idx_inventory_transactions_product', ['organizationId', 'productId'])
@Index('idx_inventory_transactions_spare_part', ['organizationId', 'sparePartId'])
@Index('idx_inventory_transactions_reference', ['referenceType', 'referenceId'])
export class InventoryTransaction {
  @PrimaryGeneratedColumn('uuid', { name: 'transaction_id' })
  transactionId!: string;

  @Column({ type: 'uuid', name: 'organization_id' })
  organizationId!: string;

  @ManyToOne(() => Organization, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'organization_id' })
  organization?: Organization;

  @Column({ type: 'uuid', name: 'product_id', nullable: true })
  productId!: string | null;

  @ManyToOne(() => Product, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'product_id' })
  product?: Product | null;

  @Column({ type: 'uuid', name: 'spare_part_id', nullable: true })
  sparePartId!: string | null;

  @ManyToOne(() => SparePart, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'spare_part_id' })
  sparePart?: SparePart | null;

  @Column({ type: 'uuid', name: 'reference_id', nullable: true })
  referenceId!: string | null;

  /** 'STOCK_ADJUSTMENT' | 'SALES_ORDER' | 'PURCHASE_ORDER' | 'SALES_RETURN' */
  @Column({ type: 'varchar', length: 50, name: 'reference_type' })
  referenceType!: string;

  /** 'DAMAGED' | 'EXPIRED' | 'MISSING' | 'CORRECTION' | 'IN' | 'OUT' */
  @Column({ type: 'varchar', length: 50, name: 'transaction_type' })
  transactionType!: string;

  @Column({ type: 'int', name: 'quantity_in', default: 0 })
  quantityIn!: number;

  @Column({ type: 'int', name: 'quantity_out', default: 0 })
  quantityOut!: number;

  @Column({ type: 'int', name: 'previous_balance' })
  previousBalance!: number;

  @Column({ type: 'int', name: 'new_balance' })
  newBalance!: number;

  @Column({ type: 'text', nullable: true })
  remarks!: string | null;

  @Column({ type: 'uuid', name: 'created_by', nullable: true })
  createdBy!: string | null;

  @ManyToOne(() => User, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'created_by' })
  creator?: User | null;

  @Column({ type: 'bigint', name: 'transaction_date', transformer: unixTimestampTransformer })
  transactionDate!: number;
}

