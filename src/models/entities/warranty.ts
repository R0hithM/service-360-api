import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { MasterBase } from './master-base';

@Entity({ name: 'warranties' })
@Index('uq_warranties_org_id', ['organizationId', 'warrantyId'], { unique: true })
@Index('uq_warranties_org_code', ['organizationId', 'code'], { unique: true })
@Index('uq_warranties_org_name', ['organizationId', 'name'], { unique: true })
@Index('idx_warranties_organization_id', ['organizationId'])
@Index('idx_warranties_is_active', ['isActive'])
export class Warranty extends MasterBase {
  @PrimaryGeneratedColumn('uuid', { name: 'warranty_id' })
  warrantyId!: string;

  @Column({ type: 'varchar', length: 30, nullable: true })
  duration!: string | null;

  @Column({ type: 'varchar', length: 50, nullable: true })
  coverage!: string | null;

  @Column({ type: 'int', nullable: true })
  visits!: number | null;
}
