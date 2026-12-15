import { Entity, PrimaryColumn } from 'typeorm';

@Entity({ name: 'security_role_permissions' })
export class SecurityRolePermission {
  @PrimaryColumn({ type: 'uuid', name: 'security_role_id' })
  securityRoleId!: string;

  @PrimaryColumn({ type: 'uuid', name: 'permission_id' })
  permissionId!: string;
}
