import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { unixTimestampTransformer } from '../../utils/unix-time';
import { requiredNumericTransformer } from '../../utils/numeric';

export type AmcContractStatus =
  | 'Active'
  | 'Scheduled'
  | 'Expiring'
  | 'Expired'
  | 'Cancelled';

@Entity({ name: 'customer_amc_contracts' })
@Index('idx_amc_contract_org', ['organizationId'])
@Index('uq_amc_contract_org_no', ['organizationId', 'contractNumber'], { unique: true })
@Index('idx_amc_contract_customer', ['organizationId', 'customerId'])
@Index('idx_amc_contract_product', ['organizationId', 'customerProductId'])
@Index('idx_amc_contract_status', ['organizationId', 'status'])
@Index('idx_amc_contract_dates', ['organizationId', 'startDate', 'endDate'])
@Index('idx_amc_contract_created', ['createdDate'])
export class CustomerAmcContract {
  @PrimaryGeneratedColumn('uuid', { name: 'amc_contract_id' })
  amcContractId!: string;

  @Column({ type: 'uuid', name: 'organization_id' })
  organizationId!: string;

  @Column({ type: 'varchar', length: 50, name: 'contract_number' })
  contractNumber!: string;

  @Column({ type: 'uuid', name: 'customer_id' })
  customerId!: string;

  @Column({ type: 'uuid', name: 'customer_product_id' })
  customerProductId!: string;

  @Column({ type: 'uuid', name: 'amc_plan_id' })
  amcPlanId!: string;

  @Column({ type: 'uuid', name: 'invoice_id', nullable: true })
  invoiceId!: string | null;

  @Column({ type: 'varchar', length: 30, name: 'start_date' })
  startDate!: string;

  @Column({ type: 'varchar', length: 30, name: 'end_date' })
  endDate!: string;

  @Column({
    type: 'numeric',
    precision: 12,
    scale: 2,
    default: 0,
    name: 'base_price',
    transformer: requiredNumericTransformer,
  })
  basePrice!: number;

  @Column({
    type: 'numeric',
    precision: 12,
    scale: 2,
    default: 0,
    name: 'tax_amount',
    transformer: requiredNumericTransformer,
  })
  taxAmount!: number;

  @Column({
    type: 'numeric',
    precision: 12,
    scale: 2,
    default: 0,
    name: 'discount_amount',
    transformer: requiredNumericTransformer,
  })
  discountAmount!: number;

  @Column({
    type: 'numeric',
    precision: 12,
    scale: 2,
    default: 0,
    name: 'grand_total',
    transformer: requiredNumericTransformer,
  })
  grandTotal!: number;

  @Column({
    type: 'numeric',
    precision: 12,
    scale: 2,
    default: 0,
    name: 'amount_paid',
    transformer: requiredNumericTransformer,
  })
  amountPaid!: number;

  @Column({
    type: 'numeric',
    precision: 12,
    scale: 2,
    default: 0,
    name: 'balance_due',
    transformer: requiredNumericTransformer,
  })
  balanceDue!: number;

  @Column({ type: 'int', name: 'total_visits', default: 4 })
  totalVisits!: number;

  @Column({ type: 'int', name: 'completed_visits', default: 0 })
  completedVisits!: number;

  @Column({ type: 'varchar', length: 30, default: 'Active' })
  status!: AmcContractStatus;

  @Column({ type: 'varchar', length: 255, name: 'payment_method', nullable: true })
  paymentMethod!: string | null;

  @Column({ type: 'varchar', length: 30, name: 'due_date', nullable: true })
  dueDate!: string | null;

  @Column({ type: 'varchar', length: 30, name: 'next_service_date', nullable: true })
  nextServiceDate!: string | null;

  @Column({ type: 'text', nullable: true })
  notes!: string | null;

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
