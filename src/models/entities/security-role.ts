import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { unixTimestampTransformer } from '../../utils/unix-time';

@Entity({ name: 'security_roles' })
@Index('uq_security_roles_org_code', ['organizationId', 'code'], { unique: true })
@Index('uq_security_roles_org_name', ['organizationId', 'name'], { unique: true })
@Index('idx_security_roles_organization_id', ['organizationId'])
export class SecurityRole {
  @PrimaryGeneratedColumn('uuid', { name: 'security_role_id' })
  securityRoleId!: string;

  @Column({ type: 'uuid', name: 'organization_id' })
  organizationId!: string;

  @Column({ type: 'varchar', length: 60 })
  code!: string;

  @Column({ type: 'varchar', length: 100 })
  name!: string;

  @Column({ type: 'text', nullable: true })
  description!: string | null;

  @Column({ type: 'varchar', length: 20, default: '#3B82F6' })
  color!: string;

  @Column({ type: 'boolean', default: false, name: 'is_permanent' })
  isPermanent!: boolean;

  @Column({ type: 'boolean', default: true, name: 'is_active' })
  isActive!: boolean;

  @Column({ type: 'bigint', name: 'created_date', transformer: unixTimestampTransformer })
  createdDate!: number;

  @Column({ type: 'bigint', name: 'updated_date', transformer: unixTimestampTransformer })
  updatedDate!: number;

  @Column({ type: 'uuid', name: 'created_by', nullable: true })
  createdBy!: string | null;

  @Column({ type: 'uuid', name: 'updated_by', nullable: true })
  updatedBy!: string | null;
}
