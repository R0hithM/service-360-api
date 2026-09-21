import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { unixTimestampTransformer } from '../../utils/unix-time';

/**
 * Visible timeline on the lead detail. Structured event types carry the
 * previous/new values in metadata.
 */
@Entity({ name: 'lead_logs' })
@Index('idx_lead_logs_organization_id', ['organizationId'])
@Index('idx_lead_logs_lead_created', ['leadId', 'createdDate'])
@Index('idx_lead_logs_type', ['leadId', 'logType'])
export class LeadLog {
  @PrimaryGeneratedColumn('uuid', { name: 'lead_log_id' })
  leadLogId!: string;

  @Column({ type: 'uuid', name: 'organization_id' })
  organizationId!: string;

  @Column({ type: 'uuid', name: 'lead_id' })
  leadId!: string;

  @Column({ type: 'varchar', length: 30, name: 'log_type' })
  logType!: string;

  @Column({ type: 'text' })
  message!: string;

  @Column({ type: 'jsonb', nullable: true })
  metadata!: Record<string, unknown> | null;

  @Column({ type: 'uuid', name: 'performed_by', nullable: true })
  performedBy!: string | null;

  @Column({ type: 'bigint', name: 'created_date', transformer: unixTimestampTransformer })
  createdDate!: number;

  @Column({ type: 'bigint', name: 'updated_date', transformer: unixTimestampTransformer })
  updatedDate!: number;
}
