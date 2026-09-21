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
import { FollowUpResult, FollowUpType, LeadStatus } from '../../models/entities/simple-masters';
import { User } from '../../models/entities/user';
import { unixSeconds } from '../../utils/unix-time';
import { LeadListFilter, LeadSourceRef, LeadStatusRef } from './leads.schema';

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
  leadSourceId: string;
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
      qb.andWhere(
        `(
          l.customerName ILIKE :search
          OR l.phone ILIKE :search
          OR l.code ILIKE :search
          OR EXISTS (
            SELECT 1 FROM lead_sources s
            WHERE s.organization_id = l.organizationId
              AND s.lead_source_id = l.leadSourceId
              AND s.name ILIKE :search
          )
          OR EXISTS (
            SELECT 1 FROM lead_products lp
            JOIN products p ON p.product_id = lp.product_id
            WHERE lp.lead_id = l.leadId AND p.name ILIKE :search
          )
        )`,
        { search: `%${filter.search}%` },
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
          WHERE lpx.lead_id = l.leadId AND lpx.product_id = :productId
        )`,
        { productId: filter.productId },
      );
    }

    if (filter.followUpPreset === 'missed') {
      qb.andWhere('l.nextFollowUpAt IS NOT NULL AND l.nextFollowUpAt < :missedBefore', {
        missedBefore: startOfToday(),
      });
    } else if (filter.followUpPreset) {
      const { from, to } = followUpPresetRange(filter.followUpPreset);
      qb.andWhere('l.nextFollowUpAt >= :presetFrom AND l.nextFollowUpAt < :presetTo', {
        presetFrom: from,
        presetTo: to,
      });
    }
    if (filter.followUpFrom !== undefined) {
      qb.andWhere('l.nextFollowUpAt >= :followUpFrom', { followUpFrom: filter.followUpFrom });
    }
    if (filter.followUpTo !== undefined) {
      qb.andWhere('l.nextFollowUpAt < :followUpTo', { followUpTo: filter.followUpTo });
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

  // ------------------------------------------------- refs + detail child data

  async findSourceRefs(organizationId: string, ids: string[]): Promise<Map<string, LeadSourceRef>> {
    const map = new Map<string, LeadSourceRef>();
    const unique = [...new Set(ids)];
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

  async findLogs(organizationId: string, leadId: string): Promise<LeadLog[]> {
    return dbConfig.getRepository(LeadLog).find({
      where: { organizationId, leadId },
      order: { createdDate: 'DESC' },
    });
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
          leadSourceId: row.leadSourceId,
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
            sourceId: row.leadSourceId,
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
        await manager.getRepository(LeadFollowup).insert({
          organizationId,
          leadId: lead.leadId,
          scheduledAt: row.nextFollowUpAt,
          status: 'Scheduled',
          createdBy: userId,
          createdDate: now,
          updatedDate: now,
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

      if (valueAdjustment) {
        await manager.getRepository(LeadValueAdjustment).insert({
          organizationId,
          leadId,
          catalogMrp: valueAdjustment.catalogMrp,
          previousValue: valueAdjustment.previousValue,
          newValue: valueAdjustment.newValue,
          discountPercent: valueAdjustment.discountPercent,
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
}
