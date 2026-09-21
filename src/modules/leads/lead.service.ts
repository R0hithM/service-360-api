import { Service } from 'typedi';
import { ApiError } from '../../models/api-error';
import { Lead } from '../../models/entities/lead';
import { LeadFollowup } from '../../models/entities/lead-followup';
import { unixSeconds } from '../../utils/unix-time';
import {
  CreateLeadRow,
  LeadProductLine,
  LeadRepository,
  ValueAdjustmentRow,
} from './lead.repository';
import {
  CreateLeadInput,
  LeadDetailDto,
  LeadFollowUpDto,
  LeadListDto,
  LeadListFilter,
  LeadListResult,
  LeadSourceRef,
  LeadStatusRef,
  LeadStats,
  UpdateLeadInput,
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

    const [sourcesById, statusesById, productsByLeadId] = await Promise.all([
      this.leadRepository.findSourceRefs(
        filter.organizationId,
        rows.map((lead) => lead.leadSourceId),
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
        sourcesById.get(lead.leadSourceId) ?? null,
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
    const source = await this.leadRepository.findSource(organizationId, input.leadSourceId);
    if (!source || !source.isActive) {
      throw new ApiError('Leads.create', 'Lead source not found for this organization');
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
      leadSourceId: input.leadSourceId,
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
    const [sourceMap, statusMap, productLines, logs, valueAdjustments, typeNames, resultNames] =
      await Promise.all([
        this.leadRepository.findSourceRefs(organizationId, [lead.leadSourceId]),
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
      source: sourceMap.get(lead.leadSourceId) ?? null,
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
        createdAt: log.createdDate,
      })),
      quotations: [],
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
    if (input.leadSourceId !== undefined) {
      const source = await this.leadRepository.findSource(organizationId, input.leadSourceId);
      if (!source || !source.isActive) {
        throw new ApiError('Leads.update', 'Lead source not found for this organization');
      }
      track('leadSourceId', input.leadSourceId, lead.leadSourceId);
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
    if (lead.convertedCustomerId) {
      throw new ApiError('Leads.softDelete', 'Converted leads cannot be deleted');
    }
    await this.leadRepository.softDelete(organizationId, userId, unixSeconds(), leadId, lead.code);
    return { success: true };
  }

  // ------------------------------------------------------------------ mappers

  private toListDto(
    lead: Lead,
    source: LeadSourceRef | null,
    status: LeadStatusRef | null,
    productsSummary: string,
  ): LeadListDto {
    return {
      id: lead.leadId,
      code: lead.code,
      customerName: lead.customerName,
      phone: lead.phone,
      address: lead.address,
      source,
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
