import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { unixTimestampTransformer } from '../../utils/unix-time';

export type WarrantyServiceStatus =
  | 'Upcoming'
  | 'Unassigned'
  | 'Assigned'
  | 'In Progress'
  | 'Completed'
  | 'Cancelled';

@Entity({ name: 'customer_warranty_services' })
@Index('idx_cust_warranty_srv_org', ['organizationId'])
@Index('idx_cust_warranty_srv_cust', ['customerId'])
@Index('idx_cust_warranty_srv_prod', ['customerProductId'])
@Index('idx_cust_warranty_srv_status', ['status'])
@Index('idx_cust_warranty_srv_sched', ['scheduledDate'])
@Index('idx_cust_warranty_srv_tech', ['technicianId'])
@Index('idx_cust_warranty_srv_created', ['createdDate'])
export class CustomerWarrantyService {
  @PrimaryGeneratedColumn('uuid', { name: 'customer_warranty_service_id' })
  customerWarrantyServiceId!: string;

  @Column({ type: 'uuid', name: 'organization_id' })
  organizationId!: string;

  @Column({ type: 'uuid', name: 'customer_id' })
  customerId!: string;

  @Column({ type: 'uuid', name: 'customer_product_id' })
  customerProductId!: string;

  @Column({ type: 'varchar', length: 50, name: 'service_number' })
  serviceNumber!: string;

  @Column({ type: 'int', name: 'sequence_number', default: 1 })
  sequenceNumber!: number;

  @Column({ type: 'varchar', length: 100, name: 'service_type', default: 'General Service' })
  serviceType!: string;

  @Column({ type: 'varchar', length: 100, default: 'Under Warranty' })
  coverage!: string;

  @Column({ type: 'varchar', length: 30, name: 'scheduled_date' })
  scheduledDate!: string;

  @Column({ type: 'uuid', name: 'technician_id', nullable: true })
  technicianId!: string | null;

  @Column({ type: 'varchar', length: 150, name: 'technician_name', nullable: true })
  technicianName!: string | null;

  @Column({ type: 'varchar', length: 50, default: 'Upcoming' })
  status!: WarrantyServiceStatus;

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

  @Column({ type: 'uuid', name: 'service_request_id', nullable: true })
  serviceRequestId!: string | null;

  @Column({ type: 'uuid', name: 'invoice_id', nullable: true })
  invoiceId!: string | null;

  @Column({ type: 'varchar', length: 100, name: 'invoice_number', nullable: true })
  invoiceNumber!: string | null;

  @Column({ type: 'boolean', name: 'is_deleted', default: false })
  isDeleted!: boolean;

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

  @Column({ type: 'uuid', name: 'created_by', nullable: true })
  createdBy!: string | null;

  @Column({ type: 'uuid', name: 'updated_by', nullable: true })
  updatedBy!: string | null;
}

