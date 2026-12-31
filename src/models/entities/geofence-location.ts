import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { numericTransformer } from '../../utils/numeric';
import { unixTimestampTransformer } from '../../utils/unix-time';

@Entity({ name: 'geofence_locations' })
@Index('uq_geofence_org_code', ['organizationId', 'code'], {
  unique: true,
  where: 'is_deleted = FALSE',
})
@Index('uq_geofence_org_everywhere', ['organizationId'], {
  unique: true,
  where: 'is_everywhere = TRUE AND is_deleted = FALSE',
})
export class GeofenceLocation {
  @PrimaryGeneratedColumn('uuid', { name: 'geofence_location_id' })
  geofenceLocationId!: string;

  @Column({ type: 'uuid', name: 'organization_id' })
  organizationId!: string;

  @Column({ type: 'varchar', length: 50 })
  code!: string;

  @Column({ type: 'varchar', length: 150 })
  name!: string;

  @Column({ type: 'text', nullable: true })
  description!: string | null;

  @Column({ type: 'text', nullable: true })
  address!: string | null;

  @Column({ type: 'boolean', name: 'is_everywhere', default: false })
  isEverywhere!: boolean;

  @Column({
    type: 'numeric',
    precision: 10,
    scale: 7,
    nullable: true,
    transformer: numericTransformer,
  })
  latitude!: number | null;

  @Column({
    type: 'numeric',
    precision: 10,
    scale: 7,
    nullable: true,
    transformer: numericTransformer,
  })
  longitude!: number | null;

  @Column({ type: 'int', name: 'radius_meters', default: 100 })
  radiusMeters!: number;

  @Column({ type: 'boolean', name: 'is_active', default: true })
  isActive!: boolean;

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
