import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { unixTimestampTransformer } from '../../utils/unix-time';

@Entity({ name: 'users' })
@Index('idx_users_organization_id', ['organizationId'])
@Index('idx_users_role_id', ['roleId'])
@Index('idx_users_mobile_number', ['mobileNumber'], {
  unique: true,
  where: '"mobile_number" IS NOT NULL',
})
export class User {
  @PrimaryGeneratedColumn('uuid', { name: 'user_id' })
  userId!: string;

  @Column({ type: 'uuid', name: 'organization_id' })
  organizationId!: string;

  @Column({ type: 'uuid', name: 'role_id' })
  roleId!: string;

  @Column({ type: 'uuid', name: 'security_role_id', nullable: true })
  securityRoleId!: string | null;

  @Column({ type: 'uuid', name: 'staff_member_id', nullable: true })
  staffMemberId!: string | null;

  @Column({ type: 'varchar', length: 200, name: 'full_name' })
  fullName!: string;

  @Index('idx_users_email', { unique: true })
  @Column({ type: 'varchar', length: 255, unique: true })
  email!: string;

  @Column({ type: 'varchar', length: 20, name: 'mobile_number', nullable: true })
  mobileNumber!: string | null;

  @Column({ type: 'varchar', length: 255, name: 'password_hash' })
  passwordHash!: string;

  @Column({
    type: 'bigint',
    name: 'last_login_date',
    nullable: true,
    transformer: unixTimestampTransformer,
  })
  lastLoginDate!: number | null;

  @Column({
    type: 'bigint',
    name: 'email_verified_date',
    nullable: true,
    transformer: unixTimestampTransformer,
  })
  emailVerifiedDate!: number | null;

  @Column({
    type: 'bigint',
    name: 'mobile_verified_date',
    nullable: true,
    transformer: unixTimestampTransformer,
  })
  mobileVerifiedDate!: number | null;

  @Column({ type: 'boolean', default: true, name: 'is_active' })
  isActive!: boolean;

  @Column({ type: 'boolean', default: false, name: 'must_change_password' })
  mustChangePassword!: boolean;

  @Column({ type: 'bigint', name: 'created_date', transformer: unixTimestampTransformer })
  createdDate!: number;

  @Column({ type: 'bigint', name: 'updated_date', transformer: unixTimestampTransformer })
  updatedDate!: number;

  @Column({ type: 'uuid', name: 'created_by', nullable: true })
  createdBy!: string | null;

  @Column({ type: 'uuid', name: 'updated_by', nullable: true })
  updatedBy!: string | null;
}
