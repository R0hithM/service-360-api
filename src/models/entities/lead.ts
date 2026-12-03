import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { requiredNumericTransformer } from '../../utils/numeric';
import { unixTimestampTransformer } from '../../utils/unix-time';

/**
 * One row per inquiry. `code` is the human-readable id (LD00001) allocated
 * from organization_code_sequences like the masters; nextFollowUpAt is
 * denormalized from the open Scheduled row in lead_followups; list views hide
 * rows where isDeleted is TRUE.
 */
@Entity({ name: 'leads' })
@Index('uq_leads_org_id', ['organizationId', 'leadId'], { unique: true })
@Index('uq_leads_org_code', ['organizationId', 'code'], { unique: true })
@Index('idx_leads_organization_id', ['organizationId'])
@Index('idx_leads_org_created', ['organizationId', 'createdDate'])
@Index('idx_leads_org_status', ['organizationId', 'leadStatusId'])
@Index('idx_leads_org_source', ['organizationId', 'leadSourceId'])
@Index('idx_leads_org_assigned', ['organizationId', 'assignedTo'])
@Index('idx_leads_next_follow_up', ['organizationId', 'nextFollowUpAt'])
@Index('idx_leads_org_phone', ['organizationId', 'phone'])
@Index('idx_leads_converted_customer', ['convertedCustomerId'])
export class Lead {
  @PrimaryGeneratedColumn('uuid', { name: 'lead_id' })
  leadId!: string;

  @Column({ type: 'uuid', name: 'organization_id' })
  organizationId!: string;

  @Column({ type: 'varchar', length: 50 })
  code!: string;

  @Column({ type: 'varchar', length: 255, name: 'customer_name' })
  customerName!: string;

  @Column({ type: 'varchar', length: 20 })
  phone!: string;

  @Column({ type: 'varchar', length: 255, nullable: true })
  email!: string | null;

  @Column({ type: 'text' })
  address!: string;

  @Column({ type: 'varchar', length: 20, name: 'source_type', default: 'lead_source' })
  sourceType!: 'lead_source' | 'referral';

  @Column({ type: 'uuid', name: 'lead_source_id', nullable: true })
  leadSourceId!: string | null;

  @Column({ type: 'uuid', name: 'referral_id', nullable: true })
  referralId!: string | null;

  @Column({ type: 'varchar', length: 255, name: 'referrer_name', nullable: true })
  referrerName!: string | null;

  @Column({ type: 'varchar', length: 20, name: 'referrer_phone', nullable: true })
  referrerPhone!: string | null;

  @Column({ type: 'uuid', name: 'lead_status_id' })
  leadStatusId!: string;

  @Column({ type: 'uuid', name: 'lost_reason_id', nullable: true })
  lostReasonId!: string | null;

  @Column({ type: 'uuid', name: 'assigned_to', nullable: true })
  assignedTo!: string | null;

  @Column({ type: 'uuid', name: 'priority_id', nullable: true })
  priorityId!: string | null;

  @Column({
    type: 'numeric',
    precision: 12,
    scale: 2,
    default: 0,
    name: 'catalog_mrp',
    transformer: requiredNumericTransformer,
  })
  catalogMrp!: number;

  @Column({
    type: 'numeric',
    precision: 12,
    scale: 2,
    default: 0,
    name: 'estimated_value',
    transformer: requiredNumericTransformer,
  })
  estimatedValue!: number;

  @Column({ type: 'text', name: 'initial_note', nullable: true })
  initialNote!: string | null;

  @Column({
    type: 'bigint',
    name: 'next_follow_up_at',
    nullable: true,
    transformer: unixTimestampTransformer,
  })
  nextFollowUpAt!: number | null;

  @Column({ type: 'uuid', name: 'converted_customer_id', nullable: true })
  convertedCustomerId!: string | null;

  @Column({
    type: 'bigint',
    name: 'converted_at',
    nullable: true,
    transformer: unixTimestampTransformer,
  })
  convertedAt!: number | null;

  @Column({ type: 'varchar', length: 20, default: 'manual' })
  origin!: string;

  @Column({ type: 'boolean', name: 'is_deleted', default: false })
  isDeleted!: boolean;

  @Column({ type: 'bigint', name: 'created_date', transformer: unixTimestampTransformer })
  createdDate!: number;

  @Column({
    type: 'bigint',
    name: 'updated_date',
    nullable: true,
    transformer: unixTimestampTransformer,
  })
  updatedDate!: number | null;

  @Column({ type: 'uuid', name: 'created_by', nullable: true })
  createdBy!: string | null;

  @Column({ type: 'uuid', name: 'updated_by', nullable: true })
  updatedBy!: string | null;
}
