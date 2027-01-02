import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { unixTimestampTransformer } from '../../utils/unix-time';
import { requiredNumericTransformer } from '../../utils/numeric';

@Entity({ name: 'invoices' })
@Index('idx_invoices_customer', ['customerId'])
@Index('idx_invoices_category', ['invoiceCategory'])
@Index('idx_invoices_source', ['sourceType', 'sourceId'])
@Index('idx_invoices_status', ['status'])
@Index('idx_invoices_balance_due', ['balanceDue'])
export class Invoice {
  @PrimaryGeneratedColumn('uuid', { name: 'invoice_id' })
  invoiceId!: string;

  @Column({ type: 'uuid', name: 'organization_id' })
  organizationId!: string;

  @Column({ type: 'varchar', length: 100, name: 'invoice_number' })
  invoiceNumber!: string;

  @Column({ type: 'uuid', name: 'customer_id', nullable: true })
  customerId!: string | null;

  @Column({ type: 'varchar', length: 255, name: 'customer_name' })
  customerName!: string;

  @Column({ type: 'varchar', length: 50, name: 'customer_phone', nullable: true })
  customerPhone!: string | null;

  @Column({ type: 'varchar', length: 255, name: 'customer_email', nullable: true })
  customerEmail!: string | null;

  @Column({ type: 'text', name: 'customer_address', nullable: true })
  customerAddress!: string | null;

  @Column({ type: 'varchar', length: 50, name: 'invoice_category' })
  invoiceCategory!: string;

  @Column({ type: 'varchar', length: 30, name: 'revenue_stream', nullable: true })
  revenueStream?: string | null;

  @Column({ type: 'uuid', name: 'product_category_id', nullable: true })
  productCategoryId?: string | null;

  @Column({ type: 'varchar', length: 30, name: 'service_type', nullable: true })
  serviceType?: string | null;

  @Column({ type: 'varchar', length: 50, name: 'source_type' })
  sourceType!: string;

  @Column({ type: 'varchar', length: 100, name: 'source_id', nullable: true })
  sourceId!: string | null;

  @Column({ type: 'bigint', name: 'invoice_date', transformer: unixTimestampTransformer })
  invoiceDate!: number;

  @Column({ type: 'bigint', name: 'due_date', nullable: true, transformer: unixTimestampTransformer })
  dueDate!: number | null;

  @Column({ type: 'numeric', precision: 12, scale: 2, default: 0, transformer: requiredNumericTransformer })
  subtotal!: number;

  @Column({ type: 'numeric', precision: 12, scale: 2, name: 'tax_amount', default: 0, transformer: requiredNumericTransformer })
  taxAmount!: number;

  @Column({ type: 'numeric', precision: 12, scale: 2, name: 'discount_amount', default: 0, transformer: requiredNumericTransformer })
  discountAmount!: number;

  @Column({ type: 'numeric', precision: 12, scale: 2, name: 'exchange_amount', default: 0, transformer: requiredNumericTransformer })
  exchangeAmount!: number;

  @Column({ type: 'numeric', precision: 12, scale: 2, name: 'grand_total', default: 0, transformer: requiredNumericTransformer })
  grandTotal!: number;

  @Column({ type: 'numeric', precision: 12, scale: 2, name: 'amount_paid', default: 0, transformer: requiredNumericTransformer })
  amountPaid!: number;

  @Column({ type: 'numeric', precision: 12, scale: 2, name: 'advance_applied_amount', default: 0, transformer: requiredNumericTransformer })
  advanceAppliedAmount!: number;

  @Column({ type: 'numeric', precision: 12, scale: 2, name: 'balance_due', default: 0, transformer: requiredNumericTransformer })
  balanceDue!: number;

  @Column({ type: 'varchar', length: 50, default: 'Pending' })
  status!: string;

  @Column({ type: 'varchar', length: 100, name: 'payment_terms', nullable: true })
  paymentTerms!: string | null;

  @Column({ type: 'text', nullable: true })
  notes!: string | null;

  @Column({ type: 'varchar', length: 20, name: 'sales_source_type', nullable: true })
  salesSourceType!: 'lead_source' | 'referral' | null;

  @Column({ type: 'uuid', name: 'sales_lead_source_id', nullable: true })
  salesLeadSourceId!: string | null;

  @Column({ type: 'uuid', name: 'sales_referral_id', nullable: true })
  salesReferralId!: string | null;

  @Column({ type: 'varchar', length: 255, name: 'sales_source_name', nullable: true })
  salesSourceName!: string | null;

  @Column({ type: 'boolean', name: 'is_deleted', default: false })
  isDeleted!: boolean;

  @Column({ type: 'varchar', length: 50, name: 'import_source', nullable: true })
  importSource?: string | null;

  @Column({ type: 'varchar', length: 120, name: 'external_ref', nullable: true })
  externalRef?: string | null;

  @Column({ type: 'boolean', name: 'is_historical', default: false })
  isHistorical?: boolean;

  @Column({ type: 'jsonb', name: 'historical_line_items', nullable: true })
  historicalLineItems?: Array<{
    name: string;
    hsn?: string;
    quantity: number;
    unitPrice: number;
    discountAmount?: number;
    taxableAmount: number;
    gstRate: number;
    taxAmount: number;
    lineTotal: number;
  }> | null;

  @Column({ type: 'bigint', name: 'created_date', transformer: unixTimestampTransformer })
  createdDate!: number;

  @Column({ type: 'bigint', name: 'updated_date', transformer: unixTimestampTransformer })
  updatedDate!: number;

  @Column({ type: 'uuid', name: 'created_by', nullable: true })
  createdBy!: string | null;

  @Column({ type: 'uuid', name: 'updated_by', nullable: true })
  updatedBy!: string | null;
}

