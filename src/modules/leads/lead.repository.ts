import { Service } from 'typedi';
import { EntityManager, In } from 'typeorm';
import { dbConfig } from '../../config/db';
import { Lead } from '../../models/entities/lead';
import { LeadFollowup } from '../../models/entities/lead-followup';
import { LeadLog } from '../../models/entities/lead-log';
import { LeadProduct } from '../../models/entities/lead-product';
import { LeadSource } from '../../models/entities/lead-source';
import { LeadValueAdjustment } from '../../models/entities/lead-value-adjustment';
import { OrganizationCodeSequence } from '../../models/entities/organization-code-sequence';
import { Product } from '../../models/entities/product';
import { Quotation } from '../../models/entities/quotation';
import { Referral } from '../../models/entities/referral';
import { FollowUpResult, FollowUpType, LeadStatus, LostReason, Priority, QuotationStatus } from '../../models/entities/simple-masters';
import { User } from '../../models/entities/user';
import { normalizeUnixSeconds, unixSeconds } from '../../utils/unix-time';
import {
  closeLinkedFollowUp,
  softDeleteOpenFollowUpsForLead,
  syncLeadContactToOpenFollowUps,
  upsertFollowUpFromLeadFollowUp,
} from '../follow-ups/follow-up-sync.helper';
import { LeadListFilter, LeadReferralRef, LeadSourceRef, LeadStatusRef } from './leads.schema';

/** Lead codes are allocated per organization from organization_code_sequences. */
const LEAD_CODE_PREFIX = 'LD';
const LEAD_TABLE = 'leads';
const SECONDS_PER_DAY = 86_400;

const SORT_COLUMNS: Record<string, string> = {
  createdAt: 'l.createdDate',
  nextFollowUpAt: 'l.nextFollowUpAt',
  estimatedValue: 'l.estimatedValue',
  customerName: 'l.customerName',
  code: 'l.code',
};

/** Start of the current UTC day in unix seconds. */
function startOfToday(): number {
  return Math.floor(Date.now() / (SECONDS_PER_DAY * 1000)) * SECONDS_PER_DAY;
}

/** [from, to) window in unix seconds covered by a follow-up preset. */
function followUpPresetRange(preset: string): { from: number; to: number } {
  const today = startOfToday();
  switch (preset) {
    case 'yesterday':
      return { from: today - SECONDS_PER_DAY, to: today };
    case 'last_7':
      return { from: today - 6 * SECONDS_PER_DAY, to: today + SECONDS_PER_DAY };
    case 'today':
    default:
      return { from: today, to: today + SECONDS_PER_DAY };
  }
}

/** Product-interest line resolved with the catalog product name/code. */
export interface LeadProductLine {
  leadProductId: string;
  leadId: string;
  productId: string;
  productName: string;
  productCode: string;
  quantity: number;
  unitMrp: number;
  lineMrp: number;
}

/** Fully-validated create payload handed to createLead(). */
export interface CreateLeadRow {
  customerName: string;
  phone: string;
  email: string | null;
  address: string;
  sourceType: 'lead_source' | 'referral';
  leadSourceId: string | null;
  referralId: string | null;
  referrerName: string | null;
  referrerPhone: string | null;
  leadStatusId: string;
  assignedTo: string | null;
  estimatedValue: number;
  initialNote: string | null;
  nextFollowUpAt: number | null;
  products: Array<{ productId: string; quantity: number; unitMrp: number; lineMrp: number }>;
}

/** Deal-value change to record on a profile update. */
export interface ValueAdjustmentRow {
  catalogMrp: number;
  previousValue: number;
  newValue: number;
  discountPercent: number;
  /** Optional negotiation reason tag (Customer Budget Request, Competitive Match, ...). */
  reason?: string | null;
  /** Optional free-text note stored with the adjustment. */
  note?: string | null;
}

/** Timeline log row written inside a transaction. */
export interface LeadLogRow {
  logType: string;
  message: string;
  metadata: Record<string, unknown> | null;
}

@Service()
export class LeadRepository {
  // -------------------------------------------------------------- list + stats

  async list(filter: LeadListFilter): Promise<{ rows: Lead[]; total: number }> {
    const qb = dbConfig
      .getRepository(Lead)
      .createQueryBuilder('l')
      .where('l.organizationId = :organizationId', { organizationId: filter.organizationId })
      .andWhere('l.isDeleted = false');

    if (filter.excludeConverted) {
      qb.andWhere('l.convertedCustomerId IS NULL');
    }

    if (filter.search) {
      const searchDigits = filter.search.replace(/\D/g, '');
      const phoneDigitsClause =
        searchDigits.length >= 4
          ? `OR REGEXP_REPLACE(COALESCE(l.phone, ''), '[^0-9]', '', 'g') LIKE :digitsSearch`
          : '';
      qb.andWhere(
        `(
          l.customerName ILIKE :search
          OR l.phone ILIKE :search
          ${phoneDigitsClause}
          OR l.code ILIKE :search
          OR EXISTS (
            SELECT 1 FROM lead_sources s
            WHERE s.organization_id = l.organization_id
              AND s.lead_source_id = l.lead_source_id
              AND s.name ILIKE :search
          )
          OR EXISTS (
            SELECT 1 FROM lead_products lp
            JOIN products p ON p.product_id = lp.product_id
            WHERE lp.lead_id = l.lead_id AND p.name ILIKE :search
          )
        )`,
        {
          search: `%${filter.search}%`,
          ...(searchDigits.length >= 4 ? { digitsSearch: `%${searchDigits}%` } : {}),
        },
      );
    }

    if (filter.statusId) {
      qb.andWhere('l.leadStatusId = :statusId', { statusId: filter.statusId });
    }
    if (filter.sourceId) {
      qb.andWhere('l.leadSourceId = :sourceId', { sourceId: filter.sourceId });
    }
    if (filter.productId) {
      qb.andWhere(
        `EXISTS (
          SELECT 1 FROM lead_products lpx
          WHERE lpx.lead_id = l.lead_id AND lpx.product_id = :productId
        )`,
        { productId: filter.productId },
      );
    }
    if (filter.assignedTo) {
      qb.andWhere('l.assignedTo = :assignedTo', { assignedTo: filter.assignedTo });
    }
    if (filter.priorityId) {
      qb.andWhere('l.priorityId = :priorityId', { priorityId: filter.priorityId });
    }

    const normalizedNextFollowUpSql =
      '(CASE WHEN l.nextFollowUpAt > 99999999999 THEN (l.nextFollowUpAt / 1000) ELSE l.nextFollowUpAt END)';
    const toSeconds = (ts: number): number =>
      ts > 99999999999 ? Math.floor(ts / 1000) : ts;

    if (filter.followUpPreset === 'missed') {
      qb.andWhere(`l.nextFollowUpAt IS NOT NULL AND ${normalizedNextFollowUpSql} < :missedBefore`, {
        missedBefore: startOfToday(),
      });
    } else if (filter.followUpPreset) {
      const { from, to } = followUpPresetRange(filter.followUpPreset);
      qb.andWhere(
        `l.nextFollowUpAt IS NOT NULL AND ${normalizedNextFollowUpSql} >= :presetFrom AND ${normalizedNextFollowUpSql} < :presetTo`,
        {
          presetFrom: from,
          presetTo: to,
        },
      );
    }
    if (filter.followUpFrom !== undefined) {
      qb.andWhere(`l.nextFollowUpAt IS NOT NULL AND ${normalizedNextFollowUpSql} >= :followUpFrom`, {
        followUpFrom: toSeconds(filter.followUpFrom),
      });
    }
    if (filter.followUpTo !== undefined) {
      qb.andWhere(`l.nextFollowUpAt IS NOT NULL AND ${normalizedNextFollowUpSql} < :followUpTo`, {
        followUpTo: toSeconds(filter.followUpTo),
      });
    }

    qb.orderBy(
      SORT_COLUMNS[filter.sortBy] ?? SORT_COLUMNS.createdAt,
      filter.sortOrder === 'asc' ? 'ASC' : 'DESC',
    );

    const total = await qb.getCount();
    const rows = await qb
      .skip((filter.page - 1) * filter.limit)
      .take(filter.limit)
      .getMany();

    return { rows, total };
  }

  /** Raw counts for GET /api/leads/stats (excludes deleted + converted). */
  async statsRaw(organizationId: string): Promise<{
    statuses: LeadStatus[];
    counts: Map<string, number>;
    total: number;
    missedFollowUps: number;
  }> {
    const statuses = await dbConfig.getRepository(LeadStatus).find({
      where: { organizationId },
      order: { displayOrder: 'ASC', name: 'ASC' },
    });

    const raw = (await dbConfig
      .getRepository(Lead)
      .createQueryBuilder('l')
      .select('l.leadStatusId', 'statusId')
      .addSelect('COUNT(*)', 'count')
      .where('l.organizationId = :organizationId', { organizationId })
      .andWhere('l.isDeleted = false')
      .andWhere('l.convertedCustomerId IS NULL')
      .groupBy('l.leadStatusId')
      .getRawMany()) as Array<{ statusId: string; count: string }>;

    const counts = new Map<string, number>();
    let total = 0;
    for (const row of raw) {
      const count = Number(row.count) || 0;
      counts.set(row.statusId, count);
      total += count;
    }

    const missedFollowUps = await dbConfig
      .getRepository(Lead)
      .createQueryBuilder('l')
      .where('l.organizationId = :organizationId', { organizationId })
      .andWhere('l.isDeleted = false')
      .andWhere('l.convertedCustomerId IS NULL')
      .andWhere('l.nextFollowUpAt IS NOT NULL AND l.nextFollowUpAt < :missedBefore', {
        missedBefore: startOfToday(),
      })
      .getCount();

    return { statuses, counts, total, missedFollowUps };
  }

  // ----------------------------------------------------------------- lookups

  async findById(organizationId: string, leadId: string): Promise<Lead | null> {
    return dbConfig.getRepository(Lead).findOne({ where: { organizationId, leadId } });
  }

  async findSource(organizationId: string, leadSourceId: string): Promise<LeadSource | null> {
    return dbConfig.getRepository(LeadSource).findOne({ where: { organizationId, leadSourceId } });
  }

  async findReferral(organizationId: string, referralId: string): Promise<Referral | null> {
    return dbConfig
      .getRepository(Referral)
      .findOne({ where: { organizationId, referralId, isDeleted: false } });
  }

  async findStatus(organizationId: string, leadStatusId: string): Promise<LeadStatus | null> {
    return dbConfig.getRepository(LeadStatus).findOne({ where: { organizationId, leadStatusId } });
  }

  async findDefaultStatus(organizationId: string): Promise<LeadStatus | null> {
    return dbConfig.getRepository(LeadStatus).findOne({
      where: { organizationId, isDefault: true, isActive: true },
      order: { displayOrder: 'ASC' },
    });
  }

  async findProducts(organizationId: string, productIds: string[]): Promise<Product[]> {
    if (productIds.length === 0) {
      return [];
    }
    return dbConfig
      .getRepository(Product)
      .find({ where: { organizationId, productId: In(productIds) } });
  }

  async findUser(organizationId: string, userId: string): Promise<User | null> {
    return dbConfig.getRepository(User).findOne({ where: { organizationId, userId } });
  }

  async findByCode(organizationId: string, code: string): Promise<Lead | null> {
    return dbConfig.getRepository(Lead).findOne({ where: { organizationId, code } });
  }

  async findPriority(organizationId: string, priorityId: string): Promise<Priority | null> {
    return dbConfig.getRepository(Priority).findOne({ where: { organizationId, priorityId } });
  }

  async findLostReason(organizationId: string, lostReasonId: string): Promise<LostReason | null> {
    return dbConfig.getRepository(LostReason).findOne({ where: { organizationId, lostReasonId } });
  }

  async findFollowUpType(
    organizationId: string,
    followUpTypeId: string,
  ): Promise<FollowUpType | null> {
    return dbConfig
      .getRepository(FollowUpType)
      .findOne({ where: { organizationId, followUpTypeId } });
  }

  async findFollowUpResult(
    organizationId: string,
    followUpResultId: string,
  ): Promise<FollowUpResult | null> {
    return dbConfig
      .getRepository(FollowUpResult)
      .findOne({ where: { organizationId, followUpResultId } });
  }

  /** One product-interest line of a lead (tenant + lead scoped). */
  async findLeadProduct(
    organizationId: string,
    leadId: string,
    leadProductId: string,
  ): Promise<LeadProduct | null> {
    return dbConfig
      .getRepository(LeadProduct)
      .findOne({ where: { organizationId, leadId, leadProductId } });
  }

  async findLeadProducts(organizationId: string, leadId: string): Promise<LeadProduct[]> {
    return dbConfig
      .getRepository(LeadProduct)
      .find({ where: { organizationId, leadId }, order: { createdDate: 'ASC' } });
  }

  /** One follow-up row of a lead (tenant + lead scoped). */
  async findFollowUp(
    organizationId: string,
    leadId: string,
    leadFollowupId: string,
  ): Promise<LeadFollowup | null> {
    return dbConfig
      .getRepository(LeadFollowup)
      .findOne({ where: { organizationId, leadId, leadFollowupId } });
  }

  /** The single open 'Scheduled' row (mirrored onto leads.next_follow_up_at). */
  async findOpenFollowUp(organizationId: string, leadId: string): Promise<LeadFollowup | null> {
    return dbConfig
      .getRepository(LeadFollowup)
      .findOne({ where: { organizationId, leadId, status: 'Scheduled' } });
  }

  // ------------------------------------------------- refs + detail child data

  async findSourceRefs(
    organizationId: string,
    ids: Array<string | null>,
  ): Promise<Map<string, LeadSourceRef>> {
    const map = new Map<string, LeadSourceRef>();
    const unique = [...new Set(ids.filter((id): id is string => Boolean(id)))];
    if (unique.length === 0) {
      return map;
    }
    const rows = await dbConfig
      .getRepository(LeadSource)
      .find({ where: { organizationId, leadSourceId: In(unique) } });
    for (const row of rows) {
      map.set(row.leadSourceId, { id: row.leadSourceId, name: row.name });
    }
    return map;
  }

  async findReferralRefs(
    organizationId: string,
    ids: Array<string | null>,
  ): Promise<Map<string, LeadReferralRef>> {
    const map = new Map<string, LeadReferralRef>();
    const unique = [...new Set(ids.filter((id): id is string => Boolean(id)))];
    if (unique.length === 0) {
      return map;
    }
    const rows = await dbConfig
      .getRepository(Referral)
      .find({ where: { organizationId, referralId: In(unique) } });
    for (const row of rows) {
      map.set(row.referralId, { id: row.referralId, code: row.code, name: row.name });
    }
    return map;
  }

  async findStatusRefs(organizationId: string, ids: string[]): Promise<Map<string, LeadStatusRef>> {
    const map = new Map<string, LeadStatusRef>();
    const unique = [...new Set(ids)];
    if (unique.length === 0) {
      return map;
    }
    const rows = await dbConfig
      .getRepository(LeadStatus)
      .find({ where: { organizationId, leadStatusId: In(unique) } });
    for (const row of rows) {
      map.set(row.leadStatusId, { id: row.leadStatusId, name: row.name, color: row.color });
    }
    return map;
  }

  async findFollowUpTypeRefs(organizationId: string, ids: string[]): Promise<Map<string, string>> {
    const map = new Map<string, string>();
    const unique = [...new Set(ids)];
    if (unique.length === 0) {
      return map;
    }
    const rows = await dbConfig
      .getRepository(FollowUpType)
      .find({ where: { organizationId, followUpTypeId: In(unique) } });
    for (const row of rows) {
      map.set(row.followUpTypeId, row.name);
    }
    return map;
  }

  async findFollowUpResultRefs(
    organizationId: string,
    ids: string[],
  ): Promise<Map<string, string>> {
    const map = new Map<string, string>();
    const unique = [...new Set(ids)];
    if (unique.length === 0) {
      return map;
    }
    const rows = await dbConfig
      .getRepository(FollowUpResult)
      .find({ where: { organizationId, followUpResultId: In(unique) } });
    for (const row of rows) {
      map.set(row.followUpResultId, row.name);
    }
    return map;
  }

  /** Product-interest lines (with catalog name/code) for a set of leads. */
  async findProductLinesForLeads(
    organizationId: string,
    leadIds: string[],
  ): Promise<Map<string, LeadProductLine[]>> {
    const map = new Map<string, LeadProductLine[]>();
    if (leadIds.length === 0) {
      return map;
    }
    const raw = (await dbConfig
      .getRepository(LeadProduct)
      .createQueryBuilder('lp')
      .innerJoin(Product, 'p', 'p.productId = lp.productId')
      .select('lp.leadProductId', 'leadProductId')
      .addSelect('lp.leadId', 'leadId')
      .addSelect('lp.productId', 'productId')
      .addSelect('p.name', 'productName')
      .addSelect('p.code', 'productCode')
      .addSelect('lp.quantity', 'quantity')
      .addSelect('lp.unitMrp', 'unitMrp')
      .addSelect('lp.lineMrp', 'lineMrp')
      .where('lp.organizationId = :organizationId', { organizationId })
      .andWhere('lp.leadId IN (:...leadIds)', { leadIds })
      .orderBy('lp.createdDate', 'ASC')
      .getRawMany()) as Array<Record<string, string | number | null>>;

    for (const row of raw) {
      const line: LeadProductLine = {
        leadProductId: String(row.leadProductId),
        leadId: String(row.leadId),
        productId: String(row.productId),
        productName: String(row.productName ?? ''),
        productCode: String(row.productCode ?? ''),
        quantity: Number(row.quantity ?? 1),
        unitMrp: Number(row.unitMrp ?? 0),
        lineMrp: Number(row.lineMrp ?? 0),
      };
      const list = map.get(line.leadId) ?? [];
      list.push(line);
      map.set(line.leadId, list);
    }
    return map;
  }

  async findFollowUps(organizationId: string, leadId: string): Promise<LeadFollowup[]> {
    return dbConfig.getRepository(LeadFollowup).find({
      where: { organizationId, leadId },
      order: { scheduledAt: 'DESC', createdDate: 'DESC' },
    });
  }

  private async resolveLogUserNames(
    organizationId: string,
    rows: LeadLog[],
  ): Promise<Map<string, string>> {
    const userIds = Array.from(
      new Set(
        rows
          .map((r) => r.performedBy)
          .filter((id): id is string => Boolean(id && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id))),
      ),
    );
    const nameMap = new Map<string, string>();
    if (userIds.length === 0) return nameMap;

    const users = (await dbConfig.query(
      `SELECT user_id, full_name FROM users WHERE organization_id = $1 AND user_id = ANY($2::uuid[])`,
      [organizationId, userIds],
    )) as Array<{ user_id: string; full_name: string | null }>;

    for (const u of users) {
      if (u.full_name) {
        nameMap.set(u.user_id, u.full_name);
      }
    }
    return nameMap;
  }

  async findLogs(
    organizationId: string,
    leadId: string,
    limit = 20,
  ): Promise<Array<LeadLog & { performedByName: string | null }>> {
    const rows = await dbConfig.getRepository(LeadLog).find({
      where: { organizationId, leadId },
      order: { createdDate: 'DESC', leadLogId: 'DESC' },
      take: limit,
    });
    const nameMap = await this.resolveLogUserNames(organizationId, rows);
    return rows.map((row) => ({
      ...row,
      performedByName: row.performedBy ? (nameMap.get(row.performedBy) ?? null) : null,
    }));
  }

  /**
   * Paginated lead timeline for GET /api/leads/:id/logs with an optional
   * logType filter. Secondary order by lead_log_id keeps pages stable because
   * rows written in one transaction share the same created_date.
   */
  async findLogsPage(
    organizationId: string,
    leadId: string,
    page: number,
    limit: number,
    logType?: string,
  ): Promise<{ rows: Array<LeadLog & { performedByName: string | null }>; total: number }> {
    const qb = dbConfig
      .getRepository(LeadLog)
      .createQueryBuilder('ll')
      .where('ll.organizationId = :organizationId', { organizationId })
      .andWhere('ll.leadId = :leadId', { leadId });

    if (logType) {
      qb.andWhere('ll.logType = :logType', { logType });
    }

    qb.orderBy('ll.createdDate', 'DESC').addOrderBy('ll.leadLogId', 'DESC');

    const total = await qb.getCount();
    const rows = await qb
      .skip((page - 1) * limit)
      .take(limit)
      .getMany();

    const nameMap = await this.resolveLogUserNames(organizationId, rows);
    return {
      rows: rows.map((row) => ({
        ...row,
        performedByName: row.performedBy ? (nameMap.get(row.performedBy) ?? null) : null,
      })),
      total,
    };
  }

  async findValueAdjustments(
    organizationId: string,
    leadId: string,
  ): Promise<LeadValueAdjustment[]> {
    return dbConfig.getRepository(LeadValueAdjustment).find({
      where: { organizationId, leadId },
      order: { createdDate: 'DESC' },
    });
  }

  // ------------------------------------------------------------------- writes

  /**
   * Creates the lead plus its product lines, timeline logs and optional first
   * Scheduled follow-up in a single transaction. The code (LD00001 style) is
   * allocated from organization_code_sequences with a row lock, exactly like
   * the masters. catalog_mrp is the sum of the product line MRP snapshots;
   * estimated_value was already defaulted to catalog_mrp by the service.
   */
  async createLead(
    organizationId: string,
    userId: string,
    now: number,
    row: CreateLeadRow,
  ): Promise<Lead> {
    return dbConfig.transaction(async (manager) => {
      const code = await this.allocateNextLeadCode(manager, organizationId, now);
      const catalogMrp = row.products.reduce((sum, product) => sum + product.lineMrp, 0);

      const lead = await manager.getRepository(Lead).save(
        manager.getRepository(Lead).create({
          organizationId,
          code,
          customerName: row.customerName,
          phone: row.phone,
          email: row.email,
          address: row.address,
          sourceType: row.sourceType,
          leadSourceId: row.leadSourceId,
          referralId: row.referralId,
          referrerName: row.referrerName,
          referrerPhone: row.referrerPhone,
          leadStatusId: row.leadStatusId,
          assignedTo: row.assignedTo,
          catalogMrp,
          estimatedValue: row.estimatedValue,
          initialNote: row.initialNote,
          nextFollowUpAt: row.nextFollowUpAt,
          origin: 'manual',
          isDeleted: false,
          createdDate: now,
          updatedDate: now,
          createdBy: userId,
          updatedBy: userId,
        }),
      );

      await manager.getRepository(LeadProduct).insert(
        row.products.map((product) => ({
          organizationId,
          leadId: lead.leadId,
          productId: product.productId,
          quantity: product.quantity,
          unitMrp: product.unitMrp,
          createdDate: now,
          updatedDate: now,
        })),
      );

      const logs: Array<{
        organizationId: string;
        leadId: string;
        logType: string;
        message: string;
        metadata: Record<string, unknown> | null;
        performedBy: string;
        createdDate: number;
        updatedDate: number;
      }> = [
        {
          organizationId,
          leadId: lead.leadId,
          logType: 'system',
          message: `Lead ${code} created`,
          metadata: {
            sourceType: row.sourceType,
            sourceId: row.leadSourceId,
            referralId: row.referralId,
            statusId: row.leadStatusId,
            catalogMrp,
            estimatedValue: row.estimatedValue,
          },
          performedBy: userId,
          createdDate: now,
          updatedDate: now,
        },
      ];
      if (row.initialNote) {
        logs.push({
          organizationId,
          leadId: lead.leadId,
          logType: 'note',
          message: row.initialNote,
          metadata: null,
          performedBy: userId,
          createdDate: now,
          updatedDate: now,
        });
      }
      await manager
        .getRepository(LeadLog)
        .save(logs.map((log) => manager.getRepository(LeadLog).create(log)));

      if (row.nextFollowUpAt !== null) {
        const normalizedScheduledAt = normalizeUnixSeconds(row.nextFollowUpAt);
        const insertedLf = await manager.getRepository(LeadFollowup).save(
          manager.getRepository(LeadFollowup).create({
            organizationId,
            leadId: lead.leadId,
            scheduledAt: normalizedScheduledAt,
            status: 'Scheduled',
            createdBy: userId,
            createdDate: now,
            updatedDate: now,
          }),
        );
        await upsertFollowUpFromLeadFollowUp(manager, {
          organizationId,
          userId,
          now,
          lead,
          leadFollowupId: insertedLf.leadFollowupId,
          followUpTypeId: null,
          scheduledAt: normalizedScheduledAt,
          status: 'Scheduled',
        });
      }

      return lead;
    });
  }

  /**
   * Reserves the next org-scoped lead code inside the caller's transaction
   * (row lock on organization_code_sequences).
   */
  private async allocateNextLeadCode(
    manager: EntityManager,
    organizationId: string,
    now: number,
  ): Promise<string> {
    await manager
      .createQueryBuilder()
      .insert()
      .into(OrganizationCodeSequence)
      .values({
        organizationId,
        masterTable: LEAD_TABLE,
        codePrefix: LEAD_CODE_PREFIX,
        lastNumber: 0,
        createdDate: now,
        updatedDate: now,
      })
      .orIgnore()
      .execute();

    const seq = await manager
      .getRepository(OrganizationCodeSequence)
      .createQueryBuilder('s')
      .setLock('pessimistic_write')
      .where('s.organizationId = :organizationId', { organizationId })
      .andWhere('s.masterTable = :masterTable', { masterTable: LEAD_TABLE })
      .getOneOrFail();

    const nextNumber = seq.lastNumber + 1;
    seq.lastNumber = nextNumber;
    seq.codePrefix = LEAD_CODE_PREFIX;
    seq.updatedDate = now;
    await manager.save(seq);

    return `${LEAD_CODE_PREFIX}${String(nextNumber).padStart(5, '0')}`;
  }

  /**
   * Applies a profile patch plus the optional deal-value adjustment row and
   * timeline logs in a single transaction.
   */
  async updateLeadProfile(
    organizationId: string,
    userId: string,
    now: number,
    leadId: string,
    patch: Partial<Lead>,
    valueAdjustment: ValueAdjustmentRow | null,
    logs: Array<{
      logType: string;
      message: string;
      metadata: Record<string, unknown> | null;
    }>,
  ): Promise<Lead> {
    return dbConfig.transaction(async (manager) => {
      await manager
        .getRepository(Lead)
        .update({ organizationId, leadId }, { ...patch, updatedBy: userId });

      if (
        patch.customerName !== undefined ||
        patch.phone !== undefined ||
        patch.address !== undefined
      ) {
        await syncLeadContactToOpenFollowUps(
          manager,
          organizationId,
          leadId,
          {
            customerName: patch.customerName,
            phone: patch.phone,
            address: patch.address,
          },
          userId,
          now,
        );
      }

      if (valueAdjustment) {
        await manager.getRepository(LeadValueAdjustment).insert({
          organizationId,
          leadId,
          catalogMrp: valueAdjustment.catalogMrp,
          previousValue: valueAdjustment.previousValue,
          newValue: valueAdjustment.newValue,
          discountPercent: valueAdjustment.discountPercent,
          reason: valueAdjustment.reason ?? null,
          note: valueAdjustment.note ?? null,
          createdBy: userId,
          createdDate: now,
          updatedDate: now,
        });
      }

      for (const log of logs) {
        await manager.getRepository(LeadLog).save(
          manager.getRepository(LeadLog).create({
            organizationId,
            leadId,
            logType: log.logType,
            message: log.message,
            metadata: log.metadata,
            performedBy: userId,
            createdDate: now,
            updatedDate: now,
          }),
        );
      }

      return manager.getRepository(Lead).findOneOrFail({ where: { organizationId, leadId } });
    });
  }

  /** Soft delete (is_deleted) with a system timeline log. */
  async softDelete(
    organizationId: string,
    userId: string,
    now: number,
    leadId: string,
    code: string,
  ): Promise<void> {
    await dbConfig.transaction(async (manager) => {
      await manager
        .getRepository(Lead)
        .update({ organizationId, leadId }, { isDeleted: true, updatedBy: userId });
      await softDeleteOpenFollowUpsForLead(manager, organizationId, leadId, userId, now);
      await manager.getRepository(LeadLog).insert({
        organizationId,
        leadId,
        logType: 'system',
        message: `Lead ${code} deleted`,
        metadata: null,
        performedBy: userId,
        createdDate: now,
        updatedDate: now,
      });
    });
  }

  // ------------------------------------------------ transactional helpers

  /** Inserts one timeline log row inside the caller's transaction. */
  private async insertLog(
    manager: EntityManager,
    organizationId: string,
    leadId: string,
    userId: string,
    now: number,
    log: LeadLogRow,
  ): Promise<void> {
    await manager.getRepository(LeadLog).save(
      manager.getRepository(LeadLog).create({
        organizationId,
        leadId,
        logType: log.logType,
        message: log.message,
        metadata: log.metadata,
        performedBy: userId,
        createdDate: now,
        updatedDate: now,
      }),
    );
  }

  /** Recomputes leads.catalog_mrp as the SUM of lead_products.line_mrp. */
  private async recalcCatalogMrp(
    manager: EntityManager,
    organizationId: string,
    leadId: string,
  ): Promise<number> {
    const raw = (await manager
      .getRepository(LeadProduct)
      .createQueryBuilder('lp')
      .select('COALESCE(SUM(lp.lineMrp), 0)', 'total')
      .where('lp.organizationId = :organizationId', { organizationId })
      .andWhere('lp.leadId = :leadId', { leadId })
      .getRawOne()) as { total: string | number } | undefined;
    return Number(raw?.total ?? 0);
  }

  // ------------------------------------------------- product-line writes

  /** Adds a product-interest line, recalculates catalog_mrp and logs. */
  async addProductLine(
    organizationId: string,
    userId: string,
    now: number,
    lead: Lead,
    product: Product,
    quantity: number,
  ): Promise<void> {
    await dbConfig.transaction(async (manager) => {
      await manager.getRepository(LeadProduct).insert({
        organizationId,
        leadId: lead.leadId,
        productId: product.productId,
        quantity,
        unitMrp: product.mrp,
        createdDate: now,
        updatedDate: now,
      });

      const catalogMrp = await this.recalcCatalogMrp(manager, organizationId, lead.leadId);
      await manager
        .getRepository(Lead)
        .update({ organizationId, leadId: lead.leadId }, { catalogMrp, updatedBy: userId });

      await this.insertLog(manager, organizationId, lead.leadId, userId, now, {
        logType: 'product_change',
        message: `Product ${product.name} added to lead ${lead.code} (x${quantity})`,
        metadata: { productId: product.productId, quantity, catalogMrp },
      });
    });
  }

  /** Changes a line quantity, recalculates catalog_mrp and logs. */
  async updateProductLine(
    organizationId: string,
    userId: string,
    now: number,
    lead: Lead,
    line: LeadProduct,
    productName: string,
    quantity: number,
  ): Promise<void> {
    await dbConfig.transaction(async (manager) => {
      await manager
        .getRepository(LeadProduct)
        .update({ organizationId, leadProductId: line.leadProductId }, { quantity, updatedDate: now });

      const catalogMrp = await this.recalcCatalogMrp(manager, organizationId, lead.leadId);
      await manager
        .getRepository(Lead)
        .update({ organizationId, leadId: lead.leadId }, { catalogMrp, updatedBy: userId });

      await this.insertLog(manager, organizationId, lead.leadId, userId, now, {
        logType: 'product_change',
        message: `Quantity for ${productName} changed from ${line.quantity} to ${quantity} on lead ${lead.code}`,
        metadata: {
          productId: line.productId,
          quantityBefore: line.quantity,
          quantityAfter: quantity,
          catalogMrp,
        },
      });
    });
  }

  /** Removes a line, recalculates catalog_mrp and logs. */
  async removeProductLine(
    organizationId: string,
    userId: string,
    now: number,
    lead: Lead,
    line: LeadProduct,
    productName: string,
  ): Promise<void> {
    await dbConfig.transaction(async (manager) => {
      await manager
        .getRepository(LeadProduct)
        .delete({ organizationId, leadProductId: line.leadProductId });

      const catalogMrp = await this.recalcCatalogMrp(manager, organizationId, lead.leadId);
      await manager
        .getRepository(Lead)
        .update({ organizationId, leadId: lead.leadId }, { catalogMrp, updatedBy: userId });

      await this.insertLog(manager, organizationId, lead.leadId, userId, now, {
        logType: 'product_change',
        message: `Product ${productName} removed from lead ${lead.code}`,
        metadata: { productId: line.productId, catalogMrp },
      });
    });
  }

  // ---------------------------------------------------- follow-up writes

  /**
   * Schedules a follow-up: inserts a 'Scheduled' row (uq_lead_followups_one_open
   * guarantees a single open row) and mirrors scheduledAt onto
   * leads.next_follow_up_at.
   */
  async scheduleFollowUp(
    organizationId: string,
    userId: string,
    now: number,
    lead: Lead,
    scheduledAt: number,
    followUpTypeId: string | null,
  ): Promise<void> {
    await dbConfig.transaction(async (manager) => {
      const normalizedScheduledAt = normalizeUnixSeconds(scheduledAt);
      const insertedLf = await manager.getRepository(LeadFollowup).save(
        manager.getRepository(LeadFollowup).create({
          organizationId,
          leadId: lead.leadId,
          followUpTypeId,
          scheduledAt: normalizedScheduledAt,
          status: 'Scheduled',
          createdBy: userId,
          createdDate: now,
          updatedDate: now,
        }),
      );

      await manager
        .getRepository(Lead)
        .update(
          { organizationId, leadId: lead.leadId },
          { nextFollowUpAt: normalizedScheduledAt, updatedBy: userId },
        );

      await upsertFollowUpFromLeadFollowUp(manager, {
        organizationId,
        userId,
        now,
        lead,
        leadFollowupId: insertedLf.leadFollowupId,
        followUpTypeId,
        scheduledAt: normalizedScheduledAt,
        status: 'Scheduled',
      });

      await this.insertLog(manager, organizationId, lead.leadId, userId, now, {
        logType: 'follow_up',
        message: `Follow-up scheduled for lead ${lead.code}`,
        metadata: { scheduledAt: normalizedScheduledAt, followUpTypeId },
      });
    });
  }

  /** Reschedules the open follow-up and re-mirrors leads.next_follow_up_at. */
  async rescheduleFollowUp(
    organizationId: string,
    userId: string,
    now: number,
    lead: Lead,
    followUp: LeadFollowup,
    scheduledAt: number,
  ): Promise<void> {
    await dbConfig.transaction(async (manager) => {
      const normalizedScheduledAt = normalizeUnixSeconds(scheduledAt);
      await manager.getRepository(LeadFollowup).update(
        { organizationId, leadFollowupId: followUp.leadFollowupId },
        { scheduledAt: normalizedScheduledAt, updatedDate: now },
      );

      await manager
        .getRepository(Lead)
        .update(
          { organizationId, leadId: lead.leadId },
          { nextFollowUpAt: normalizedScheduledAt, updatedBy: userId },
        );

      await upsertFollowUpFromLeadFollowUp(manager, {
        organizationId,
        userId,
        now,
        lead,
        leadFollowupId: followUp.leadFollowupId,
        followUpTypeId: followUp.followUpTypeId,
        scheduledAt: normalizedScheduledAt,
        status: 'Scheduled',
      });

      await this.insertLog(manager, organizationId, lead.leadId, userId, now, {
        logType: 'follow_up',
        message: `Follow-up on lead ${lead.code} rescheduled`,
        metadata: {
          followUpId: followUp.leadFollowupId,
          scheduledBefore: followUp.scheduledAt,
          scheduledAt: normalizedScheduledAt,
        },
      });
    });
  }

  /**
   * Completes the open follow-up, clears leads.next_follow_up_at and optionally
   * applies a lead status change (with its lost_reason when moving to Lost).
   */
  async completeFollowUp(
    organizationId: string,
    userId: string,
    now: number,
    lead: Lead,
    followUp: LeadFollowup,
    fields: {
      callHappened: boolean | null;
      followUpResultId: string | null;
      outcomeNotes: string | null;
      lostReasonId: string | null;
    },
    newStatusId: string | null,
  ): Promise<void> {
    await dbConfig.transaction(async (manager) => {
      await manager.getRepository(LeadFollowup).update(
        { organizationId, leadFollowupId: followUp.leadFollowupId },
        {
          status: 'Completed',
          callHappened: fields.callHappened,
          followUpResultId: fields.followUpResultId,
          outcomeNotes: fields.outcomeNotes,
          completedAt: now,
          updatedDate: now,
        },
      );

      const leadPatch: Partial<Lead> = { nextFollowUpAt: null, updatedBy: userId };
      if (newStatusId) {
        leadPatch.leadStatusId = newStatusId;
        leadPatch.lostReasonId = fields.lostReasonId;
      }
      await manager.getRepository(Lead).update({ organizationId, leadId: lead.leadId }, leadPatch);

      await closeLinkedFollowUp(
        manager,
        organizationId,
        followUp.leadFollowupId,
        'Completed',
        fields.outcomeNotes,
        userId,
        now,
      );

      await this.insertLog(manager, organizationId, lead.leadId, userId, now, {
        logType: 'follow_up',
        message: `Follow-up completed on lead ${lead.code}`,
        metadata: {
          followUpId: followUp.leadFollowupId,
          callHappened: fields.callHappened,
          followUpResultId: fields.followUpResultId,
          ...(fields.outcomeNotes ? { outcomeRemarks: fields.outcomeNotes } : {}),
          completedAt: now,
        },
      });

      if (newStatusId) {
        await this.insertLog(manager, organizationId, lead.leadId, userId, now, {
          logType: 'status_change',
          message: `Lead ${lead.code} status updated after follow-up`,
          metadata: {
            previousStatusId: lead.leadStatusId,
            newStatusId,
            lostReasonId: fields.lostReasonId,
          },
        });
      }
    });
  }

  /** Cancels or misses the open follow-up and clears leads.next_follow_up_at. */
  async closeFollowUp(
    organizationId: string,
    userId: string,
    now: number,
    lead: Lead,
    followUp: LeadFollowup,
    status: 'Cancelled' | 'Missed',
  ): Promise<void> {
    await dbConfig.transaction(async (manager) => {
      await manager.getRepository(LeadFollowup).update(
        { organizationId, leadFollowupId: followUp.leadFollowupId },
        { status, updatedDate: now },
      );

      await manager
        .getRepository(Lead)
        .update({ organizationId, leadId: lead.leadId }, { nextFollowUpAt: null, updatedBy: userId });

      await closeLinkedFollowUp(
        manager,
        organizationId,
        followUp.leadFollowupId,
        status,
        undefined,
        userId,
        now,
      );

      await this.insertLog(manager, organizationId, lead.leadId, userId, now, {
        logType: 'follow_up',
        message: `Follow-up on lead ${lead.code} marked ${status.toLowerCase()}`,
        metadata: { followUpId: followUp.leadFollowupId, status, scheduledAt: followUp.scheduledAt },
      });
    });
  }

  // -------------------------------------------- status / conversion writes

  /** Applies a status change (with lost_reason when moving to a Lost status). */
  async changeStatus(
    organizationId: string,
    userId: string,
    now: number,
    lead: Lead,
    newStatusId: string,
    lostReasonId: string | null,
  ): Promise<void> {
    await dbConfig.transaction(async (manager) => {
      await manager.getRepository(Lead).update(
        { organizationId, leadId: lead.leadId },
        { leadStatusId: newStatusId, lostReasonId, updatedBy: userId },
      );

      await this.insertLog(manager, organizationId, lead.leadId, userId, now, {
        logType: 'status_change',
        message: `Lead ${lead.code} status changed`,
        metadata: {
          previousStatusId: lead.leadStatusId,
          newStatusId,
          lostReasonId,
        },
      });
    });
  }

  /** Records the conversion (converted_at, optional customer id / Won status). */
  async convertLead(
    organizationId: string,
    userId: string,
    now: number,
    lead: Lead,
    convertedCustomerId: string | null,
    statusId: string | null,
  ): Promise<void> {
    await dbConfig.transaction(async (manager) => {
      const patch: Partial<Lead> = { convertedAt: now, updatedBy: userId };
      if (convertedCustomerId) {
        patch.convertedCustomerId = convertedCustomerId;
      }
      if (statusId) {
        patch.leadStatusId = statusId;
      }
      await manager.getRepository(Lead).update({ organizationId, leadId: lead.leadId }, patch);

      if (convertedCustomerId) {
        await syncLeadContactToOpenFollowUps(
          manager,
          organizationId,
          lead.leadId,
          { convertedCustomerId },
          userId,
          now,
        );
      }

      await this.insertLog(manager, organizationId, lead.leadId, userId, now, {
        logType: 'conversion',
        message: `Lead ${lead.code} converted${convertedCustomerId ? ' to customer' : ''}`,
        metadata: {
          convertedCustomerId: convertedCustomerId ?? null,
          statusId: statusId ?? null,
          convertedAt: now,
        },
      });
    });
  }

  /** Undoes a soft delete. */
  async restoreLead(
    organizationId: string,
    userId: string,
    now: number,
    lead: Lead,
  ): Promise<void> {
    await dbConfig.transaction(async (manager) => {
      await manager
        .getRepository(Lead)
        .update({ organizationId, leadId: lead.leadId }, { isDeleted: false, updatedBy: userId });

      await this.insertLog(manager, organizationId, lead.leadId, userId, now, {
        logType: 'system',
        message: `Lead ${lead.code} restored`,
        metadata: null,
      });
    });
  }

  // --------------------------------------------------- note + value writes

  /** Adds a 'note' timeline entry. */
  async addNote(
    organizationId: string,
    userId: string,
    now: number,
    leadId: string,
    note: string,
  ): Promise<void> {
    await dbConfig.transaction(async (manager) => {
      await this.insertLog(manager, organizationId, leadId, userId, now, {
        logType: 'note',
        message: note,
        metadata: null,
      });
    });
  }

  /** Writes a value-adjustment row, updates estimated_value and logs. */
  async adjustValue(
    organizationId: string,
    userId: string,
    now: number,
    lead: Lead,
    newValue: number,
    reason: string | null,
    note: string | null,
  ): Promise<void> {
    await dbConfig.transaction(async (manager) => {
      const discountPercent =
        lead.catalogMrp > 0 ? Math.max(0, ((lead.catalogMrp - newValue) / lead.catalogMrp) * 100) : 0;

      await manager.getRepository(LeadValueAdjustment).insert({
        organizationId,
        leadId: lead.leadId,
        catalogMrp: lead.catalogMrp,
        previousValue: lead.estimatedValue,
        newValue,
        discountPercent: Math.round(discountPercent * 100) / 100,
        reason,
        note,
        createdBy: userId,
        createdDate: now,
        updatedDate: now,
      });

      await manager
        .getRepository(Lead)
        .update({ organizationId, leadId: lead.leadId }, { estimatedValue: newValue, updatedBy: userId });

      await this.insertLog(manager, organizationId, lead.leadId, userId, now, {
        logType: 'deal_value_change',
        message: `Deal value changed from ${lead.estimatedValue} to ${newValue}`,
        metadata: { dealValueBefore: lead.estimatedValue, dealValueAfter: newValue, reason, note },
      });
    });
  }

  /** Returns all non-deleted quotations linked to a lead along with their status names. */
  async findQuotationsForLead(
    organizationId: string,
    leadId: string,
  ): Promise<
    Array<{
      id: string;
      quotationNumber: string;
      amount: number;
      totalAmount: number;
      quoteDate: number;
      status: string;
      createdAt: number;
    }>
  > {
    const quotations = await dbConfig.getRepository(Quotation).find({
      where: { organizationId, leadId, isDeleted: false },
      order: { createdDate: 'DESC' },
    });
    if (quotations.length === 0) return [];

    const statusIds = Array.from(new Set(quotations.map((q) => q.quotationStatusId).filter(Boolean)));
    const statuses =
      statusIds.length > 0
        ? await dbConfig.getRepository(QuotationStatus).find({
            where: { organizationId, quotationStatusId: In(statusIds) },
          })
        : [];
    const statusMap = new Map(statuses.map((s) => [s.quotationStatusId, s.name]));

    return quotations.map((q) => ({
      id: q.quotationId,
      quotationNumber: q.code,
      amount: Number(q.grandTotal || 0),
      totalAmount: Number(q.grandTotal || 0),
      quoteDate: Number(q.quoteDate || 0),
      status: statusMap.get(q.quotationStatusId) ?? 'Sent',
      createdAt: Number(q.createdDate || 0),
    }));
  }
}
