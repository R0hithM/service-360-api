import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { unixTimestampTransformer } from '../../utils/unix-time';

@Entity({ name: 'support_tickets' })
@Index('idx_support_tickets_org_created', ['organizationId', 'createdDate'])
@Index('idx_support_tickets_status_created', ['status', 'createdDate'])
export class SupportTicket {
  @PrimaryGeneratedColumn('uuid', { name: 'ticket_id' })
  ticketId!: string;

  @Column({ type: 'varchar', length: 30, name: 'ticket_number' })
  ticketNumber!: string;

  @Column({ type: 'uuid', name: 'organization_id' })
  organizationId!: string;

  @Column({ type: 'varchar', length: 255, name: 'organization_name', nullable: true })
  organizationName!: string | null;

  @Column({ type: 'uuid', name: 'submitted_by_user_id' })
  submittedByUserId!: string;

  @Column({ type: 'varchar', length: 255, name: 'submitted_by_name' })
  submittedByName!: string;

  @Column({ type: 'varchar', length: 255, name: 'submitted_by_email', nullable: true })
  submittedByEmail!: string | null;

  @Column({ type: 'varchar', length: 30, name: 'submitted_by_phone', nullable: true })
  submittedByPhone!: string | null;

  @Column({ type: 'varchar', length: 20, name: 'portal_source', default: 'admin' })
  portalSource!: string;

  @Column({ type: 'varchar', length: 60 })
  category!: string;

  @Column({ type: 'varchar', length: 80, name: 'module_name', default: 'General' })
  moduleName!: string;

  @Column({ type: 'varchar', length: 20, default: 'Medium' })
  priority!: string;

  @Column({ type: 'varchar', length: 255 })
  subject!: string;

  @Column({ type: 'text' })
  description!: string;

  @Column({ type: 'varchar', length: 30, default: 'Open' })
  status!: string;

  @Column({ type: 'text', name: 'superadmin_notes', nullable: true })
  superadminNotes!: string | null;

  @Column({ type: 'bigint', name: 'resolved_at', nullable: true, transformer: unixTimestampTransformer })
  resolvedAt!: number | null;

  @Column({ type: 'bigint', name: 'created_date', transformer: unixTimestampTransformer })
  createdDate!: number;

  @Column({ type: 'bigint', name: 'updated_date', transformer: unixTimestampTransformer })
  updatedDate!: number;
}
