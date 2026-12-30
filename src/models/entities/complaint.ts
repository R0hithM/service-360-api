import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { unixTimestampTransformer } from '../../utils/unix-time';

export type ComplaintCustomerType = 'Existing' | 'Guest';

export type ComplaintPriority = 'Low' | 'Medium' | 'High' | 'Critical';

export type ComplaintStatus = 'Open' | 'Assigned' | 'In Progress' | 'Resolved' | 'Cancelled';

export type RemarkResolutionType =
  | 'general_inquiry'
  | 'general_problem'
  | 'previous_agent_work_fault';

export interface ComplaintHistoryItem {
  status: ComplaintStatus;
  note: string;
  date: string;
}

@Entity({ name: 'complaints' })
@Index('idx_complaints_org', ['organizationId'])
@Index('uq_complaints_org_num', ['organizationId', 'complaintNumber'], { unique: true })
@Index('idx_complaints_customer', ['organizationId', 'customerId'])
@Index('idx_complaints_status', ['organizationId', 'status'])
@Index('idx_complaints_priority', ['organizationId', 'priority'])
@Index('idx_complaints_cust_type', ['organizationId', 'customerType'])
@Index('idx_complaints_sr', ['serviceRequestId'])
@Index('idx_complaints_created', ['createdDate'])
export class Complaint {
  @PrimaryGeneratedColumn('uuid', { name: 'complaint_id' })
  complaintId!: string;

  @Column({ type: 'uuid', name: 'organization_id' })
  organizationId!: string;

  @Column({ type: 'varchar', length: 50, name: 'complaint_number' })
  complaintNumber!: string;

  @Column({ type: 'varchar', length: 20, name: 'customer_type', default: 'Existing' })
  customerType!: ComplaintCustomerType;

  @Column({ type: 'uuid', name: 'customer_id', nullable: true })
  customerId!: string | null;

  @Column({ type: 'varchar', length: 150, name: 'customer_name' })
  customerName!: string;

  @Column({ type: 'varchar', length: 50, name: 'customer_phone' })
  customerPhone!: string;

  @Column({ type: 'varchar', length: 150, name: 'customer_email', nullable: true })
  customerEmail!: string | null;

  @Column({ type: 'text', name: 'customer_address', nullable: true })
  customerAddress!: string | null;

  @Column({ type: 'text' })
  subject!: string;

  @Column({ type: 'varchar', length: 30, default: 'Medium' })
  priority!: ComplaintPriority;

  @Column({ type: 'varchar', length: 50, default: 'Open' })
  status!: ComplaintStatus;

  @Column({ type: 'uuid', name: 'assigned_agent_id', nullable: true })
  assignedAgentId!: string | null;

  @Column({ type: 'varchar', length: 150, name: 'assigned_agent_name', nullable: true })
  assignedAgentName!: string | null;

  @Column({ type: 'varchar', length: 30, name: 'scheduled_date', nullable: true })
  scheduledDate!: string | null;

  @Column({ type: 'varchar', length: 50, name: 'time_slot', nullable: true })
  timeSlot!: string | null;

  @Column({ type: 'text' })
  remarks!: string;

  @Column({ type: 'uuid', name: 'service_request_id', nullable: true })
  serviceRequestId!: string | null;

  @Column({ type: 'boolean', name: 'is_remark', default: false })
  isRemark!: boolean;

  @Column({ type: 'uuid', name: 'previous_service_request_id', nullable: true })
  previousServiceRequestId!: string | null;

  @Column({ type: 'uuid', name: 'previous_agent_id', nullable: true })
  previousAgentId!: string | null;

  @Column({ type: 'varchar', length: 150, name: 'previous_agent_name', nullable: true })
  previousAgentName!: string | null;

  @Column({ type: 'int', name: 'days_since_last_service', nullable: true })
  daysSinceLastService!: number | null;

  @Column({ type: 'varchar', length: 50, name: 'remark_resolution_type', nullable: true })
  remarkResolutionType!: RemarkResolutionType | null;

  @Column({
    type: 'bigint',
    name: 'remark_closed_at',
    nullable: true,
    transformer: unixTimestampTransformer,
  })
  remarkClosedAt!: number | null;

  @Column({ type: 'varchar', length: 150, name: 'remark_closed_by', nullable: true })
  remarkClosedBy!: string | null;

  @Column({ type: 'text', name: 'remark_notes', nullable: true })
  remarkNotes!: string | null;

  @Column({ type: 'jsonb', default: () => "'[]'::jsonb" })
  history!: ComplaintHistoryItem[];

  @Column({ type: 'boolean', name: 'is_deleted', default: false })
  isDeleted!: boolean;

  @Column({ type: 'uuid', name: 'created_by', nullable: true })
  createdBy!: string | null;

  @Column({ type: 'uuid', name: 'updated_by', nullable: true })
  updatedBy!: string | null;

  @Column({
    type: 'bigint',
    name: 'created_date',
    transformer: unixTimestampTransformer,
  })
  createdDate!: number;

  @Column({
    type: 'bigint',
    name: 'updated_date',
    transformer: unixTimestampTransformer,
  })
  updatedDate!: number;
}
