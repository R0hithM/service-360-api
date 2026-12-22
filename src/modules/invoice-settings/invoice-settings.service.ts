import { Service } from 'typedi';
import { dbConfig } from '../../config/db';
import { ApiError } from '../../models/api-error';
import { Organization } from '../../models/entities/organization';
import { OrganizationInvoiceSettings } from '../../models/entities/organization-invoice-settings';
import { unixSeconds } from '../../utils/unix-time';
import { OrganizationActivityService } from '../superadmin/activity-logs/org-activity.service';
import {
  InvoiceBrandingDto,
  InvoiceBrandingUpdateInput,
  PaymentRemittanceDisplayMode,
  SignatureAlignment,
  UpiQrSourceType,
} from './invoice-settings.schema';

@Service()
export class InvoiceSettingsService {
  private buildDto(org: Organization, settings: OrganizationInvoiceSettings | null): InvoiceBrandingDto {
    return {
      organizationId: org.organizationId,
      selectedTemplateName: settings?.selectedTemplateName || 'professional-corporate',
      selectedTemplateVersion: settings?.selectedTemplateVersion || '1.0.0',
      salesTemplateName: settings?.salesTemplateName || settings?.selectedTemplateName || 'professional-corporate',
      quotationTemplateName: settings?.quotationTemplateName || 'professional-corporate',
      purchaseTemplateName: settings?.purchaseTemplateName || 'professional-corporate',
      serviceTemplateName: settings?.serviceTemplateName || 'service-classic',
      invoicePrefix: settings?.invoicePrefix || 'INV-',
      defaultGstRate: settings?.defaultGstRate ?? '',
      stateName: org.state || '',
      stateCode: settings?.stateCode || '',
      logoUrl: settings?.logoUrl ?? undefined,
      showLogoOnInvoice: settings?.showLogoOnInvoice ?? true,
      logoHeight: settings?.logoHeight ?? 44,
      companyName: org.name,
      companyTagline: settings?.companyTagline ?? '',
      companyEmail: org.contactEmail || '',
      companyPhone: org.contactMobile || '',
      addressLine1: org.addressLine1 || '',
      addressLine2: org.addressLine2 || '',
      gstin: org.gstin || '',
      panNumber: org.pan ?? '',
      websiteUrl: org.website ?? '',
      showBankDetailsOnInvoice: settings?.showBankDetailsOnInvoice ?? true,
      paymentDisplayMode: (settings?.paymentDisplayMode as PaymentRemittanceDisplayMode) || 'both',
      upiQrSourceType: (settings?.upiQrSourceType as UpiQrSourceType) || 'auto_generated',
      customUpiQrUrl: settings?.customUpiQrUrl ?? undefined,
      upiId: settings?.upiId ?? '',
      upiPayeeName: settings?.upiPayeeName ?? '',
      bankName: settings?.bankName ?? '',
      accountNumber: settings?.accountNumber ?? '',
      ifscCode: settings?.ifscCode ?? '',
      branchName: settings?.branchName ?? '',
      accountType: (settings?.accountType as 'Current' | 'Savings' | '') ?? '',
      signatureUrl: settings?.signatureUrl ?? undefined,
      signatoryName: settings?.signatoryName || '',
      signatoryDesignation: settings?.signatoryDesignation || '',
      showSignatureOnInvoice: settings?.showSignatureOnInvoice ?? true,
      stampUrl: settings?.stampUrl ?? undefined,
      showStampOnInvoice: settings?.showStampOnInvoice ?? true,
      signatureAlignment: (settings?.signatureAlignment as SignatureAlignment) || 'right',
      invoiceNotes: settings?.invoiceNotes ?? '',
      termsAndConditions: settings?.termsAndConditions ?? '',
      footerText: settings?.footerText ?? '',
      jurisdiction: settings?.jurisdiction ?? '',
      invoiceCopyType: settings?.invoiceCopyType ?? 'Original for Recipient',
    };
  }

  public async getBranding(organizationId: string): Promise<InvoiceBrandingDto> {
    const scope = 'InvoiceSettings.getBranding';
    const org = await dbConfig.getRepository(Organization).findOne({ where: { organizationId } });
    if (!org) {
      throw new ApiError(scope, 'Organization not found.');
    }
    const settings = await dbConfig
      .getRepository(OrganizationInvoiceSettings)
      .findOne({ where: { organizationId } });
    return this.buildDto(org, settings);
  }

  public async updateBranding(
    organizationId: string,
    input: InvoiceBrandingUpdateInput,
  ): Promise<InvoiceBrandingDto> {
    const scope = 'InvoiceSettings.updateBranding';
    const now = unixSeconds();

    return dbConfig.transaction(async (manager) => {
      const orgRepo = manager.getRepository(Organization);
      const settingsRepo = manager.getRepository(OrganizationInvoiceSettings);

      const org = await orgRepo.findOne({ where: { organizationId } });
      if (!org) {
        throw new ApiError(scope, 'Organization not found.');
      }

      let orgChanged = false;
      if (input.companyName !== undefined) {
        org.name = input.companyName;
        orgChanged = true;
      }
      if (input.companyEmail !== undefined) {
        org.contactEmail = input.companyEmail || null;
        orgChanged = true;
      }
      if (input.companyPhone !== undefined) {
        org.contactMobile = input.companyPhone || null;
        orgChanged = true;
      }
      if (input.addressLine1 !== undefined) {
        org.addressLine1 = input.addressLine1 || null;
        orgChanged = true;
      }
      if (input.addressLine2 !== undefined) {
        org.addressLine2 = input.addressLine2 || null;
        orgChanged = true;
      }
      if (input.stateName !== undefined) {
        org.state = input.stateName || null;
        orgChanged = true;
      }
      if (input.gstin !== undefined) {
        org.gstin = input.gstin || null;
        orgChanged = true;
      }
      if (input.panNumber !== undefined) {
        org.pan = input.panNumber || null;
        orgChanged = true;
      }
      if (input.websiteUrl !== undefined) {
        org.website = input.websiteUrl || null;
        orgChanged = true;
      }
      if (orgChanged) {
        org.updatedDate = now;
        await orgRepo.save(org);
      }

      let settings = await settingsRepo.findOne({ where: { organizationId } });
      if (!settings) {
        settings = settingsRepo.create({
          organizationId,
          createdDate: now,
          updatedDate: now,
        });
      }

      if (input.selectedTemplateName !== undefined) settings.selectedTemplateName = input.selectedTemplateName;
      if (input.selectedTemplateVersion !== undefined) settings.selectedTemplateVersion = input.selectedTemplateVersion;
      if (input.salesTemplateName !== undefined) settings.salesTemplateName = input.salesTemplateName;
      if (input.quotationTemplateName !== undefined) settings.quotationTemplateName = input.quotationTemplateName;
      if (input.purchaseTemplateName !== undefined) settings.purchaseTemplateName = input.purchaseTemplateName;
      if (input.serviceTemplateName !== undefined) settings.serviceTemplateName = input.serviceTemplateName;
      if (input.invoicePrefix !== undefined) settings.invoicePrefix = input.invoicePrefix;
      if (input.defaultGstRate !== undefined) settings.defaultGstRate = input.defaultGstRate ?? '';
      if (input.stateCode !== undefined) settings.stateCode = input.stateCode || null;
      if (input.companyTagline !== undefined) settings.companyTagline = input.companyTagline;
      if (input.logoUrl !== undefined) settings.logoUrl = input.logoUrl;
      if (input.showLogoOnInvoice !== undefined) settings.showLogoOnInvoice = input.showLogoOnInvoice;
      if (input.logoHeight !== undefined) settings.logoHeight = input.logoHeight;
      if (input.showBankDetailsOnInvoice !== undefined) {
        settings.showBankDetailsOnInvoice = input.showBankDetailsOnInvoice;
      }
      if (input.paymentDisplayMode !== undefined) settings.paymentDisplayMode = input.paymentDisplayMode;
      if (input.upiQrSourceType !== undefined) settings.upiQrSourceType = input.upiQrSourceType;
      if (input.customUpiQrUrl !== undefined) settings.customUpiQrUrl = input.customUpiQrUrl;
      if (input.upiId !== undefined) settings.upiId = input.upiId;
      if (input.upiPayeeName !== undefined) settings.upiPayeeName = input.upiPayeeName;
      if (input.bankName !== undefined) settings.bankName = input.bankName;
      if (input.accountNumber !== undefined) settings.accountNumber = input.accountNumber;
      if (input.ifscCode !== undefined) settings.ifscCode = input.ifscCode;
      if (input.branchName !== undefined) settings.branchName = input.branchName;
      if (input.accountType !== undefined) settings.accountType = input.accountType ?? '';
      if (input.signatureUrl !== undefined) settings.signatureUrl = input.signatureUrl;
      if (input.signatoryName !== undefined) settings.signatoryName = input.signatoryName;
      if (input.signatoryDesignation !== undefined) settings.signatoryDesignation = input.signatoryDesignation;
      if (input.showSignatureOnInvoice !== undefined) settings.showSignatureOnInvoice = input.showSignatureOnInvoice;
      if (input.stampUrl !== undefined) settings.stampUrl = input.stampUrl;
      if (input.showStampOnInvoice !== undefined) settings.showStampOnInvoice = input.showStampOnInvoice;
      if (input.signatureAlignment !== undefined) settings.signatureAlignment = input.signatureAlignment;
      if (input.invoiceNotes !== undefined) settings.invoiceNotes = input.invoiceNotes;
      if (input.termsAndConditions !== undefined) settings.termsAndConditions = input.termsAndConditions;
      if (input.footerText !== undefined) settings.footerText = input.footerText;
      if (input.jurisdiction !== undefined) settings.jurisdiction = input.jurisdiction;
      if (input.invoiceCopyType !== undefined) settings.invoiceCopyType = input.invoiceCopyType;

      settings.updatedDate = now;
      const savedSettings = await settingsRepo.save(settings);
      void OrganizationActivityService.log({
        organizationId,
        activityType: 'organization.settings_updated',
        description: `Updated company profile / branding settings for ${org.name}`,
        referenceId: organizationId,
      });
      return this.buildDto(org, savedSettings);
    });
  }
}
