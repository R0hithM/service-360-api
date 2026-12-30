import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { unixTimestampTransformer } from '../../utils/unix-time';

export type ReferralStatus = 'Active' | 'Inactive';

@Entity({ name: 'referrals' })
@Index('uq_referrals_org_code', ['organizationId', 'code'], { unique: true })
@Index('idx_referrals_org_status', ['organizationId', 'status'], {
  where: 'is_deleted = FALSE',
})
@Index('idx_referrals_org_phone', ['organizationId', 'phone'], {
  where: 'is_deleted = FALSE',
})
@Index('uq_referrals_org_staff', ['organizationId', 'staffMemberId'], {
  unique: true,
  where: 'staff_member_id IS NOT NULL AND is_deleted = FALSE',
})
export class Referral {
  @PrimaryGeneratedColumn('uuid', { name: 'referral_id' })
  referralId!: string;

  @Column({ type: 'uuid', name: 'organization_id' })
  organizationId!: string;

  @Column({ type: 'varchar', length: 50 })
  code!: string;

  @Column({ type: 'varchar', length: 255 })
  name!: string;

  @Column({ type: 'varchar', length: 255, name: 'company_name', nullable: true })
  companyName!: string | null;

  @Column({ type: 'varchar', length: 50, name: 'referral_category' })
  referralCategory!: string;

  @Column({ type: 'varchar', length: 20 })
  phone!: string;

  @Column({ type: 'varchar', length: 255, nullable: true })
  email!: string | null;

  @Column({ type: 'text', nullable: true })
  address!: string | null;

  @Column({ type: 'varchar', length: 100, nullable: true })
  city!: string | null;

  @Column({ type: 'varchar', length: 100, nullable: true })
  state!: string | null;

  @Column({ type: 'varchar', length: 20, default: 'Active' })
  status!: ReferralStatus;

  @Column({ type: 'text', nullable: true })
  remarks!: string | null;

  @Column({ type: 'uuid', name: 'staff_member_id', nullable: true })
  staffMemberId!: string | null;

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
