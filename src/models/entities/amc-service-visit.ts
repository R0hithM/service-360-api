import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { unixTimestampTransformer } from '../../utils/unix-time';

export type AmcVisitStatus =
  | 'Upcoming'
  | 'Assigned'
  | 'In Progress'
  | 'Completed'
  | 'Cancelled';

@Entity({ name: 'amc_service_visits' })
@Index('idx_amc_visits_org', ['organizationId'])
@Index('idx_amc_visits_contract', ['organizationId', 'amcContractId'])
@Index('idx_amc_visits_customer', ['organizationId', 'customerId'])
@Index('idx_amc_visits_prod', ['organizationId', 'customerProductId'])
@Index('idx_amc_visits_scheduled', ['organizationId', 'scheduledDate'])
@Index('idx_amc_visits_status', ['organizationId', 'status'])
@Index('idx_amc_visits_tech', ['technicianId'])
@Index('idx_amc_visits_created', ['createdDate'])
export class AmcServiceVisit {
  @PrimaryGeneratedColumn('uuid', { name: 'amc_service_visit_id' })
  amcServiceVisitId!: string;

  @Column({ type: 'uuid', name: 'organization_id' })
  organizationId!: string;

  @Column({ type: 'uuid', name: 'amc_contract_id' })
  amcContractId!: string;

  @Column({ type: 'uuid', name: 'customer_id' })
  customerId!: string;

  @Column({ type: 'uuid', name: 'customer_product_id' })
  customerProductId!: string;

  @Column({ type: 'varchar', length: 30, name: 'visit_number' })
  visitNumber!: string;

  @Column({ type: 'int', name: 'sequence_number' })
  sequenceNumber!: number;

  @Column({ type: 'varchar', length: 50, name: 'service_type', default: 'AMC Routine Service' })
  serviceType!: string;

  @Column({ type: 'varchar', length: 50, default: 'Under AMC' })
  coverage!: string;

  @Column({ type: 'varchar', length: 30, name: 'scheduled_date' })
  scheduledDate!: string;

  @Column({ type: 'uuid', name: 'technician_id', nullable: true })
  technicianId!: string | null;

  @Column({ type: 'varchar', length: 150, name: 'technician_name', nullable: true })
  technicianName!: string | null;

  @Column({ type: 'varchar', length: 30, default: 'Upcoming' })
  status!: AmcVisitStatus;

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
