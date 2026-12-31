import { Column, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import { numericTransformer, requiredNumericTransformer } from '../../utils/numeric';
import { unixTimestampTransformer } from '../../utils/unix-time';
import { Role } from './role';

/**
 * Per-organization staff roster (field agents and office / sales staff).
 * `code` is the human-readable id (STF00001) allocated from
 * organization_code_sequences exactly like customers.code. staffType is a
 * CHECK value list. joiningDate and audit timestamps are unix epoch seconds.
 * shiftStartTime / shiftEndTime are daily clock times (TIME), not epoch
 * BIGINTs. roleId references a role belonging to the same organization.
 * List views hide rows where isDeleted is TRUE.
 */
@Entity({ name: 'staff_members' })
@Index('uq_staff_members_org_id', ['organizationId', 'staffMemberId'], { unique: true })
@Index('uq_staff_members_org_code', ['organizationId', 'code'], { unique: true })
@Index('uq_staff_members_org_phone', ['organizationId', 'phone'], { unique: true })
@Index('idx_staff_members_organization_id', ['organizationId'])
@Index('idx_staff_members_role_id', ['roleId'])
@Index('idx_staff_members_is_active', ['isActive'])
@Index('idx_staff_members_org_created', ['organizationId', 'createdDate'])
@Index('idx_staff_members_org_phone', ['organizationId', 'phone'])
@Index('idx_staff_members_org_staff_type', ['organizationId', 'staffType'])
export class StaffMember {
  @PrimaryGeneratedColumn('uuid', { name: 'staff_member_id' })
  staffMemberId!: string;

  @Column({ type: 'uuid', name: 'organization_id' })
  organizationId!: string;

  @Column({ type: 'varchar', length: 50 })
  code!: string;

  @Column({ type: 'text' })
  name!: string;

  @Column({ type: 'varchar', length: 20 })
  phone!: string;

  @Column({ type: 'text', nullable: true })
  email!: string | null;

  @Column({ type: 'varchar', length: 20, name: 'emergency_contact', nullable: true })
  emergencyContact!: string | null;

  @Column({ type: 'text', name: 'residential_address', nullable: true })
  residentialAddress!: string | null;

  @Column({ type: 'varchar', length: 30, name: 'staff_type', default: 'Field Agent' })
  staffType!: string;

  @Column({ type: 'uuid', name: 'role_id' })
  roleId!: string;

  /** roles row backing role_id (eager-loaded for DTOs). */
  @ManyToOne(() => Role, { createForeignKeyConstraints: false })
  @JoinColumn({ name: 'role_id' })
  role?: Role | null;

  @Column({
    type: 'bigint',
    name: 'joining_date',
    nullable: true,
    transformer: unixTimestampTransformer,
  })
  joiningDate!: number | null;

  @Column({
    type: 'numeric',
    precision: 4,
    scale: 1,
    name: 'experience_years',
    nullable: true,
    transformer: numericTransformer,
  })
  experienceYears!: number | null;

  @Column({
    type: 'numeric',
    precision: 12,
    scale: 2,
    default: 0,
    name: 'monthly_base_salary',
    transformer: requiredNumericTransformer,
  })
  monthlyBaseSalary!: number;

  @Column({ type: 'time', name: 'shift_start_time', nullable: true, default: '09:00:00' })
  shiftStartTime!: string | null;

  @Column({ type: 'time', name: 'shift_end_time', nullable: true, default: '18:00:00' })
  shiftEndTime!: string | null;

  @Column({
    type: 'numeric',
    precision: 4,
    scale: 2,
    name: 'daily_working_hours',
    nullable: true,
    default: 8,
    transformer: numericTransformer,
  })
  dailyWorkingHours!: number | null;

  @Column({ type: 'int', name: 'monthly_week_offs', default: 4 })
  monthlyWeekOffs!: number;

  @Column({ type: 'boolean', name: 'weekly_off_enabled', default: false })
  weeklyOffEnabled!: boolean;

  @Column({ type: 'int', name: 'weekly_off_weekday', default: 6 })
  weeklyOffWeekday!: number;

  @Column({ type: 'varchar', length: 20, name: 'geofence_mode', default: 'everywhere' })
  geofenceMode!: string;

  @Column({ type: 'text', nullable: true })
  notes!: string | null;

  @Column({ type: 'text', name: 'reports_to', nullable: true })
  reportsTo!: string | null;

  @Column({ type: 'varchar', length: 20, name: 'blood_group', nullable: true })
  bloodGroup!: string | null;

  @Column({ type: 'jsonb', nullable: true })
  skills!: string[] | null;

  @Column({ type: 'uuid', name: 'user_id', nullable: true })
  userId?: string | null;

  @Column({ type: 'boolean', name: 'is_active', default: true })
  isActive!: boolean;

  @Column({ type: 'boolean', name: 'is_deleted', default: false })
  isDeleted!: boolean;

  @Column({ type: 'bigint', name: 'created_date', transformer: unixTimestampTransformer })
  createdDate!: number;

  @Column({ type: 'bigint', name: 'updated_date', transformer: unixTimestampTransformer })
  updatedDate!: number;

  @Column({ type: 'uuid', name: 'created_by', nullable: true })
  createdBy!: string | null;

  @Column({ type: 'uuid', name: 'updated_by', nullable: true })
  updatedBy!: string | null;
}
