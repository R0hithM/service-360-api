import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { MasterBase } from './master-base';

@Entity({ name: 'suppliers' })
@Index('uq_suppliers_org_id', ['organizationId', 'supplierId'], { unique: true })
@Index('uq_suppliers_org_code', ['organizationId', 'code'], { unique: true })
@Index('uq_suppliers_org_name', ['organizationId', 'name'], { unique: true })
@Index('idx_suppliers_organization_id', ['organizationId'])
@Index('idx_suppliers_is_active', ['isActive'])
export class Supplier extends MasterBase {
  @PrimaryGeneratedColumn('uuid', { name: 'supplier_id' })
  supplierId!: string;

  @Column({ type: 'varchar', length: 150, name: 'contact_person', nullable: true })
  contactPerson!: string | null;

  @Column({ type: 'varchar', length: 20, nullable: true })
  phone!: string | null;

  @Column({ type: 'varchar', length: 255, nullable: true })
  email!: string | null;

  @Column({ type: 'text', nullable: true })
  address!: string | null;

  @Column({ type: 'varchar', length: 15, nullable: true })
  gstin!: string | null;

  @Column({ type: 'varchar', length: 50, name: 'supplier_type', nullable: true })
  supplierType!: string | null;
}
