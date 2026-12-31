import { Column, Entity, Index, PrimaryColumn } from 'typeorm';

@Entity({ name: 'staff_geofence_locations' })
@Index('idx_staff_geofence_org_loc', ['organizationId', 'geofenceLocationId'])
export class StaffGeofenceLocation {
  @PrimaryColumn({ type: 'uuid', name: 'staff_member_id' })
  staffMemberId!: string;

  @PrimaryColumn({ type: 'uuid', name: 'geofence_location_id' })
  geofenceLocationId!: string;

  @Column({ type: 'uuid', name: 'organization_id' })
  organizationId!: string;
}
