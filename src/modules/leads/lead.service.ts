import { Service } from 'typedi';
import { ApiError } from '../../models/api-error';
import { Lead } from '../../models/entities/lead';
import { LeadFollowup } from '../../models/entities/lead-followup';
import { LeadStatus } from '../../models/entities/simple-masters';
import { unixSeconds } from '../../utils/unix-time';
import {
  CreateLeadRow,
  LeadProductLine,
  LeadRepository,
  ValueAdjustmentRow,
} from './lead.repository';
import {
  AddLeadNoteInput,
  AddLeadProductInput,
  ChangeLeadStatusInput,
  ConvertLeadInput,
  CreateValueAdjustmentInput,
  CreateLeadInput,
  FollowUpOutcomeInput,
  LeadDetailDto,
  LeadFollowUpDto,
  LeadListDto,
  LeadListFilter,
  LeadListResult,
  LeadLogsResult,
  LeadReferralRef,
  LeadSourceRef,
  LeadStatusRef,
  LeadStats,
  ListLeadLogsQuery,
  RescheduleFollowUpInput,
  ScheduleFollowUpInput,
  UpdateLeadInput,
  UpdateLeadProductInput,
} from './leads.schema';

/** Comma-joined "Product A x2, Product B" summary shown in the leads table. */
function buildProductsSummary(lines: LeadProductLine[]): string {
  return lines
    .map((line) => (line.quantity > 1 ? `${line.productName} x${line.quantity}` : line.productName))
    .join(', ');
}

function uniqueIds(values: Array<string | null>): string[] {
  return [...new Set(values.filter((value): value is string => value !== null))];
}

@Service()
export class LeadService {
  constructor(private readonly leadRepository: LeadRepository) {}

  async list(filter: LeadListFilter): Promise<LeadListResult> {
    const { rows, total } = await this.leadRepository.list(filter);

    const [sourcesById, referralsById, statusesById, productsByLeadId] = await Promise.all([
      this.leadRepository.findSourceRefs(
        filter.organizationId,
        rows.map((lead) => lead.leadSourceId),
      ),
      this.leadRepository.findReferralRefs(
        filter.organizationId,
        rows.map((lead) => lead.referralId),
      ),
      this.leadRepository.findStatusRefs(
        filter.organizationId,
        rows.map((lead) => lead.leadStatusId),
      ),
      this.leadRepository.findProductLinesForLeads(
        filter.organizationId,
        rows.map((lead) => lead.leadId),
      ),
    ]);

    const data = rows.map((lead) =>
      this.toListDto(
        lead,
        lead.leadSourceId ? (sourcesById.get(lead.leadSourceId) ?? null) : null,
        lead.referralId ? (referralsById.get(lead.referralId) ?? null) : null,
        statusesById.get(lead.leadStatusId) ?? null,
        buildProductsSummary(productsByLeadId.get(lead.leadId) ?? []),
      ),
    );

    return {
      totalPages: total === 0 ? 0 : Math.ceil(total / filter.limit),
      totalElements: total,
      pageOffset: filter.page,
      pageSize: filter.limit,
      data,
    };
  }

  async stats(organizationId: string): Promise<LeadStats> {
    const { statuses, counts, total, missedFollowUps } =
      await this.leadRepository.statsRaw(organizationId);
    return {
      total,
      byStatus: statuses.map((status) => ({
        id: status.leadStatusId,
        name: status.name,
        count: counts.get(status.leadStatusId) ?? 0,
      })),
      missedFollowUps,
    };
  }

  async create(
    input: CreateLeadInput,
    organizationId: string,
    userId: string,
  ): Promise<LeadDetailDto> {
    const sourceType: 'lead_source' | 'referral' =
      input.sourceType ?? (input.referralId ? 'referral' : 'lead_source');
    let leadSourceId: string | null = null;
    let referralId: string | null = null;

    if (sourceType === 'referral') {
      if (!input.referralId) {
        throw new ApiError('Leads.create', 'Referral is required when sourceType is referral');
      }
      const referral = await this.leadRepository.findReferral(organizationId, input.referralId);
      if (!referral || referral.status !== 'Active') {
        throw new ApiError('Leads.create', 'Active referral not found for this organization');
      }
      referralId = referral.referralId;
    } else {
      if (!input.leadSourceId) {
        throw new ApiError('Leads.create', 'Lead source is required');
      }
      const source = await this.leadRepository.findSource(organizationId, input.leadSourceId);
      if (!source || !source.isActive) {
        throw new ApiError('Leads.create', 'Lead source not found for this organization');
      }
      leadSourceId = source.leadSourceId;
    }

    let leadStatusId = input.leadStatusId;
    if (leadStatusId) {
      const status = await this.leadRepository.findStatus(organizationId, leadStatusId);
      if (!status || !status.isActive) {
        throw new ApiError('Leads.create', 'Lead status not found for this organization');
      }
    } else {
      const defaultStatus = await this.leadRepository.findDefaultStatus(organizationId);
      if (!defaultStatus) {
        throw new ApiError(
          'Leads.create',
          'No default lead status is configured for this organization',
        );
      }
      leadStatusId = defaultStatus.leadStatusId;
    }

    if (input.assignedTo) {
      const user = await this.leadRepository.findUser(organizationId, input.assignedTo);
      if (!user) {
        throw new ApiError('Leads.create', 'Assigned user not found for this organization');
      }
    }

    const seenProductIds = new Set<string>();
    const productIds: string[] = [];
    for (const line of input.products) {
      if (seenProductIds.has(line.productId)) {
        throw new ApiError('Leads.create', `Duplicate product in payload: ${line.productId}`);
      }
      seenProductIds.add(line.productId);
      productIds.push(line.productId);
    }
    const products = await this.leadRepository.findProducts(organizationId, productIds);
    const productsById = new Map(products.map((product) => [product.productId, product]));
    const productLines = input.products.map((line) => {
      const product = productsById.get(line.productId);
      if (!product) {
        throw new ApiError(
          'Leads.create',
          `Product not found for this organization: ${line.productId}`,
        );
      }
      const unitMrp = product.mrp;
      return {
        productId: line.productId,
        quantity: line.quantity,
        unitMrp,
        lineMrp: unitMrp * line.quantity,
      };
    });
    const catalogMrp = productLines.reduce((sum, product) => sum + product.lineMrp, 0);

    const lead = await this.leadRepository.createLead(organizationId, userId, unixSeconds(), {
      customerName: input.customerName,
      phone: input.phone,
      email: input.email ?? null,
      address: input.address,
      sourceType,
      leadSourceId,
      referralId,
      referrerName: input.referrerName ?? null,
      referrerPhone: input.referrerPhone ?? null,
      leadStatusId,
      assignedTo: input.assignedTo ?? null,
      estimatedValue: input.estimatedValue ?? catalogMrp,
      initialNote: input.initialNote ?? null,
      nextFollowUpAt: input.nextFollowUpAt ?? null,
      products: productLines,
    } satisfies CreateLeadRow);

    return this.detail(lead.leadId, organizationId);
  }

  /** Full lead detail: profile + products + follow-ups + logs + value history. */
  async detail(leadId: string, organizationId: string): Promise<LeadDetailDto> {
    const lead = await this.leadRepository.findById(organizationId, leadId);
    if (!lead || lead.isDeleted) {
      throw new ApiError('Leads.detail', 'Lead not found');
    }

    const followUps = await this.leadRepository.findFollowUps(organizationId, lead.leadId);
    const [sourceMap, referralMap, statusMap, productLines, logs, valueAdjustments, typeNames, resultNames, quotations] =
      await Promise.all([
        this.leadRepository.findSourceRefs(organizationId, [lead.leadSourceId]),
        this.leadRepository.findReferralRefs(organizationId, [lead.referralId]),
        this.leadRepository.findStatusRefs(organizationId, [lead.leadStatusId]),
        this.leadRepository.findProductLinesForLeads(organizationId, [lead.leadId]),
        this.leadRepository.findLogs(organizationId, lead.leadId),
        this.leadRepository.findValueAdjustments(organizationId, lead.leadId),
        this.leadRepository.findFollowUpTypeRefs(
          organizationId,
          uniqueIds(followUps.map((row) => row.followUpTypeId)),
        ),
        this.leadRepository.findFollowUpResultRefs(
          organizationId,
          uniqueIds(followUps.map((row) => row.followUpResultId)),
        ),
        this.leadRepository.findQuotationsForLead(organizationId, lead.leadId),
      ]);

    const followUpDtos = followUps.map((row) => this.toFollowUpDto(row, typeNames, resultNames));
    const openFollowUp = followUpDtos.find((row) => row.status === 'Scheduled') ?? null;

    return {
      id: lead.leadId,
      code: lead.code,
      customerName: lead.customerName,
      phone: lead.phone,
      email: lead.email,
      address: lead.address,
      sourceType: lead.sourceType ?? 'lead_source',
      source: lead.leadSourceId ? (sourceMap.get(lead.leadSourceId) ?? null) : null,
      referral: lead.referralId ? (referralMap.get(lead.referralId) ?? null) : null,
      referrerName: lead.referrerName,
      referrerPhone: lead.referrerPhone,
      status: statusMap.get(lead.leadStatusId) ?? null,
      lostReasonId: lead.lostReasonId,
      assignedTo: lead.assignedTo,
      priorityId: lead.priorityId,
      catalogMrp: lead.catalogMrp,
      estimatedValue: lead.estimatedValue,
      initialNote: lead.initialNote,
      nextFollowUpAt: lead.nextFollowUpAt,
      convertedCustomerId: lead.convertedCustomerId,
      convertedAt: lead.convertedAt,
      origin: lead.origin,
      products: (productLines.get(lead.leadId) ?? []).map((line) => ({
        id: line.leadProductId,
        productId: line.productId,
        productName: line.productName,
        productCode: line.productCode,
        quantity: line.quantity,
        unitMrp: line.unitMrp,
        lineMrp: line.lineMrp,
      })),
      openFollowUp,
      followUps: followUpDtos,
      logs: logs.map((log) => ({
        id: log.leadLogId,
        logType: log.logType,
        message: log.message,
        metadata: log.metadata ?? null,
        performedBy: log.performedBy,
        performedByName: log.performedByName ?? null,
        createdAt: log.createdDate,
      })),
      quotations,
      valueAdjustments: valueAdjustments.map((row) => ({
        id: row.leadValueAdjustmentId,
        catalogMrp: row.catalogMrp,
        previousValue: row.previousValue,
        newValue: row.newValue,
        discountPercent: row.discountPercent,
        reason: row.reason,
        note: row.note,
        createdBy: row.createdBy,
        createdAt: row.createdDate,
      })),
      createdAt: lead.createdDate,
      updatedAt: lead.updatedDate ?? lead.createdDate,
    };
  }

  /** Profile edit. A changed estimatedValue also writes a value-adjustment
   * row (negotiation history) plus a deal_value_change timeline log. */
  async update(
    leadId: string,
    input: UpdateLeadInput,
    organizationId: string,
    userId: string,
  ): Promise<LeadDetailDto> {
    const lead = await this.leadRepository.findById(organizationId, leadId);
    if (!lead || lead.isDeleted) {
      throw new ApiError('Leads.update', 'Lead not found');
    }

    const patch: Partial<Lead> = {};
    const changes: Record<string, { old: unknown; new: unknown }> = {};
    const track = <K extends keyof Lead>(field: K, value: Lead[K], current: Lead[K]): void => {
      patch[field] = value;
      changes[String(field)] = { old: current ?? null, new: value ?? null };
    };

    if (input.customerName !== undefined) {
      track('customerName', input.customerName, lead.customerName);
    }
    if (input.phone !== undefined) {
      track('phone', input.phone, lead.phone);
    }
    if (input.email !== undefined) {
      track('email', input.email ?? null, lead.email);
    }
    if (input.address !== undefined) {
      track('address', input.address, lead.address);
    }
    if (input.initialNote !== undefined) {
      track('initialNote', input.initialNote ?? null, lead.initialNote);
    }
    if (input.referrerName !== undefined) {
      track('referrerName', input.referrerName ?? null, lead.referrerName);
    }
    if (input.referrerPhone !== undefined) {
      track('referrerPhone', input.referrerPhone ?? null, lead.referrerPhone);
    }
    if (input.assignedTo !== undefined) {
      if (input.assignedTo) {
        const user = await this.leadRepository.findUser(organizationId, input.assignedTo);
        if (!user) {
          throw new ApiError('Leads.update', 'Assigned user not found for this organization');
        }
      }
      track('assignedTo', input.assignedTo ?? null, lead.assignedTo);
    }
    if (input.priorityId !== undefined) {
      if (input.priorityId) {
        const priority = await this.leadRepository.findPriority(organizationId, input.priorityId);
        if (!priority || !priority.isActive) {
          throw new ApiError('Leads.update', 'Priority not found for this organization');
        }
      }
      track('priorityId', input.priorityId ?? null, lead.priorityId);
    }
    if (
      input.sourceType !== undefined ||
      input.leadSourceId !== undefined ||
      input.referralId !== undefined
    ) {
      const nextSourceType: 'lead_source' | 'referral' =
        input.sourceType ??
        (input.referralId ? 'referral' : input.leadSourceId ? 'lead_source' : lead.sourceType);
      if (nextSourceType === 'referral') {
        const nextReferralId =
          input.referralId !== undefined ? input.referralId : lead.referralId;
        if (!nextReferralId) {
          throw new ApiError('Leads.update', 'Referral is required when sourceType is referral');
        }
        const referral = await this.leadRepository.findReferral(organizationId, nextReferralId);
        if (!referral || referral.status !== 'Active') {
          throw new ApiError('Leads.update', 'Active referral not found for this organization');
        }
        track('sourceType', 'referral', lead.sourceType);
        track('referralId', referral.referralId, lead.referralId);
        if (lead.leadSourceId !== null) {
          track('leadSourceId', null, lead.leadSourceId);
        }
      } else {
        const nextLeadSourceId =
          input.leadSourceId !== undefined ? input.leadSourceId : lead.leadSourceId;
        if (!nextLeadSourceId) {
          throw new ApiError('Leads.update', 'Lead source is required');
        }
        const source = await this.leadRepository.findSource(organizationId, nextLeadSourceId);
        if (!source || !source.isActive) {
          throw new ApiError('Leads.update', 'Lead source not found for this organization');
        }
        track('sourceType', 'lead_source', lead.sourceType);
        track('leadSourceId', source.leadSourceId, lead.leadSourceId);
        if (lead.referralId !== null) {
          track('referralId', null, lead.referralId);
        }
      }
    }

    let valueAdjustment: ValueAdjustmentRow | null = null;
    if (input.estimatedValue !== undefined && input.estimatedValue !== lead.estimatedValue) {
      const discountPercent =
        lead.catalogMrp > 0
          ? Math.max(0, ((lead.catalogMrp - input.estimatedValue) / lead.catalogMrp) * 100)
          : 0;
      valueAdjustment = {
        catalogMrp: lead.catalogMrp,
        previousValue: lead.estimatedValue,
        newValue: input.estimatedValue,
        discountPercent: Math.round(discountPercent * 100) / 100,
      };
      patch.estimatedValue = input.estimatedValue;
      changes.estimatedValue = { old: lead.estimatedValue, new: input.estimatedValue };
    }

    if (Object.keys(patch).length === 0) {
      return this.detail(leadId, organizationId);
    }

    const logs: Array<{
      logType: string;
      message: string;
      metadata: Record<string, unknown> | null;
    }> = [];
    if (Object.keys(changes).length > 0) {
      logs.push({
        logType: 'system',
        message: `Lead ${lead.code} profile updated`,
        metadata: { changes },
      });
    }
    if (valueAdjustment) {
      logs.push({
        logType: 'deal_value_change',
        message: `Deal value changed from ${valueAdjustment.previousValue} to ${valueAdjustment.newValue}`,
        metadata: {
          dealValueBefore: valueAdjustment.previousValue,
          dealValueAfter: valueAdjustment.newValue,
        },
      });
    }

    await this.leadRepository.updateLeadProfile(
      organizationId,
      userId,
      unixSeconds(),
      leadId,
      patch,
      valueAdjustment,
      logs,
    );

    return this.detail(leadId, organizationId);
  }

  /** Soft delete (sets is_deleted). */
  async softDelete(
    leadId: string,
    organizationId: string,
    userId: string,
  ): Promise<{ success: boolean }> {
    const lead = await this.leadRepository.findById(organizationId, leadId);
    if (!lead || lead.isDeleted) {
      throw new ApiError('Leads.softDelete', 'Lead not found');
    }
    if (lead.convertedCustomerId || lead.convertedAt) {
      throw new ApiError('Leads.softDelete', 'Converted leads cannot be deleted');
    }
    await this.leadRepository.softDelete(organizationId, userId, unixSeconds(), leadId, lead.code);
    return { success: true };
  }

  // ------------------------------------------------------------ guard helpers

  /** Existing, non-deleted lead or 404. */
  private async requireLead(
    scope: string,
    organizationId: string,
    leadId: string,
  ): Promise<Lead> {
    const lead = await this.leadRepository.findById(organizationId, leadId);
    if (!lead || lead.isDeleted) {
      throw new ApiError(scope, 'Lead not found');
    }
    return lead;
  }

  /** Existing lead that may still be modified (not deleted, not converted). */
  private async requireMutableLead(
    scope: string,
    organizationId: string,
    leadId: string,
  ): Promise<Lead> {
    const lead = await this.requireLead(scope, organizationId, leadId);
    if (lead.convertedAt || lead.convertedCustomerId) {
      throw new ApiError(scope, 'Converted leads cannot be modified');
    }
    return lead;
  }

  /**
   * Pragmatic "Lost" detection: the schema has no is_lost flag, so a status
   * whose name or code contains "lost" (e.g. seeded LST006 "Lost") is treated
   * as a lost status that requires a lost_reason.
   */
  private isLostStatus(status: LeadStatus): boolean {
    return /lost/i.test(status.name) || /lost/i.test(status.code);
  }

  /**
   * Validates a target status (+ optional lost reason) and returns the
   * (statusId, lostReasonId) pair to persist. Lost statuses require an active
   * lost_reason; moving away from Lost clears the stored reason.
   */
  private async resolveStatusChange(
    scope: string,
    organizationId: string,
    statusId: string,
    lostReasonId: string | null | undefined,
  ): Promise<{ statusId: string; lostReasonId: string | null }> {
    const status = await this.leadRepository.findStatus(organizationId, statusId);
    if (!status || !status.isActive) {
      throw new ApiError(scope, 'Lead status not found for this organization');
    }
    if (this.isLostStatus(status)) {
      if (!lostReasonId) {
        throw new ApiError(scope, 'A lost reason is required for Lost statuses');
      }
      const reason = await this.leadRepository.findLostReason(organizationId, lostReasonId);
      if (!reason || !reason.isActive) {
        throw new ApiError(scope, 'Lost reason not found for this organization');
      }
      return { statusId, lostReasonId };
    }
    return { statusId, lostReasonId: null };
  }

  /** The follow-up must belong to the lead and still be open (Scheduled). */
  private async requireOpenFollowUp(
    scope: string,
    organizationId: string,
    leadId: string,
    followUpId: string,
  ): Promise<LeadFollowup> {
    const followUp = await this.leadRepository.findFollowUp(organizationId, leadId, followUpId);
    if (!followUp) {
      throw new ApiError(scope, 'Follow-up not found on this lead');
    }
    if (followUp.status !== 'Scheduled') {
      throw new ApiError(scope, 'Only the open Scheduled follow-up can be modified');
    }
    return followUp;
  }

  // ------------------------------------------------------------------ lookup

  /** Lookup by the human-readable code (LD00001 style). */
  async getByCode(code: string, organizationId: string): Promise<LeadDetailDto> {
    const lead = await this.leadRepository.findByCode(organizationId, code);
    if (!lead || lead.isDeleted) {
      throw new ApiError('Leads.getByCode', 'Lead not found');
    }
    return this.detail(lead.leadId, organizationId);
  }

  // ----------------------------------------------------------- product lines

  /** Adds a product-interest line and recalculates catalog_mrp. */
  async addProduct(
    leadId: string,
    input: AddLeadProductInput,
    organizationId: string,
    userId: string,
  ): Promise<LeadDetailDto> {
    const scope = 'Leads.addProduct';
    const lead = await this.requireMutableLead(scope, organizationId, leadId);

    const products = await this.leadRepository.findProducts(organizationId, [input.productId]);
    const product = products[0];
    if (!product || !product.isActive) {
      throw new ApiError(scope, 'Product not found for this organization');
    }

    const lines = await this.leadRepository.findLeadProducts(organizationId, leadId);
    if (lines.some((line) => line.productId === input.productId)) {
      throw new ApiError(
        scope,
        'Product already present on this lead — update its quantity instead',
      );
    }

    await this.leadRepository.addProductLine(
      organizationId,
      userId,
      unixSeconds(),
      lead,
      product,
      input.quantity,
    );
    return this.detail(leadId, organizationId);
  }

  /** Changes a product-line quantity and recalculates catalog_mrp. */
  async updateProduct(
    leadId: string,
    lineId: string,
    input: UpdateLeadProductInput,
    organizationId: string,
    userId: string,
  ): Promise<LeadDetailDto> {
    const scope = 'Leads.updateProduct';
    const lead = await this.requireMutableLead(scope, organizationId, leadId);

    const line = await this.leadRepository.findLeadProduct(organizationId, leadId, lineId);
    if (!line) {
      throw new ApiError(scope, 'Product line not found on this lead');
    }
    if (line.quantity === input.quantity) {
      return this.detail(leadId, organizationId);
    }

    const products = await this.leadRepository.findProducts(organizationId, [line.productId]);
    await this.leadRepository.updateProductLine(
      organizationId,
      userId,
      unixSeconds(),
      lead,
      line,
      products[0]?.name ?? line.productId,
      input.quantity,
    );
    return this.detail(leadId, organizationId);
  }

  /** Removes a product-interest line and recalculates catalog_mrp. */
  async removeProduct(
    leadId: string,
    lineId: string,
    organizationId: string,
    userId: string,
  ): Promise<LeadDetailDto> {
    const scope = 'Leads.removeProduct';
    const lead = await this.requireMutableLead(scope, organizationId, leadId);

    const line = await this.leadRepository.findLeadProduct(organizationId, leadId, lineId);
    if (!line) {
      throw new ApiError(scope, 'Product line not found on this lead');
    }
    
    const products = await this.leadRepository.findProducts(organizationId, [line.productId]);
    await this.leadRepository.removeProductLine(
      organizationId,
      userId,
      unixSeconds(),
      lead,
      line,
      products[0]?.name ?? line.productId,
    );
    return this.detail(leadId, organizationId);
  }

  // -------------------------------------------------------- follow-up lifecycle

  /**
   * Schedules a follow-up. Only one open Scheduled row may exist per lead
   * (uq_lead_followups_one_open); scheduledAt is mirrored onto
   * leads.next_follow_up_at.
   */
  async scheduleFollowUp(
    leadId: string,
    input: ScheduleFollowUpInput,
    organizationId: string,
    userId: string,
  ): Promise<LeadDetailDto> {
    const scope = 'Leads.scheduleFollowUp';
    const lead = await this.requireMutableLead(scope, organizationId, leadId);

    const open = await this.leadRepository.findOpenFollowUp(organizationId, leadId);
    if (open) {
      throw new ApiError(scope, 'A follow-up is already scheduled for this lead');
    }

    let followUpTypeId: string | null = null;
    if (input.followUpTypeId) {
      const type = await this.leadRepository.findFollowUpType(
        organizationId,
        input.followUpTypeId,
      );
      if (!type || !type.isActive) {
        throw new ApiError(scope, 'Follow-up type not found for this organization');
      }
      followUpTypeId = input.followUpTypeId;
    }

    await this.leadRepository.scheduleFollowUp(
      organizationId,
      userId,
      unixSeconds(),
      lead,
      input.scheduledAt,
      followUpTypeId,
    );
    return this.detail(leadId, organizationId);
  }

  /** Reschedules the open Scheduled follow-up. */
  async rescheduleFollowUp(
    leadId: string,
    followUpId: string,
    input: RescheduleFollowUpInput,
    organizationId: string,
    userId: string,
  ): Promise<LeadDetailDto> {
    const scope = 'Leads.rescheduleFollowUp';
    const lead = await this.requireMutableLead(scope, organizationId, leadId);
    const followUp = await this.requireOpenFollowUp(scope, organizationId, leadId, followUpId);

    await this.leadRepository.rescheduleFollowUp(
      organizationId,
      userId,
      unixSeconds(),
      lead,
      followUp,
      input.scheduledAt,
    );
    return this.detail(leadId, organizationId);
  }

  /**
   * Logs the outcome of the open follow-up: marks it Completed, clears
   * leads.next_follow_up_at and optionally applies a status change.
   */
  async completeFollowUp(
    leadId: string,
    followUpId: string,
    input: FollowUpOutcomeInput,
    organizationId: string,
    userId: string,
  ): Promise<LeadDetailDto> {
    const scope = 'Leads.completeFollowUp';
    const lead = await this.requireMutableLead(scope, organizationId, leadId);
    const followUp = await this.requireOpenFollowUp(scope, organizationId, leadId, followUpId);

    let followUpResultId: string | null = null;
    if (input.followUpResultId) {
      const result = await this.leadRepository.findFollowUpResult(
        organizationId,
        input.followUpResultId,
      );
      if (!result || !result.isActive) {
        throw new ApiError(scope, 'Follow-up result not found for this organization');
      }
      followUpResultId = input.followUpResultId;
    }

    let newStatusId: string | null = null;
    let lostReasonId: string | null = null;
    if (input.newStatusId) {
      const resolved = await this.resolveStatusChange(
        scope,
        organizationId,
        input.newStatusId,
        input.lostReasonId,
      );
      newStatusId = resolved.statusId;
      lostReasonId = resolved.lostReasonId;
    }

    await this.leadRepository.completeFollowUp(
      organizationId,
      userId,
      unixSeconds(),
      lead,
      followUp,
      {
        callHappened: input.callHappened ?? null,
        followUpResultId,
        outcomeNotes: input.outcomeNotes ?? null,
        lostReasonId,
      },
      newStatusId,
    );
    return this.detail(leadId, organizationId);
  }

  /** Cancels the open follow-up and clears leads.next_follow_up_at. */
  async cancelFollowUp(
    leadId: string,
    followUpId: string,
    organizationId: string,
    userId: string,
  ): Promise<LeadDetailDto> {
    const scope = 'Leads.cancelFollowUp';
    const lead = await this.requireMutableLead(scope, organizationId, leadId);
    const followUp = await this.requireOpenFollowUp(scope, organizationId, leadId, followUpId);

    await this.leadRepository.closeFollowUp(
      organizationId,
      userId,
      unixSeconds(),
      lead,
      followUp,
      'Cancelled',
    );
    return this.detail(leadId, organizationId);
  }

  /** Marks the open follow-up as Missed and clears leads.next_follow_up_at. */
  async missFollowUp(
    leadId: string,
    followUpId: string,
    organizationId: string,
    userId: string,
  ): Promise<LeadDetailDto> {
    const scope = 'Leads.missFollowUp';
    const lead = await this.requireMutableLead(scope, organizationId, leadId);
    const followUp = await this.requireOpenFollowUp(scope, organizationId, leadId, followUpId);

    await this.leadRepository.closeFollowUp(
      organizationId,
      userId,
      unixSeconds(),
      lead,
      followUp,
      'Missed',
    );
    return this.detail(leadId, organizationId);
  }

  // ---------------------------------------------------- status + conversion

  /**
   * Changes the lead status. Lost statuses require an active lost_reason;
   * leaving a Lost status clears the stored reason.
   */
  async changeStatus(
    leadId: string,
    input: ChangeLeadStatusInput,
    organizationId: string,
    userId: string,
  ): Promise<LeadDetailDto> {
    const scope = 'Leads.changeStatus';
    const lead = await this.requireMutableLead(scope, organizationId, leadId);
    if (lead.leadStatusId === input.statusId) {
      return this.detail(leadId, organizationId);
    }

    const resolved = await this.resolveStatusChange(
      scope,
      organizationId,
      input.statusId,
      input.lostReasonId,
    );
    await this.leadRepository.changeStatus(
      organizationId,
      userId,
      unixSeconds(),
      lead,
      resolved.statusId,
      resolved.lostReasonId,
    );
    return this.detail(leadId, organizationId);
  }

  /**
   * Marks the lead converted: stamps converted_at, optionally stores the
   * customer id and moves the lead to a (typically Won) status.
   */
  async convert(
    leadId: string,
    input: ConvertLeadInput,
    organizationId: string,
    userId: string,
  ): Promise<LeadDetailDto> {
    const scope = 'Leads.convert';
    const lead = await this.requireLead(scope, organizationId, leadId);
    if (lead.convertedAt || lead.convertedCustomerId) {
      throw new ApiError(scope, 'Lead is already converted');
    }

    let statusId: string | null = null;
    if (input.statusId) {
      const status = await this.leadRepository.findStatus(organizationId, input.statusId);
      if (!status || !status.isActive) {
        throw new ApiError(scope, 'Lead status not found for this organization');
      }
      statusId = input.statusId;
    }

    await this.leadRepository.convertLead(
      organizationId,
      userId,
      unixSeconds(),
      lead,
      input.convertedCustomerId ?? null,
      statusId,
    );
    return this.detail(leadId, organizationId);
  }

  /** Undoes a soft delete. */
  async restore(
    leadId: string,
    organizationId: string,
    userId: string,
  ): Promise<LeadDetailDto> {
    const scope = 'Leads.restore';
    const lead = await this.leadRepository.findById(organizationId, leadId);
    if (!lead) {
      throw new ApiError(scope, 'Lead not found');
    }
    if (!lead.isDeleted) {
      throw new ApiError(scope, 'Lead is not deleted');
    }

    await this.leadRepository.restoreLead(organizationId, userId, unixSeconds(), lead);
    return this.detail(leadId, organizationId);
  }

  // ---------------------------------------------------- note + deal value

  /** Adds a note to the visible lead timeline (allowed on converted leads). */
  async addNote(
    leadId: string,
    input: AddLeadNoteInput,
    organizationId: string,
    userId: string,
  ): Promise<LeadDetailDto> {
    await this.requireLead('Leads.addNote', organizationId, leadId);
    await this.leadRepository.addNote(
      organizationId,
      userId,
      unixSeconds(),
      leadId,
      input.note,
    );
    return this.detail(leadId, organizationId);
  }

  /** Negotiates the deal value: writes an adjustment row with a reason + logs. */
  async adjustValue(
    leadId: string,
    input: CreateValueAdjustmentInput,
    organizationId: string,
    userId: string,
  ): Promise<LeadDetailDto> {
    const scope = 'Leads.adjustValue';
    const lead = await this.requireMutableLead(scope, organizationId, leadId);
    if (input.newValue === lead.estimatedValue) {
      return this.detail(leadId, organizationId);
    }

    await this.leadRepository.adjustValue(
      organizationId,
      userId,
      unixSeconds(),
      lead,
      input.newValue,
      input.reason ?? null,
      input.note ?? null,
    );
    return this.detail(leadId, organizationId);
  }

  /**
   * Paginated lead timeline with an optional logType filter. Lighter than the
   * detail payload for long-lived leads; viewable on converted leads too.
   */
  async logs(
    leadId: string,
    query: ListLeadLogsQuery,
    organizationId: string,
  ): Promise<LeadLogsResult> {
    await this.requireLead('Leads.logs', organizationId, leadId);

    const { rows, total } = await this.leadRepository.findLogsPage(
      organizationId,
      leadId,
      query.page,
      query.limit,
      query.logType,
    );

    return {
      totalPages: total === 0 ? 0 : Math.ceil(total / query.limit),
      totalElements: total,
      pageOffset: query.page,
      pageSize: query.limit,
      data: rows.map((log) => ({
        id: log.leadLogId,
        logType: log.logType,
        message: log.message,
        metadata: log.metadata ?? null,
        performedBy: log.performedBy,
        performedByName: log.performedByName ?? null,
        createdAt: log.createdDate,
      })),
    };
  }

  // ------------------------------------------------------------------ mappers

  private toListDto(
    lead: Lead,
    source: LeadSourceRef | null,
    referral: LeadReferralRef | null,
    status: LeadStatusRef | null,
    productsSummary: string,
  ): LeadListDto {
    return {
      id: lead.leadId,
      code: lead.code,
      customerName: lead.customerName,
      phone: lead.phone,
      address: lead.address,
      sourceType: lead.sourceType ?? 'lead_source',
      source,
      referral,
      productsSummary,
      estimatedValue: lead.estimatedValue,
      catalogMrp: lead.catalogMrp,
      nextFollowUpAt: lead.nextFollowUpAt,
      status,
      createdAt: lead.createdDate,
    };
  }

  private toFollowUpDto(
    row: LeadFollowup,
    typeNames: Map<string, string>,
    resultNames: Map<string, string>,
  ): LeadFollowUpDto {
    return {
      id: row.leadFollowupId,
      followUpTypeId: row.followUpTypeId,
      followUpTypeName: row.followUpTypeId ? (typeNames.get(row.followUpTypeId) ?? null) : null,
      scheduledAt: row.scheduledAt,
      status: row.status,
      callHappened: row.callHappened,
      followUpResultId: row.followUpResultId,
      followUpResultName: row.followUpResultId
        ? (resultNames.get(row.followUpResultId) ?? null)
        : null,
      outcomeNotes: row.outcomeNotes,
      completedAt: row.completedAt,
      createdAt: row.createdDate,
    };
  }
}
