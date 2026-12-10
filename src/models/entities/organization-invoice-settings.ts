import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { unixTimestampTransformer } from '../../utils/unix-time';

@Entity({ name: 'organization_invoice_settings' })
export class OrganizationInvoiceSettings {
  @PrimaryGeneratedColumn('uuid', { name: 'setting_id' })
  settingId!: string;

  @Index('uq_org_invoice_settings_org_id', { unique: true })
  @Column({ type: 'uuid', name: 'organization_id' })
  organizationId!: string;

  @Column({ type: 'varchar', length: 64, name: 'selected_template_name', default: 'professional-corporate' })
  selectedTemplateName!: string;

  @Column({ type: 'varchar', length: 32, name: 'selected_template_version', default: '1.0.0' })
  selectedTemplateVersion!: string;

  @Column({ type: 'varchar', length: 64, name: 'sales_template_name', default: 'professional-corporate' })
  salesTemplateName!: string;

  @Column({ type: 'varchar', length: 64, name: 'quotation_template_name', default: 'professional-corporate' })
  quotationTemplateName!: string;

  @Column({ type: 'varchar', length: 64, name: 'purchase_template_name', default: 'professional-corporate' })
  purchaseTemplateName!: string;

  @Column({ type: 'varchar', length: 64, name: 'service_template_name', default: 'service-classic' })
  serviceTemplateName!: string;

  @Column({ type: 'varchar', length: 32, name: 'invoice_prefix', default: 'INV-' })
  invoicePrefix!: string;

  @Column({ type: 'varchar', length: 16, name: 'default_gst_rate', default: '' })
  defaultGstRate!: string;

  @Column({ type: 'varchar', length: 16, name: 'state_code', nullable: true })
  stateCode!: string | null;

  @Column({ type: 'bigint', name: 'gst_start_date', nullable: true, transformer: unixTimestampTransformer })
  gstStartDate!: number | null;

  @Column({ type: 'varchar', length: 255, name: 'company_tagline', nullable: true })
  companyTagline!: string | null;

  @Column({ type: 'text', name: 'logo_url', nullable: true })
  logoUrl!: string | null;

  @Column({ type: 'boolean', name: 'show_logo_on_invoice', default: true })
  showLogoOnInvoice!: boolean;

  @Column({ type: 'integer', name: 'logo_height', default: 44 })
  logoHeight!: number;

  @Column({ type: 'boolean', name: 'show_bank_details_on_invoice', default: true })
  showBankDetailsOnInvoice!: boolean;

  @Column({ type: 'varchar', length: 32, name: 'payment_display_mode', default: 'both' })
  paymentDisplayMode!: string;

  @Column({ type: 'varchar', length: 32, name: 'upi_qr_source_type', default: 'auto_generated' })
  upiQrSourceType!: string;

  @Column({ type: 'text', name: 'custom_upi_qr_url', nullable: true })
  customUpiQrUrl!: string | null;

  @Column({ type: 'varchar', length: 120, name: 'upi_id', nullable: true })
  upiId!: string | null;

  @Column({ type: 'varchar', length: 160, name: 'upi_payee_name', nullable: true })
  upiPayeeName!: string | null;

  @Column({ type: 'varchar', length: 160, name: 'bank_name', nullable: true })
  bankName!: string | null;

  @Column({ type: 'varchar', length: 64, name: 'account_number', nullable: true })
  accountNumber!: string | null;

  @Column({ type: 'varchar', length: 32, name: 'ifsc_code', nullable: true })
  ifscCode!: string | null;

  @Column({ type: 'varchar', length: 160, name: 'branch_name', nullable: true })
  branchName!: string | null;

  @Column({ type: 'varchar', length: 32, name: 'account_type', default: '' })
  accountType!: string;

  @Column({ type: 'text', name: 'signature_url', nullable: true })
  signatureUrl!: string | null;

  @Column({ type: 'varchar', length: 160, name: 'signatory_name', nullable: true })
  signatoryName!: string | null;

  @Column({ type: 'varchar', length: 160, name: 'signatory_designation', nullable: true })
  signatoryDesignation!: string | null;

  @Column({ type: 'boolean', name: 'show_signature_on_invoice', default: true })
  showSignatureOnInvoice!: boolean;

  @Column({ type: 'text', name: 'stamp_url', nullable: true })
  stampUrl!: string | null;

  @Column({ type: 'boolean', name: 'show_stamp_on_invoice', default: true })
  showStampOnInvoice!: boolean;

  @Column({ type: 'varchar', length: 16, name: 'signature_alignment', default: 'right' })
  signatureAlignment!: string;

  @Column({ type: 'text', name: 'invoice_notes', nullable: true })
  invoiceNotes!: string | null;

  @Column({ type: 'text', name: 'terms_and_conditions', nullable: true })
  termsAndConditions!: string | null;

  @Column({ type: 'text', name: 'footer_text', nullable: true })
  footerText!: string | null;

  @Column({ type: 'varchar', length: 255, nullable: true })
  jurisdiction!: string | null;

  @Column({ type: 'varchar', length: 120, name: 'invoice_copy_type', nullable: true })
  invoiceCopyType!: string | null;

  @Column({ type: 'bigint', name: 'created_date', transformer: unixTimestampTransformer })
  createdDate!: number;

  @Column({ type: 'bigint', name: 'updated_date', transformer: unixTimestampTransformer })
  updatedDate!: number;
}
