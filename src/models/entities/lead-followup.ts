import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { unixTimestampTransformer } from '../../utils/unix-time';

/**
 * Follow-up schedule history. At most one open 'Scheduled' row should exist
 * per lead (uq_lead_followups_one_open) and that row's scheduledAt is
 * mirrored onto leads.next_follow_up_at.
 */
@Entity({ name: 'lead_followups' })
@Index('idx_lead_followups_organization_id', ['organizationId'])
@Index('idx_lead_followups_lead_scheduled', ['leadId', 'scheduledAt'])
@Index('uq_lead_followups_one_open', ['leadId'], { unique: true, where: "status = 'Scheduled'" })
export class LeadFollowup {
  @PrimaryGeneratedColumn('uuid', { name: 'lead_followup_id' })
  leadFollowupId!: string;

  @Column({ type: 'uuid', name: 'organization_id' })
  organizationId!: string;

  @Column({ type: 'uuid', name: 'lead_id' })
  leadId!: string;

  @Column({ type: 'uuid', name: 'follow_up_type_id', nullable: true })
  followUpTypeId!: string | null;

  @Column({ type: 'bigint', name: 'scheduled_at', transformer: unixTimestampTransformer })
  scheduledAt!: number;

  @Column({ type: 'varchar', length: 20, default: 'Scheduled' })
  status!: string;

  @Column({ type: 'boolean', name: 'call_happened', nullable: true })
  callHappened!: boolean | null;

  @Column({ type: 'uuid', name: 'follow_up_result_id', nullable: true })
  followUpResultId!: string | null;

  @Column({ type: 'text', name: 'outcome_notes', nullable: true })
  outcomeNotes!: string | null;

  @Column({
    type: 'bigint',
    name: 'completed_at',
    nullable: true,
    transformer: unixTimestampTransformer,
  })
  completedAt!: number | null;

  @Column({ type: 'uuid', name: 'created_by', nullable: true })
  createdBy!: string | null;

  @Column({ type: 'bigint', name: 'created_date', transformer: unixTimestampTransformer })
  createdDate!: number;

  @Column({ type: 'bigint', name: 'updated_date', transformer: unixTimestampTransformer })
  updatedDate!: number;
}
