import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { unixTimestampTransformer } from '../../utils/unix-time';

export type ServiceRequestStatus =
  | 'Scheduled'
  | 'Assigned'
  | 'In Progress'
  | 'Completed'
  | 'Cancelled';

export type ServiceRequestType = 'Warranty' | 'Out-of-Warranty' | 'AMC' | 'Paid Service';

export type PaymentStatus =
  | 'not_applicable'
  | 'awaiting_approval'
  | 'customer_unpaid'
  | 'with_technician'
  | 'direct_office'
  | 'settled';

export type ApprovalStatus = 'pending' | 'approved' | 'rejected';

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
@Index('uq_csr_active_customer_product', ['organizationId', 'customerId', 'customerProductId'], {
  unique: true,
  where:
    '"is_deleted" = FALSE AND "customer_product_id" IS NOT NULL AND ("status" IN (\'Scheduled\', \'Assigned\', \'In Progress\') OR ("status" = \'Completed\' AND COALESCE("approval_status", \'approved\') = \'pending\'))',
})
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

  @Column({ type: 'uuid', name: 'product_category_id', nullable: true })
  productCategoryId?: string | null;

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

  @Column({ type: 'varchar', length: 20, name: 'customer_type', default: 'Existing' })
  customerType!: 'Existing' | 'Guest';

  @Column({ type: 'uuid', name: 'invoice_id', nullable: true })
  invoiceId!: string | null;

  @Column({ type: 'varchar', length: 50, name: 'manual_bill_number', nullable: true })
  manualBillNumber!: string | null;

  @Column({ type: 'varchar', length: 30, name: 'bill_date', nullable: true })
  billDate!: string | null;

  @Column({ type: 'text', name: 'bill_scan_url', nullable: true })
  billScanUrl!: string | null;

  @Column({ type: 'numeric', precision: 12, scale: 2, name: 'total_charges', nullable: true })
  totalCharges!: number | null;

  @Column({ type: 'numeric', precision: 12, scale: 2, name: 'customer_paid_amount', nullable: true })
  customerPaidAmount!: number | null;

  @Column({ type: 'numeric', precision: 12, scale: 2, name: 'customer_balance_due', nullable: true })
  customerBalanceDue!: number | null;

  @Column({ type: 'varchar', length: 50, name: 'payment_mode', nullable: true })
  paymentMode!: string | null;

  @Column({ type: 'varchar', length: 150, name: 'payment_reference', nullable: true })
  paymentReference!: string | null;

  @Column({ type: 'numeric', precision: 12, scale: 2, name: 'cash_handed_over', nullable: true })
  cashHandedOver!: number | null;

  @Column({ type: 'numeric', precision: 12, scale: 2, name: 'office_verified_cash', nullable: true })
  officeVerifiedCash!: number | null;

  @Column({ type: 'numeric', precision: 12, scale: 2, name: 'cash_shortfall', nullable: true })
  cashShortfall!: number | null;

  @Column({ type: 'varchar', length: 100, name: 'shortfall_reason', nullable: true })
  shortfallReason!: string | null;

  @Column({ type: 'text', name: 'shortfall_settlement_notes', nullable: true })
  shortfallSettlementNotes!: string | null;

  @Column({ type: 'text', name: 'verification_notes', nullable: true })
  verificationNotes?: string | null;

  @Column({ type: 'varchar', length: 150, name: 'closed_by', nullable: true })
  closedBy!: string | null;

  @Column({ type: 'bigint', name: 'closure_timestamp', nullable: true })
  closureTimestamp!: number | null;

  @Column({ type: 'varchar', length: 30, name: 'payment_status', default: 'not_applicable' })
  paymentStatus?: PaymentStatus;

  @Column({ type: 'varchar', length: 20, name: 'approval_status', default: 'approved' })
  approvalStatus?: ApprovalStatus;

  @Column({ type: 'numeric', precision: 12, scale: 2, name: 'direct_office_amount', default: 0 })
  directOfficeAmount?: number | null;

  @Column({ type: 'bigint', name: 'approved_at', nullable: true, transformer: unixTimestampTransformer })
  approvedAt?: number | null;

  @Column({ type: 'varchar', length: 150, name: 'approved_by', nullable: true })
  approvedBy?: string | null;

  @Column({ type: 'uuid', name: 'approved_by_id', nullable: true })
  approvedById?: string | null;

  @Column({ type: 'varchar', length: 30, name: 'next_service_date', nullable: true })
  nextServiceDate?: string | null;

  @Column({ type: 'bigint', name: 'collected_at', nullable: true, transformer: unixTimestampTransformer })
  collectedAt?: number | null;

  @Column({ type: 'bigint', name: 'settled_at', nullable: true, transformer: unixTimestampTransformer })
  settledAt?: number | null;

  @Column({ type: 'varchar', length: 150, name: 'received_by', nullable: true })
  receivedBy?: string | null;

  @Column({ type: 'uuid', name: 'received_by_id', nullable: true })
  receivedById?: string | null;

  @Column({ type: 'varchar', length: 150, name: 'cancelled_by', nullable: true })
  cancelledBy?: string | null;

  @Column({ type: 'uuid', name: 'cancelled_by_id', nullable: true })
  cancelledById?: string | null;

  @Column({ type: 'bigint', name: 'started_at', nullable: true, transformer: unixTimestampTransformer })
  startedAt?: number | null;

  @Column({ type: 'varchar', length: 30, name: 'agent_feedback_type', nullable: true })
  agentFeedbackType?: 'reschedule_request' | 'cancel_request' | null;

  @Column({ type: 'text', name: 'agent_feedback_note', nullable: true })
  agentFeedbackNote?: string | null;

  @Column({ type: 'varchar', length: 30, name: 'agent_requested_date', nullable: true })
  agentRequestedDate?: string | null;

  @Column({ type: 'bigint', name: 'agent_feedback_at', nullable: true, transformer: unixTimestampTransformer })
  agentFeedbackAt?: number | null;

  @Column({ type: 'uuid', name: 'agent_feedback_by', nullable: true })
  agentFeedbackBy?: string | null;

  @Column({ type: 'boolean', name: 'product_verified', default: false })
  productVerified!: boolean;

  @Column({ type: 'boolean', name: 'barcode_verified', default: false })
  barcodeVerified!: boolean;

  @Column({ type: 'varchar', length: 30, name: 'barcode_verification_method', nullable: true })
  barcodeVerificationMethod?: 'barcode_scan' | 'manual_entry' | null;

  @Column({ type: 'varchar', length: 120, name: 'verified_serial_code', nullable: true })
  verifiedSerialCode?: string | null;

  @Column({ type: 'bigint', name: 'barcode_verified_at', nullable: true, transformer: unixTimestampTransformer })
  barcodeVerifiedAt?: number | null;

  @Column({ type: 'jsonb', name: 'additional_charges', default: () => "'[]'::jsonb" })
  additionalCharges?: Array<{ label: string; amount: number }>;

  @Column({ type: 'numeric', precision: 12, scale: 2, name: 'labour_fee', default: 0 })
  labourFee?: number | null;

  @Column({ type: 'numeric', precision: 12, scale: 2, name: 'discount_amount', default: 0 })
  discountAmount?: number | null;

  @Column({ type: 'numeric', precision: 12, scale: 2, name: 'tax_amount', default: 0 })
  taxAmount?: number | null;

  @Column({ type: 'varchar', length: 20, name: 'tax_mode', default: 'included' })
  taxMode?: string | null;

  @Column({ type: 'boolean', name: 'is_full_coverage', default: false })
  isFullCoverage?: boolean;

  @Column({ type: 'numeric', precision: 12, scale: 2, name: 'coverage_waiver_amount', default: 0 })
  coverageWaiverAmount?: number | null;

  @Column({ type: 'boolean', name: 'is_deleted', default: false })
  isDeleted!: boolean;

  @Column({ type: 'varchar', length: 50, name: 'import_source', nullable: true })
  importSource?: string | null;

  @Column({ type: 'varchar', length: 120, name: 'external_ref', nullable: true })
  externalRef?: string | null;

  @Column({ type: 'boolean', name: 'is_historical', default: false })
  isHistorical?: boolean;

  @Column({ type: 'uuid', name: 'created_by', nullable: true })
  createdBy!: string | null;

  @Column({ type: 'uuid', name: 'updated_by', nullable: true })
  updatedBy!: string | null;

  @Column({ type: 'bigint', name: 'created_date', transformer: unixTimestampTransformer })
  createdDate!: number;

  @Column({ type: 'bigint', name: 'updated_date', transformer: unixTimestampTransformer })
  updatedDate!: number;
}
