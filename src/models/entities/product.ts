import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { numericTransformer, requiredNumericTransformer } from '../../utils/numeric';
import { TenantMaster } from './master-base';

@Entity({ name: 'products' })
@Index('uq_products_org_id', ['organizationId', 'productId'], { unique: true })
@Index('uq_products_org_code', ['organizationId', 'code'], { unique: true })
@Index('uq_products_org_sku', ['organizationId', 'sku'], { unique: true })
@Index('uq_products_org_name', ['organizationId', 'name'], { unique: true })
@Index('uq_products_org_barcode', ['organizationId', 'barcode'], {
  unique: true,
  where: "barcode IS NOT NULL AND barcode <> ''",
})
@Index('idx_products_organization_id', ['organizationId'])
@Index('idx_products_is_active', ['isActive'])
@Index('idx_products_brand', ['organizationId', 'brandId'])
@Index('idx_products_category', ['organizationId', 'categoryId'])
export class Product extends TenantMaster {
  @PrimaryGeneratedColumn('uuid', { name: 'product_id' })
  productId!: string;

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

  @Column({ type: 'uuid', name: 'tax_id', nullable: true })
  taxId!: string | null;

  @Column({ type: 'varchar', length: 15, nullable: true })
  hsn!: string | null;

  @Column({ type: 'uuid', name: 'unit_id' })
  unitId!: string;

  @Column({ type: 'int', default: 0 })
  stock!: number;

  @Column({ type: 'int', name: 'reorder_level', default: 0 })
  reorderLevel!: number;

  @Column({ type: 'boolean', name: 'negative_stock_allowed', default: false })
  negativeStockAllowed!: boolean;

  @Column({ type: 'jsonb', nullable: true })
  specs!: unknown[] | null;

  @Column({ type: 'jsonb', nullable: true })
  spares!: unknown[] | null;

  @Column({ type: 'int', name: 'warranty_months', nullable: true })
  warrantyMonths!: number | null;

  @Column({ type: 'int', name: 'service_interval_months', nullable: true })
  serviceIntervalMonths!: number | null;

  @Column({ type: 'boolean', name: 'installation_required', default: true })
  installationRequired!: boolean;

  @Column({ type: 'boolean', name: 'service_required', default: true })
  serviceRequired!: boolean;

  @Column({ type: 'uuid', name: 'warranty_type_id', nullable: true })
  warrantyTypeId!: string | null;

  @Column({ type: 'uuid', name: 'warranty_id', nullable: true })
  warrantyId!: string | null;

  @Column({ type: 'varchar', length: 10, name: 'barcode_option', default: 'auto' })
  barcodeOption!: 'auto' | 'manual';

  @Column({ type: 'varchar', length: 50, nullable: true })
  barcode!: string | null;

  @Column({ type: 'boolean', name: 'referral_commission_enabled', default: false })
  referralCommissionEnabled!: boolean;

  @Column({ type: 'varchar', length: 20, name: 'referral_reward_type', nullable: true })
  referralRewardType!: 'Fixed Amount' | 'Percentage' | null;

  @Column({
    type: 'numeric',
    name: 'referral_reward_value',
    precision: 12,
    scale: 2,
    nullable: true,
    transformer: numericTransformer,
  })
  referralRewardValue!: number | null;
}
