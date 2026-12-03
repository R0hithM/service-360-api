import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { requiredNumericTransformer } from '../../utils/numeric';
import { unixTimestampTransformer } from '../../utils/unix-time';

export type ReferralPayoutStatus = 'Completed' | 'Reversed';

@Entity({ name: 'referral_payouts' })
@Index('uq_ref_payout_org_code', ['organizationId', 'payoutCode'], { unique: true })
@Index('idx_ref_payout_org_referral', ['organizationId', 'referralId'])
@Index('idx_ref_payout_org_paid_at', ['organizationId', 'paidAt'])
export class ReferralPayout {
  @PrimaryGeneratedColumn('uuid', { name: 'referral_payout_id' })
  referralPayoutId!: string;

  @Column({ type: 'uuid', name: 'organization_id' })
  organizationId!: string;

  @Column({ type: 'uuid', name: 'referral_id' })
  referralId!: string;

  @Column({ type: 'varchar', length: 40, name: 'payout_code' })
  payoutCode!: string;

  @Column({
    type: 'numeric',
    precision: 12,
    scale: 2,
    default: 0,
    transformer: requiredNumericTransformer,
  })
  amount!: number;

  @Column({ type: 'varchar', length: 50, name: 'payment_mode', default: 'Bank Transfer' })
  paymentMode!: string;

  @Column({ type: 'varchar', length: 150, name: 'payment_reference', nullable: true })
  paymentReference!: string | null;

  @Column({ type: 'text', nullable: true })
  notes!: string | null;

  @Column({
    type: 'bigint',
    name: 'paid_at',
    transformer: unixTimestampTransformer,
  })
  paidAt!: number;

  @Column({ type: 'varchar', length: 20, default: 'Completed' })
  status!: ReferralPayoutStatus;

  @Column({ type: 'uuid', name: 'created_by', nullable: true })
  createdBy!: string | null;

  @Column({ type: 'uuid', name: 'updated_by', nullable: true })
  updatedBy!: string | null;

  @Column({ type: 'bigint', name: 'created_date', transformer: unixTimestampTransformer })
  createdDate!: number;

  @Column({ type: 'bigint', name: 'updated_date', transformer: unixTimestampTransformer })
  updatedDate!: number;
}
