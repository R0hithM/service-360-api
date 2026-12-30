import { Service } from 'typedi';
import { ApiError } from '../../models/api-error';
import { LeadSource } from '../../models/entities/lead-source';
import { Referral } from '../../models/entities/referral';
import { Quotation } from '../../models/entities/quotation';
import { QuotationItem } from '../../models/entities/quotation-item';
import { QuotationStatus } from '../../models/entities/simple-masters';
import { unixSeconds } from '../../utils/unix-time';
import {
  ACCEPTED_STATUS_CODE,
  CreateQuotationRow,
  QuotationRepository,
  REJECTED_STATUS_CODE,
} from './quotation.repository';
import {
  ChangeQuotationStatusInput,
  CreateQuotationInput,
  DiscountType,
  GstOption,
  QuotationDetailDto,
  QuotationItemDto,
  QuotationItemInput,
  QuotationListDto,
  QuotationListFilter,
  QuotationListResult,
  QuotationSourceRef,
  QuotationStats,
  QuotationStatusRef,
  UpdateQuotationInput,
} from './quotations.schema';

@Service()
export class QuotationService {
  constructor(private readonly quotationRepository: QuotationRepository) {}

  /** Paginated, filterable quotation list for the caller's organization. */
  async list(filter: QuotationListFilter): Promise<QuotationListResult> {
    const { rows, total } = await this.quotationRepository.list(filter);

    // Batched lookups (one query each) so list rows carry resolved refs with no N+1.
    const [sourcesById, referralsById, itemCountsById] = await Promise.all([
      this.quotationRepository.findSources(
        filter.organizationId,
        rows.map((quotation) => quotation.leadSourceId),
      ),
      this.quotationRepository.findReferrals(
        filter.organizationId,
        rows.map((quotation) => quotation.referralId),
      ),
      this.quotationRepository.countItemsByQuotationIds(
        filter.organizationId,
        rows.map((quotation) => quotation.quotationId),
      ),
    ]);

    return {
      totalPages: total === 0 ? 0 : Math.ceil(total / filter.limit),
      totalElements: total,
      pageOffset: filter.page,
      pageSize: filter.limit,
      data: rows.map((quotation) =>
        this.toListDto(
          quotation,
          quotation.leadSourceId ? (sourcesById.get(quotation.leadSourceId) ?? null) : null,
          quotation.referralId ? (referralsById.get(quotation.referralId) ?? null) : null,
          itemCountsById.get(quotation.quotationId) ?? 0,
        ),
      ),
    };
  }

  /** Aggregate quotation KPIs: total, per-status counts and quoted values. */
  async stats(organizationId: string): Promise<QuotationStats> {
    const [raw, statuses] = await Promise.all([
      this.quotationRepository.statsRaw(organizationId),
      this.quotationRepository.findActiveStatuses(organizationId),
    ]);

    return {
      total: raw.total,
      byStatus: statuses.map((status) => ({
        id: status.quotationStatusId,
        name: status.name,
        color: status.color,
        count: raw.statusCounts.get(status.quotationStatusId) ?? 0,
      })),
      totalQuotedValue: raw.totalQuotedValue,
      acceptedValue: raw.acceptedValue,
      newThisMonth: raw.newThisMonth,
    };
  }

  /**
   * Creates a quotation (header + item lines) after validating every
   * reference. The code (QT00001 style) and line numbers are system-assigned.
   */
  async create(
    input: CreateQuotationInput,
    organizationId: string,
    userId: string,
  ): Promise<QuotationDetailDto> {
    const scope = 'Quotations.create';
    const sourceType: 'lead_source' | 'referral' =
      input.sourceType ?? (input.referralId ? 'referral' : 'lead_source');
    let leadSourceId: string | null = null;
    let referralId: string | null = null;

    if (sourceType === 'referral') {
      if (!input.referralId) {
        throw new ApiError(scope, 'Referral is required when sourceType is referral');
      }
      const referral = await this.quotationRepository.findReferral(
        organizationId,
        input.referralId,
      );
      if (!referral || referral.status !== 'Active') {
        throw new ApiError(scope, 'Active referral not found for this organization');
      }
      referralId = referral.referralId;
    } else {
      if (!input.leadSourceId) {
        throw new ApiError(scope, 'Lead source is required');
      }
      const source = await this.quotationRepository.findSource(organizationId, input.leadSourceId);
      if (!source || !source.isActive) {
        throw new ApiError(scope, 'Lead source not found for this organization');
      }
      leadSourceId = source.leadSourceId;
    }

    const nowSec = unixSeconds();
    let quotationStatusId = input.quotationStatusId;
    if (quotationStatusId) {
      await this.requireStatus(scope, organizationId, quotationStatusId);
      const activeStatuses = await this.quotationRepository.findActiveStatuses(organizationId);
      const requested = activeStatuses.find((s) => s.quotationStatusId === quotationStatusId);
      const reqName = requested?.name.trim().toLowerCase() ?? '';
      if (reqName === 'new' || reqName === 'draft') {
        const sharedStatus = await this.quotationRepository.ensureQuotationSharedStatus(
          organizationId,
          userId,
          nowSec,
        );
        quotationStatusId = sharedStatus.quotationStatusId;
      }
    } else {
      const sharedStatus = await this.quotationRepository.ensureQuotationSharedStatus(
        organizationId,
        userId,
        nowSec,
      );
      quotationStatusId = sharedStatus.quotationStatusId;
    }

    if (input.customerId) {
      const customer = await this.quotationRepository.findCustomer(
        organizationId,
        input.customerId,
      );
      if (!customer) {
        throw new ApiError(scope, 'Customer not found for this organization');
      }
    }
    if (input.leadId) {
      const lead = await this.quotationRepository.findLead(organizationId, input.leadId);
      if (!lead) {
        throw new ApiError(scope, 'Lead not found for this organization');
      }
    }
    await this.requireItemRefs(scope, organizationId, input.items);

    const row: CreateQuotationRow = {
      customerId: input.customerId ?? null,
      customerName: input.customerName,
      customerPhone: input.customerPhone,
      address: input.address ?? null,
      sourceType,
      leadSourceId,
      referralId,
      referrerName: input.referrerName ?? null,
      referrerPhone: input.referrerPhone ?? null,
      leadId: input.leadId ?? null,
      quoteDate: input.quoteDate,
      validUntil: input.validUntil,
      gstOption: input.gstOption ?? 'excluded',
      extraDiscountType: input.extraDiscountType ?? 'amount',
      extraDiscountValue: input.extraDiscountValue ?? 0,
      grossMrp: input.grossMrp ?? 0,
      itemDiscountAmount: input.itemDiscountAmount ?? 0,
      overallDiscountAmount: input.overallDiscountAmount ?? 0,
      netTaxableAmount: input.netTaxableAmount ?? 0,
      taxAmount: input.taxAmount ?? 0,
      cgstAmount: input.cgstAmount ?? 0,
      sgstAmount: input.sgstAmount ?? 0,
      igstAmount: input.igstAmount ?? 0,
      roundOff: input.roundOff ?? 0,
      grandTotal: input.grandTotal ?? 0,
      quotationStatusId,
      items: input.items,
    };

    const quotation = await this.quotationRepository.create(
      organizationId,
      userId,
      unixSeconds(),
      row,
    );
    return this.loadDetail(quotation.quotationId, organizationId);
  }

  /**
   * Corrects a quotation (wrong items, wrong discount, ...). Accepts partial
   * header edits; when `items` is present the whole set is replaced. Blocked
   * once the quotation is Accepted or Rejected - use the status endpoint to
   * move it out of those states first.
   */
  async update(
    quotationId: string,
    input: UpdateQuotationInput,
    organizationId: string,
    userId: string,
  ): Promise<QuotationDetailDto> {
    const scope = 'Quotations.update';
    const quotation = await this.requireQuotation(scope, organizationId, quotationId);
    this.requireEditable(scope, quotation);

    const patch: Partial<Quotation> = {};
    if (input.customerId !== undefined) patch.customerId = input.customerId;
    if (input.customerName !== undefined) patch.customerName = input.customerName;
    if (input.customerPhone !== undefined) patch.customerPhone = input.customerPhone;
    if (input.address !== undefined) patch.address = input.address;
    if (input.referrerName !== undefined) patch.referrerName = input.referrerName;
    if (input.referrerPhone !== undefined) patch.referrerPhone = input.referrerPhone;
    if (input.leadId !== undefined) patch.leadId = input.leadId;
    if (input.quoteDate !== undefined) patch.quoteDate = input.quoteDate;
    if (input.validUntil !== undefined) patch.validUntil = input.validUntil;
    if (input.gstOption !== undefined) patch.gstOption = input.gstOption;
    if (input.extraDiscountType !== undefined) {
      patch.extraDiscountType = input.extraDiscountType;
    }
    if (input.extraDiscountValue !== undefined) {
      patch.extraDiscountValue = input.extraDiscountValue;
    }
    if (input.grossMrp !== undefined) patch.grossMrp = input.grossMrp;
    if (input.itemDiscountAmount !== undefined) {
      patch.itemDiscountAmount = input.itemDiscountAmount;
    }
    if (input.overallDiscountAmount !== undefined) {
      patch.overallDiscountAmount = input.overallDiscountAmount;
    }
    if (input.netTaxableAmount !== undefined) {
      patch.netTaxableAmount = input.netTaxableAmount;
    }
    if (input.taxAmount !== undefined) patch.taxAmount = input.taxAmount;
    if (input.cgstAmount !== undefined) patch.cgstAmount = input.cgstAmount;
    if (input.sgstAmount !== undefined) patch.sgstAmount = input.sgstAmount;
    if (input.igstAmount !== undefined) patch.igstAmount = input.igstAmount;
    if (input.roundOff !== undefined) patch.roundOff = input.roundOff;
    if (input.grandTotal !== undefined) patch.grandTotal = input.grandTotal;

    if (
      input.sourceType !== undefined ||
      input.leadSourceId !== undefined ||
      input.referralId !== undefined
    ) {
      const nextSourceType: 'lead_source' | 'referral' =
        input.sourceType ??
        (input.referralId
          ? 'referral'
          : input.leadSourceId
            ? 'lead_source'
            : quotation.sourceType || 'lead_source');
      if (nextSourceType === 'referral') {
        const nextReferralId =
          input.referralId !== undefined ? input.referralId : quotation.referralId;
        if (!nextReferralId) {
          throw new ApiError(scope, 'Referral is required when sourceType is referral');
        }
        const referral = await this.quotationRepository.findReferral(
          organizationId,
          nextReferralId,
        );
        if (!referral || referral.status !== 'Active') {
          throw new ApiError(scope, 'Active referral not found for this organization');
        }
        patch.sourceType = 'referral';
        patch.referralId = referral.referralId;
        patch.leadSourceId = null;
      } else {
        const nextLeadSourceId =
          input.leadSourceId !== undefined ? input.leadSourceId : quotation.leadSourceId;
        if (!nextLeadSourceId) {
          throw new ApiError(scope, 'Lead source is required');
        }
        const source = await this.quotationRepository.findSource(organizationId, nextLeadSourceId);
        if (!source || !source.isActive) {
          throw new ApiError(scope, 'Lead source not found for this organization');
        }
        patch.sourceType = 'lead_source';
        patch.leadSourceId = source.leadSourceId;
        patch.referralId = null;
      }
    }
    if (input.quotationStatusId !== undefined) {
      await this.requireStatus(scope, organizationId, input.quotationStatusId);
      patch.quotationStatusId = input.quotationStatusId;
    }
    if (input.customerId) {
      const customer = await this.quotationRepository.findCustomer(
        organizationId,
        input.customerId,
      );
      if (!customer) {
        throw new ApiError(scope, 'Customer not found for this organization');
      }
    }
    if (input.leadId) {
      const lead = await this.quotationRepository.findLead(organizationId, input.leadId);
      if (!lead) {
        throw new ApiError(scope, 'Lead not found for this organization');
      }
    }

    let items: QuotationItemInput[] | null = null;
    if (input.items !== undefined) {
      await this.requireItemRefs(scope, organizationId, input.items);
      items = input.items;
    }

    await this.quotationRepository.update(
      organizationId,
      userId,
      unixSeconds(),
      quotationId,
      patch,
      items,
    );
    return this.loadDetail(quotationId, organizationId);
  }

  /** Moves the quotation to any other active status (free transitions). */
  async changeStatus(
    quotationId: string,
    input: ChangeQuotationStatusInput,
    organizationId: string,
    userId: string,
  ): Promise<QuotationDetailDto> {
    const scope = 'Quotations.changeStatus';
    await this.requireQuotation(scope, organizationId, quotationId);
    await this.requireStatus(scope, organizationId, input.quotationStatusId);

    await this.quotationRepository.updateStatus(
      organizationId,
      userId,
      quotationId,
      input.quotationStatusId,
    );
    return this.loadDetail(quotationId, organizationId);
  }

  /** Fetch a single quotation by ID including line items and resolved relations. */
  async getById(quotationId: string, organizationId: string): Promise<QuotationDetailDto> {
    return this.loadDetail(quotationId, organizationId);
  }

  // --------------------------------------------------------------- validators


  /** Loads the quotation (status relation included) and rejects missing/deleted rows. */
  private async requireQuotation(
    scope: string,
    organizationId: string,
    quotationId: string,
  ): Promise<Quotation> {
    const quotation = await this.quotationRepository.findById(organizationId, quotationId);
    if (!quotation || quotation.isDeleted) {
      throw new ApiError(scope, 'Quotation not found for this organization');
    }
    return quotation;
  }

  /**
   * Light edit-lock rule: once a quotation is Accepted or Rejected the header
   * and items are final. Status changes themselves stay free (changeStatus).
   */
  private requireEditable(scope: string, quotation: Quotation): void {
    const statusCode = quotation.quotationStatus?.code;
    if (statusCode === ACCEPTED_STATUS_CODE || statusCode === REJECTED_STATUS_CODE) {
      throw new ApiError(scope, 'Quotations in Accepted or Rejected status cannot be edited');
    }
  }

  private async requireStatus(
    scope: string,
    organizationId: string,
    quotationStatusId: string,
  ): Promise<void> {
    const status = await this.quotationRepository.findStatus(organizationId, quotationStatusId);
    if (!status || !status.isActive) {
      throw new ApiError(scope, 'Quotation status not found for this organization');
    }
  }

  /** Batched existence checks for the product/tax references on the item lines. */
  private async requireItemRefs(
    scope: string,
    organizationId: string,
    items: QuotationItemInput[],
  ): Promise<void> {
    const productIds = [
      ...new Set(
        items
          .map((item) => item.productId ?? null)
          .filter((value): value is string => value !== null),
      ),
    ];
    if (productIds.length > 0) {
      const products = await this.quotationRepository.findProducts(organizationId, productIds);
      if (products.length !== productIds.length) {
        throw new ApiError(scope, 'One or more products not found for this organization');
      }
    }

    const taxIds = [
      ...new Set(
        items.map((item) => item.taxId ?? null).filter((value): value is string => value !== null),
      ),
    ];
    if (taxIds.length > 0) {
      const taxes = await this.quotationRepository.findTaxes(organizationId, taxIds);
      if (taxes.length !== taxIds.length) {
        throw new ApiError(scope, 'One or more taxes not found for this organization');
      }
    }
  }

  /** Reloads the quotation with its items and resolved refs for the response. */
  private async loadDetail(
    quotationId: string,
    organizationId: string,
  ): Promise<QuotationDetailDto> {
    const quotation = await this.quotationRepository.findById(organizationId, quotationId);
    if (!quotation || quotation.isDeleted) {
      throw new ApiError('Quotations.detail', 'Quotation not found for this organization');
    }

    const [items, sources, referrals] = await Promise.all([
      this.quotationRepository.findItems(quotationId),
      this.quotationRepository.findSources(organizationId, [quotation.leadSourceId]),
      this.quotationRepository.findReferrals(organizationId, [quotation.referralId]),
    ]);

    return this.toDetailDto(
      quotation,
      items,
      quotation.leadSourceId ? (sources.get(quotation.leadSourceId) ?? null) : null,
      quotation.referralId ? (referrals.get(quotation.referralId) ?? null) : null,
    );
  }

  // ------------------------------------------------------------------ mappers

  private toStatusRef(status: QuotationStatus): QuotationStatusRef {
    return { id: status.quotationStatusId, name: status.name, color: status.color };
  }

  private toSourceRef(source: LeadSource): QuotationSourceRef {
    return { id: source.leadSourceId, name: source.name, color: source.color };
  }

  private toItemDto(item: QuotationItem): QuotationItemDto {
    return {
      id: item.quotationItemId,
      lineNo: item.lineNo,
      productId: item.productId,
      productName: item.productName,
      hsn: item.hsn,
      taxId: item.taxId,
      quantity: item.quantity,
      mrp: item.mrp,
      discountType: item.discountType as DiscountType,
      discountValue: item.discountValue,
      offerPrice: item.offerPrice,
      discountAmount: item.discountAmount,
      discountPercent: item.discountPercent,
      gstRate: item.gstRate,
      taxableAmount: item.taxableAmount,
      taxAmount: item.taxAmount,
      lineTotal: item.lineTotal,
    };
  }

  /**
   * Maps the full quotation. The status relation is eager-loaded via typeorm,
   * and the source ref comes from the batched lookup, so this is a pure
   * mapper with no extra queries. Fallback refs keep the payload shape stable
   * even if a master row somehow went missing.
   */
  private toDetailDto(
    quotation: Quotation,
    items: QuotationItem[],
    source: LeadSource | null,
    referral: Referral | null,
  ): QuotationDetailDto {
    return {
      id: quotation.quotationId,
      code: quotation.code,
      customerId: quotation.customerId,
      customerName: quotation.customerName,
      customerPhone: quotation.customerPhone,
      address: quotation.address,
      sourceType: quotation.sourceType ?? (quotation.referralId ? 'referral' : 'lead_source'),
      leadSource: source
        ? this.toSourceRef(source)
        : quotation.leadSourceId
          ? { id: quotation.leadSourceId, name: '', color: null }
          : null,
      referral: referral
        ? { id: referral.referralId, code: referral.code, name: referral.name }
        : quotation.referralId
          ? { id: quotation.referralId, code: '', name: '' }
          : null,
      referrerName: quotation.referrerName,
      referrerPhone: quotation.referrerPhone,
      leadId: quotation.leadId,
      quoteDate: quotation.quoteDate,
      validUntil: quotation.validUntil,
      gstOption: quotation.gstOption as 'included' | 'excluded',
      extraDiscountType: quotation.extraDiscountType as DiscountType,
      extraDiscountValue: quotation.extraDiscountValue,
      grossMrp: quotation.grossMrp,
      itemDiscountAmount: quotation.itemDiscountAmount,
      overallDiscountAmount: quotation.overallDiscountAmount,
      netTaxableAmount: quotation.netTaxableAmount,
      taxAmount: quotation.taxAmount,
      cgstAmount: quotation.cgstAmount,
      sgstAmount: quotation.sgstAmount,
      igstAmount: quotation.igstAmount,
      roundOff: quotation.roundOff,
      grandTotal: quotation.grandTotal,
      status: quotation.quotationStatus
        ? this.toStatusRef(quotation.quotationStatus)
        : { id: quotation.quotationStatusId, name: '', color: null },
      items: items.map((item) => this.toItemDto(item)),
      createdAt: quotation.createdDate,
      updatedAt: quotation.updatedDate,
    };
  }

  private toListDto(
    quotation: Quotation,
    source: LeadSource | null,
    referral: Referral | null,
    itemsCount: number,
  ): QuotationListDto {
    return {
      id: quotation.quotationId,
      code: quotation.code,
      customerId: quotation.customerId,
      customerName: quotation.customerName,
      customerPhone: quotation.customerPhone,
      sourceType: quotation.sourceType ?? (quotation.referralId ? 'referral' : 'lead_source'),
      leadSource: source
        ? this.toSourceRef(source)
        : quotation.leadSourceId
          ? { id: quotation.leadSourceId, name: '', color: null }
          : null,
      referral: referral
        ? { id: referral.referralId, code: referral.code, name: referral.name }
        : quotation.referralId
          ? { id: quotation.referralId, code: '', name: '' }
          : null,
      quoteDate: quotation.quoteDate,
      validUntil: quotation.validUntil,
      gstOption: quotation.gstOption as GstOption,
      extraDiscountType: quotation.extraDiscountType as DiscountType,
      extraDiscountValue: quotation.extraDiscountValue,
      grossMrp: quotation.grossMrp,
      itemDiscountAmount: quotation.itemDiscountAmount,
      overallDiscountAmount: quotation.overallDiscountAmount,
      netTaxableAmount: quotation.netTaxableAmount,
      taxAmount: quotation.taxAmount,
      cgstAmount: quotation.cgstAmount,
      sgstAmount: quotation.sgstAmount,
      igstAmount: quotation.igstAmount,
      roundOff: quotation.roundOff,
      grandTotal: quotation.grandTotal,
      status: quotation.quotationStatus
        ? this.toStatusRef(quotation.quotationStatus)
        : { id: quotation.quotationStatusId, name: '', color: null },
      itemsCount,
      createdAt: quotation.createdDate,
    };
  }

}
