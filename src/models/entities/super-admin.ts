import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { unixTimestampTransformer } from '../../utils/unix-time';

export type SuperAdminStatus = 'active' | 'inactive' | 'suspended';

@Entity({ name: 'super_admins' })
@Index('uq_super_admins_username', ['username'], { unique: true })
@Index('uq_super_admins_email', ['email'], { unique: true })
export class SuperAdmin {
  @PrimaryGeneratedColumn('uuid', { name: 'super_admin_id' })
  superAdminId!: string;

  @Column({ type: 'varchar', length: 80, unique: true })
  username!: string;

  @Column({ type: 'varchar', length: 255, unique: true })
  email!: string;

  @Column({ type: 'varchar', length: 200, name: 'full_name' })
  fullName!: string;

  @Column({ type: 'varchar', length: 255, name: 'password_hash' })
  passwordHash!: string;

  @Column({ type: 'varchar', length: 20, default: 'active' })
  status!: SuperAdminStatus;

  @Column({ type: 'bigint', name: 'last_login_at', nullable: true, transformer: unixTimestampTransformer })
  lastLoginAt!: number | null;

  @Column({ type: 'bigint', name: 'created_at', transformer: unixTimestampTransformer })
  createdAt!: number;

  @Column({ type: 'bigint', name: 'updated_at', transformer: unixTimestampTransformer })
  updatedAt!: number;
}
