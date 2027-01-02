import { Column, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import { LeadSource } from './lead-source';
import { Location } from './location';
import { Referral } from './referral';
import { CustomerCategory, CustomerTag, CustomerType } from './simple-masters';
import { requiredNumericTransformer } from '../../utils/numeric';
import { unixTimestampTransformer } from '../../utils/unix-time';

/**
 * Converted leads plus directly-created customers. `code` is the
 * human-readable id (CUS00001) allocated from organization_code_sequences
 * exactly like leads.code. zoneId references locations (Zone master) and
 * mainArea holds one of that zone's main_areas. customerSourceId reuses the
 * lead_sources master. totalSpent / productsCount are denormalized roll-ups
 * maintained by the application on each completed sale. List views hide rows
 * where isDeleted is TRUE. specialDay/specialDate store a memorable occasion
 * (e.g. Anniversary) and its epoch date - both empty or day present.
 */
@Entity({ name: 'customers' })
@Index('uq_customers_org_id', ['organizationId', 'customerId'], { unique: true })
@Index('uq_customers_org_code', ['organizationId', 'code'], { unique: true })
@Index('idx_customers_organization_id', ['organizationId'])
@Index('idx_customers_org_created', ['organizationId', 'createdDate'])
@Index('idx_customers_org_status', ['organizationId', 'status'])
@Index('idx_customers_org_phone', ['organizationId', 'phone'])
@Index('idx_customers_org_zone', ['organizationId', 'zoneId'])
@Index('idx_customers_org_source', ['organizationId', 'customerSourceId'])
export class Customer {
  @PrimaryGeneratedColumn('uuid', { name: 'customer_id' })
  customerId!: string;

  @Column({ type: 'uuid', name: 'organization_id' })
  organizationId!: string;

  @Column({ type: 'varchar', length: 50 })
  code!: string;

  @Column({ type: 'text' })
  name!: string;

  @Column({ type: 'varchar', length: 10, name: 'customer_segment', default: 'B2C', nullable: true })
  customerSegment!: string | null;

  @Column({ type: 'text', name: 'trade_name', nullable: true })
  tradeName!: string | null;

  @Column({ type: 'text', name: 'contact_person', nullable: true })
  contactPerson!: string | null;

  @Column({ type: 'text', nullable: true })
  designation!: string | null;

  @Column({ type: 'varchar', length: 10, nullable: true })
  pan!: string | null;

  @Column({ type: 'uuid', name: 'customer_type_id', nullable: true })
  customerTypeId!: string | null;

  /** customer_types master row backing customer_type_id (eager-loaded for DTOs). */
  @ManyToOne(() => CustomerType, { createForeignKeyConstraints: false })
  @JoinColumn({ name: 'customer_type_id' })
  customerType?: CustomerType | null;

  @Column({ type: 'uuid', name: 'customer_category_id', nullable: true })
  customerCategoryId!: string | null;

  /** customer_categories master row backing customer_category_id. */
  @ManyToOne(() => CustomerCategory, { createForeignKeyConstraints: false })
  @JoinColumn({ name: 'customer_category_id' })
  customerCategory?: CustomerCategory | null;

  @Column({ type: 'uuid', name: 'customer_tag_id', nullable: true })
  customerTagId!: string | null;

  /** customer_tags master row backing customer_tag_id. */
  @ManyToOne(() => CustomerTag, { createForeignKeyConstraints: false })
  @JoinColumn({ name: 'customer_tag_id' })
  customerTag?: CustomerTag | null;

  @Column({ type: 'varchar', length: 20 })
  phone!: string;

  @Column({ type: 'varchar', length: 20, nullable: true })
  whatsapp!: string | null;

  @Column({ type: 'text', nullable: true })
  email!: string | null;

  @Column({ type: 'bigint', nullable: true, transformer: unixTimestampTransformer })
  dob!: number | null;

  @Column({ type: 'text', name: 'special_day', nullable: true })
  specialDay!: string | null;

  @Column({
    type: 'bigint',
    name: 'special_date',
    nullable: true,
    transformer: unixTimestampTransformer,
  })
  specialDate!: number | null;

  @Column({ type: 'text', nullable: true })
  notes!: string | null;

  @Column({ type: 'varchar', length: 15, nullable: true })
  gstin!: string | null;

  @Column({ type: 'uuid', name: 'zone_id', nullable: true })
  zoneId!: string | null;

  /** locations (Zone master) row backing zone_id. */
  @ManyToOne(() => Location, { createForeignKeyConstraints: false })
  @JoinColumn({ name: 'zone_id' })
  zone?: Location | null;

  @Column({ type: 'text', name: 'main_area', nullable: true })
  mainArea!: string | null;

  @Column({ type: 'uuid', name: 'customer_source_id', nullable: true })
  customerSourceId!: string | null;

  @Column({ type: 'varchar', length: 20, name: 'customer_source_type', default: 'lead_source' })
  customerSourceType!: 'lead_source' | 'referral';

  @Column({ type: 'uuid', name: 'referral_id', nullable: true })
  referralId!: string | null;

  /** lead_sources master row backing customer_source_id (reused as customer source). */
  @ManyToOne(() => LeadSource, { createForeignKeyConstraints: false })
  @JoinColumn({ name: 'customer_source_id' })
  customerSource?: LeadSource | null;

  @ManyToOne(() => Referral, { createForeignKeyConstraints: false })
  @JoinColumn({ name: 'referral_id' })
  referral?: Referral | null;

  @Column({ type: 'text', name: 'house_number', nullable: true })
  houseNumber!: string | null;

  @Column({ type: 'text', name: 'building_name', nullable: true })
  buildingName!: string | null;

  @Column({ type: 'text', nullable: true })
  landmark!: string | null;

  @Column({ type: 'text', name: 'address_area', nullable: true })
  addressArea!: string | null;

  @Column({ type: 'text', nullable: true })
  pincode!: string | null;

  @Column({ type: 'text', nullable: true })
  city!: string | null;

  @Column({ type: 'text', name: 'map_link', nullable: true })
  mapLink!: string | null;

  @Column({ type: 'text', nullable: true })
  address!: string | null;

  @Column({ type: 'text', name: 'site_address', nullable: true })
  siteAddress!: string | null;

  @Column({ type: 'text', default: 'Active' })
  status!: string;

  @Column({ type: 'uuid', name: 'source_lead_id', nullable: true })
  sourceLeadId!: string | null;

  @Column({
    type: 'numeric',
    precision: 12,
    scale: 2,
    default: 0,
    name: 'total_spent',
    transformer: requiredNumericTransformer,
  })
  totalSpent!: number;

  @Column({ type: 'int', name: 'products_count', default: 0 })
  productsCount!: number;

  @Column({ type: 'boolean', name: 'is_deleted', default: false })
  isDeleted!: boolean;

  @Column({ type: 'boolean', name: 'is_guest', default: false })
  isGuest!: boolean;

  @Column({ type: 'varchar', length: 50, name: 'import_source', nullable: true })
  importSource?: string | null;

  @Column({ type: 'varchar', length: 120, name: 'external_ref', nullable: true })
  externalRef?: string | null;

  @Column({ type: 'bigint', name: 'created_date', transformer: unixTimestampTransformer })
  createdDate!: number;

  @Column({ type: 'bigint', name: 'updated_date', transformer: unixTimestampTransformer })
  updatedDate!: number;

  @Column({ type: 'uuid', name: 'created_by', nullable: true })
  createdBy!: string | null;

  @Column({ type: 'uuid', name: 'updated_by', nullable: true })
  updatedBy!: string | null;
}
