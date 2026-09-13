import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { MasterBase } from './master-base';

@Entity({ name: 'locations' })
@Index('uq_locations_org_id', ['organizationId', 'locationId'], { unique: true })
@Index('uq_locations_org_code', ['organizationId', 'code'], { unique: true })
@Index('uq_locations_org_name', ['organizationId', 'name'], { unique: true })
@Index('idx_locations_organization_id', ['organizationId'])
@Index('idx_locations_is_active', ['isActive'])
export class Location extends MasterBase {
  @PrimaryGeneratedColumn('uuid', { name: 'location_id' })
  locationId!: string;

  @Column({ type: 'text', array: true, name: 'main_areas', nullable: true })
  mainAreas!: string[] | null;
}
