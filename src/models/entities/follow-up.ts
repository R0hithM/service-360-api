import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { unixTimestampTransformer } from '../../utils/unix-time';

@Entity({ name: 'follow_ups' })
@Index('uq_follow_ups_org_code', ['organizationId', 'code'], { unique: true })
@Index('idx_follow_ups_org_scheduled', ['organizationId', 'scheduledAt'], {
  where: 'is_deleted = FALSE',
})
@Index('idx_follow_ups_lead', ['organizationId', 'leadId'], {
  where: 'lead_id IS NOT NULL',
})
@Index('idx_follow_ups_customer', ['organizationId', 'customerId'], {
  where: 'customer_id IS NOT NULL',
})
@Index('uq_follow_ups_lead_followup', ['leadFollowupId'], {
  unique: true,
  where: 'lead_followup_id IS NOT NULL AND is_deleted = FALSE',
})
export class FollowUp {
  @PrimaryGeneratedColumn('uuid', { name: 'follow_up_id' })
  followUpId!: string;

  @Column({ type: 'uuid', name: 'organization_id' })
  organizationId!: string;

  @Column({ type: 'varchar', length: 50 })
  code!: string;

  @Column({ type: 'varchar', length: 20, name: 'source_type', default: 'manual' })
  sourceType!: string;

  @Column({ type: 'uuid', name: 'lead_id', nullable: true })
  leadId!: string | null;

  @Column({ type: 'uuid', name: 'lead_followup_id', nullable: true })
  leadFollowupId!: string | null;

  @Column({ type: 'uuid', name: 'customer_id', nullable: true })
  customerId!: string | null;

  @Column({ type: 'uuid', name: 'converted_lead_id', nullable: true })
  convertedLeadId!: string | null;

  @Column({ type: 'varchar', length: 255, name: 'contact_name' })
  contactName!: string;

  @Column({ type: 'varchar', length: 30 })
  phone!: string;

  @Column({ type: 'varchar', length: 255, name: 'product_interest', nullable: true })
  productInterest!: string | null;

  @Column({ type: 'text', nullable: true })
  address!: string | null;

  @Column({ type: 'varchar', length: 30, default: 'Call' })
  channel!: string;

  @Column({ type: 'bigint', name: 'scheduled_at', transformer: unixTimestampTransformer })
  scheduledAt!: number;

  @Column({ type: 'varchar', length: 20, default: 'Scheduled' })
  status!: string;

  @Column({ type: 'text', nullable: true })
  notes!: string | null;

  @Column({ type: 'text', nullable: true })
  outcome!: string | null;

  @Column({
    type: 'bigint',
    name: 'completed_at',
    nullable: true,
    transformer: unixTimestampTransformer,
  })
  completedAt!: number | null;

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
