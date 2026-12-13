import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { unixTimestampTransformer } from '../../utils/unix-time';

/**
 * Immutable audit trail for every status transition, technician assignment,
 * reschedule, reopen, and payment settlement on a CustomerServiceRequest.
 */
@Entity({ name: 'service_request_audit_logs' })
@Index('idx_sr_audit_org_req', ['organizationId', 'serviceRequestId'])
@Index('idx_sr_audit_created', ['organizationId', 'createdDate'])
export class ServiceRequestAuditLog {
  @PrimaryGeneratedColumn('uuid', { name: 'audit_log_id' })
  auditLogId!: string;

  @Column({ type: 'uuid', name: 'organization_id' })
  organizationId!: string;

  @Column({ type: 'uuid', name: 'service_request_id' })
  serviceRequestId!: string;

  @Column({ type: 'varchar', length: 60 })
  action!: string;

  @Column({ type: 'varchar', length: 60, name: 'from_status', nullable: true })
  fromStatus!: string | null;

  @Column({ type: 'varchar', length: 60, name: 'to_status', nullable: true })
  toStatus!: string | null;

  @Column({ type: 'text', nullable: true })
  notes!: string | null;

  @Column({ type: 'uuid', name: 'actor_user_id', nullable: true })
  actorUserId!: string | null;

  @Column({ type: 'varchar', length: 150, name: 'actor_name', nullable: true })
  actorName!: string | null;

  @Column({ type: 'bigint', name: 'created_date', transformer: unixTimestampTransformer })
  createdDate!: number;
}
