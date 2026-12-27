import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { requiredNumericTransformer } from '../../utils/numeric';
import { TenantMaster } from './master-base';

@Entity({ name: 'spare_parts' })
@Index('uq_spare_parts_org_id', ['organizationId', 'sparePartId'], { unique: true })
@Index('uq_spare_parts_org_code', ['organizationId', 'code'], { unique: true })
@Index('uq_spare_parts_org_sku', ['organizationId', 'sku'], { unique: true })
@Index('uq_spare_parts_org_name', ['organizationId', 'name'], { unique: true })
@Index('uq_spare_parts_org_barcode', ['organizationId', 'barcode'], {
  unique: true,
  where: "barcode IS NOT NULL AND barcode <> ''",
})
@Index('idx_spare_parts_organization_id', ['organizationId'])
@Index('idx_spare_parts_is_active', ['isActive'])
@Index('idx_spare_parts_reorder_level', ['reorderLevel'])
@Index('idx_spare_parts_category', ['organizationId', 'categoryId'])
export class SparePart extends TenantMaster {
  @PrimaryGeneratedColumn('uuid', { name: 'spare_part_id' })
  sparePartId!: string;

  @Column({ type: 'varchar', length: 100 })
  sku!: string;

  @Column({ type: 'uuid', name: 'brand_id', nullable: true })
  brandId!: string | null;

  @Column({ type: 'uuid', name: 'category_id', nullable: true })
  categoryId!: string | null;

  @Column({ type: 'uuid', name: 'color_id', nullable: true })
  colorId!: string | null;

  @Column({
    type: 'numeric',
    precision: 12,
    scale: 2,
    default: 0,
    transformer: requiredNumericTransformer,
  })
  mrp!: number;

  @Column({
    type: 'numeric',
    name: 'sell_price',
    precision: 12,
    scale: 2,
    default: 0,
    transformer: requiredNumericTransformer,
  })
  sellPrice!: number;

  @Column({
    type: 'numeric',
    precision: 12,
    scale: 2,
    default: 0,
    transformer: requiredNumericTransformer,
  })
  cost!: number;

  @Column({ type: 'int', default: 0 })
  stock!: number;

  @Column({ type: 'int', name: 'reorder_level', default: 0 })
  reorderLevel!: number;

  @Column({ type: 'boolean', name: 'negative_stock_allowed', default: false })
  negativeStockAllowed!: boolean;

  @Column({ type: 'uuid', name: 'unit_id' })
  unitId!: string;

  @Column({ type: 'uuid', name: 'tax_id', nullable: true })
  taxId!: string | null;

  @Column({ type: 'varchar', length: 15, nullable: true })
  hsn!: string | null;

  @Column({ type: 'varchar', length: 10, name: 'barcode_option', default: 'auto' })
  barcodeOption!: 'auto' | 'manual';

  @Column({ type: 'varchar', length: 50, nullable: true })
  barcode!: string | null;

  @Column({ type: 'jsonb', nullable: true })
  specs!: unknown[] | null;

  @Column({ type: 'int', name: 'renewal_months', nullable: true })
  renewalMonths!: number | null;

  @Column({ type: 'varchar', length: 20, name: 'renewal_type', nullable: true })
  renewalType!: 'Time-based' | 'Usage-based' | 'None' | null;
}
