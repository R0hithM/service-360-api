import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { MasterBase } from './master-base';

@Entity({ name: 'lead_sources' })
@Index('uq_lead_sources_org_id', ['organizationId', 'leadSourceId'], { unique: true })
@Index('uq_lead_sources_org_code', ['organizationId', 'code'], { unique: true })
@Index('uq_lead_sources_org_name', ['organizationId', 'name'], { unique: true })
@Index('idx_lead_sources_organization_id', ['organizationId'])
@Index('idx_lead_sources_is_active', ['isActive'])
export class LeadSource extends MasterBase {
  @PrimaryGeneratedColumn('uuid', { name: 'lead_source_id' })
  leadSourceId!: string;

  @Column({ type: 'varchar', length: 150, name: 'reference_person', nullable: true })
  referencePerson!: string | null;

  @Column({ type: 'varchar', length: 20, name: 'reference_phone', nullable: true })
  referencePhone!: string | null;
}
