import { Column, Entity, PrimaryColumn } from 'typeorm';

@Entity({ name: 'user_permissions' })
export class UserPermission {
  @PrimaryColumn({ type: 'uuid', name: 'user_id' })
  userId!: string;

  @PrimaryColumn({ type: 'uuid', name: 'permission_id' })
  permissionId!: string;

  @Column({ type: 'boolean', default: true, name: 'is_granted' })
  isGranted!: boolean;
}
