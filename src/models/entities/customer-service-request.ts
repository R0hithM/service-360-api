import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { unixTimestampTransformer } from '../../utils/unix-time';

export type ServiceRequestStatus =
  | 'Scheduled'
  | 'Assigned'
  | 'In Progress'
  | 'Completed'
  | 'Cancelled';

export type ServiceRequestType = 'Warranty' | 'Out-of-Warranty' | 'AMC' | 'Paid Service';

export type ServiceRequestPriority = 'Low' | 'Medium' | 'High' | 'Critical';

@Entity({ name: 'customer_service_requests' })
@Index('idx_csr_org', ['organizationId'])
@Index('uq_csr_org_reqno', ['organizationId', 'requestNumber'], { unique: true })
@Index('idx_csr_customer', ['organizationId', 'customerId'])
@Index('idx_csr_product', ['organizationId', 'customerProductId'])
@Index('idx_csr_status', ['organizationId', 'status'])
@Index('idx_csr_scheduled', ['organizationId', 'scheduledDate'])
@Index('idx_csr_priority', ['organizationId', 'priority'])
@Index('idx_csr_technician', ['technicianId'])
@Index('idx_csr_created', ['createdDate'])
export class CustomerServiceRequest {
  @PrimaryGeneratedColumn('uuid', { name: 'service_request_id' })
  serviceRequestId!: string;

  @Column({ type: 'uuid', name: 'organization_id' })
  organizationId!: string;

  @Column({ type: 'varchar', length: 50, name: 'request_number' })
  requestNumber!: string;

  @Column({ type: 'uuid', name: 'customer_id' })
  customerId!: string;

  @Column({ type: 'uuid', name: 'customer_product_id', nullable: true })
  customerProductId!: string | null;

  @Column({ type: 'varchar', length: 100, name: 'service_category' })
  serviceCategory!: string;

  @Column({ type: 'varchar', length: 50, name: 'service_type' })
  serviceType!: ServiceRequestType;

  @Column({ type: 'text', name: 'service_location' })
  serviceLocation!: string;

  @Column({ type: 'varchar', length: 30, name: 'scheduled_date' })
  scheduledDate!: string;

  @Column({ type: 'varchar', length: 50, name: 'time_slot' })
  timeSlot!: string;

  @Column({ type: 'varchar', length: 30, default: 'Medium' })
  priority!: ServiceRequestPriority;

  @Column({ type: 'uuid', name: 'technician_id', nullable: true })
  technicianId!: string | null;

  @Column({ type: 'varchar', length: 150, name: 'technician_name', nullable: true })
  technicianName!: string | null;

  @Column({ type: 'varchar', length: 50, default: 'Assigned' })
  status!: ServiceRequestStatus;

  @Column({ type: 'text', name: 'complaint_remarks', nullable: true })
  complaintRemarks!: string | null;

  @Column({ type: 'text', name: 'internal_notes', nullable: true })
  internalNotes!: string | null;

  @Column({ type: 'varchar', length: 30, name: 'started_date', nullable: true })
  startedDate!: string | null;

  @Column({ type: 'varchar', length: 30, name: 'completed_date', nullable: true })
  completedDate!: string | null;

  @Column({ type: 'varchar', length: 150, name: 'completed_by', nullable: true })
  completedBy!: string | null;

  @Column({ type: 'text', name: 'completion_notes', nullable: true })
  completionNotes!: string | null;

  @Column({ type: 'text', name: 'cancellation_reason', nullable: true })
  cancellationReason!: string | null;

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
