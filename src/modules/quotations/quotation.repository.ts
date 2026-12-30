import { Service } from 'typedi';
import {
  Between,
  EntityManager,
  FindOperator,
  FindOptionsOrder,
  FindOptionsRelations,
  FindOptionsWhere,
  In,
  LessThanOrEqual,
  MoreThanOrEqual,
} from 'typeorm';
import { dbConfig } from '../../config/db';
import { Customer } from '../../models/entities/customer';
import { Lead } from '../../models/entities/lead';
import { LeadLog } from '../../models/entities/lead-log';
import { LeadProduct } from '../../models/entities/lead-product';
import { LeadSource } from '../../models/entities/lead-source';
import { Referral } from '../../models/entities/referral';
import { OrganizationCodeSequence } from '../../models/entities/organization-code-sequence';
import { Product } from '../../models/entities/product';
import { Quotation } from '../../models/entities/quotation';
import { QuotationItem } from '../../models/entities/quotation-item';
import { LeadStatus, QuotationStatus } from '../../models/entities/simple-masters';
import { Tax } from '../../models/entities/tax';
import { QuotationItemInput, QuotationListFilter } from './quotations.schema';

/** Quotation codes (QT00001 style) are allocated per organization. */
const QUOTATION_CODE_PREFIX = 'QT';
const QUOTATION_TABLE = 'quotations';
const SECONDS_PER_DAY = 86_400;

/**
 * Status codes the business treats as final. Statuses are org-manageable
 * through the masters module (names can be renamed), but codes are stable, so
 * the edit-lock rule and the accepted-value stat key off the code.
 */
export const ACCEPTED_STATUS_CODE = 'QST003';
export const REJECTED_STATUS_CODE = 'QST004';

const SORT_COLUMNS: Record<string, string> = {
  createdAt: 'q.createdDate',
  quoteDate: 'q.quoteDate',
  code: 'q.code',
  grandTotal: 'q.grandTotal',
  customerName: 'q.customerName',
};

/** Master relations eager-loaded for every list row / detail response. */
const QUOTATION_RELATIONS: FindOptionsRelations<Quotation> = {
  quotationStatus: true,
};

/** Entity property names accepted by find options order (no alias prefix). */
const SORT_FIELDS: Record<string, keyof Quotation> = {
  createdAt: 'createdDate',
  quoteDate: 'quoteDate',
  code: 'code',
  grandTotal: 'grandTotal',
  customerName: 'customerName',
};

/** Fully-validated create payload handed to create(); nulls normalized. */
export interface CreateQuotationRow {
  customerId: string | null;
  customerName: string;
  customerPhone: string;
  address: string | null;
  sourceType: 'lead_source' | 'referral';
  leadSourceId: string | null;
  referralId: string | null;
  referrerName: string | null;
  referrerPhone: string | null;
  leadId: string | null;
  quoteDate: number;
  validUntil: number;
  gstOption: string;
  extraDiscountType: string;
  extraDiscountValue: number;
  grossMrp: number;
  itemDiscountAmount: number;
  overallDiscountAmount: number;
  netTaxableAmount: number;
  taxAmount: number;
  cgstAmount: number;
  sgstAmount: number;
  igstAmount: number;
  roundOff: number;
  grandTotal: number;
  quotationStatusId: string;
  items: QuotationItemInput[];
}

/** Raw aggregates for GET /api/quotations/stats. */
export interface QuotationStatsRaw {
  total: number;
  totalQuotedValue: number;
  acceptedValue: number;
  newThisMonth: number;
  statusCounts: Map<string, number>;
}

@Service()
export class QuotationRepository {
  // -------------------------------------------------------------- list + stats

  async list(filter: QuotationListFilter): Promise<{ rows: Quotation[]; total: number }> {
    // Free-text search ORs four ILIKE columns, which find options cannot
    // express - only that path needs the query builder.
    if (filter.search || filter.productId) {
      return this.listWithSearch(filter);
    }

    const where: FindOptionsWhere<Quotation> = {
      organizationId: filter.organizationId,
      isDeleted: false,
    };
    if (filter.statusId) where.quotationStatusId = filter.statusId;
    if (filter.customerId) where.customerId = filter.customerId;
    if (filter.leadId) where.leadId = filter.leadId;
    if (filter.sourceId) where.leadSourceId = filter.sourceId;

    const quoteDate = this.quoteDateRange(filter);
    if (quoteDate) where.quoteDate = quoteDate;

    const order: FindOptionsOrder<Quotation> = {};
    order[SORT_FIELDS[filter.sortBy] ?? SORT_FIELDS.createdAt] =
      filter.sortOrder === 'asc' ? 'ASC' : 'DESC';

    const [rows, total] = await dbConfig.getRepository(Quotation).findAndCount({
      where,
      relations: QUOTATION_RELATIONS,
      order,
      skip: (filter.page - 1) * filter.limit,
      take: filter.limit,
    });

    return { rows, total };
  }

  /**
   * Search path (OR of four ILIKE columns) - a genuinely complex query, so it
   * uses the query builder. The status relation is left-joined so rows come
   * back as fully resolved as the findAndCount() path.
   */
  private async listWithSearch(
    filter: QuotationListFilter,
  ): Promise<{ rows: Quotation[]; total: number }> {
    const qb = dbConfig
      .getRepository(Quotation)
      .createQueryBuilder('q')
      .leftJoinAndSelect('q.quotationStatus', 'quotationStatus')
      .where('q.organizationId = :organizationId', { organizationId: filter.organizationId })
      .andWhere('q.isDeleted = false');

    if (filter.search) {
      qb.andWhere(
        `(
          q.code ILIKE :search
          OR q.customerName ILIKE :search
          OR q.customerPhone ILIKE :search
          OR q.referrerName ILIKE :search
        )`,
        { search: `%${filter.search}%` },
      );
    }

    if (filter.productId) {
      qb.andWhere(
        `EXISTS (
          SELECT 1 FROM quotation_items qi
          WHERE qi.organization_id = q.organization_id
            AND qi.quotation_id = q.quotation_id
            AND qi.product_id = :productId
        )`,
        { productId: filter.productId },
      );
    }

    if (filter.statusId) {
      qb.andWhere('q.quotationStatusId = :statusId', { statusId: filter.statusId });
    }
    if (filter.customerId) {
      qb.andWhere('q.customerId = :customerId', { customerId: filter.customerId });
    }
    if (filter.leadId) qb.andWhere('q.leadId = :leadId', { leadId: filter.leadId });
    if (filter.sourceId) {
      qb.andWhere('q.leadSourceId = :sourceId', { sourceId: filter.sourceId });
    }
    if (filter.quoteDateFrom !== undefined) {
      qb.andWhere('q.quoteDate >= :quoteDateFrom', { quoteDateFrom: filter.quoteDateFrom });
    }
    if (filter.quoteDateTo !== undefined) {
      qb.andWhere('q.quoteDate <= :quoteDateTo', { quoteDateTo: filter.quoteDateTo });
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

  /** Builds the quote_date range operator used by the find options path. */
  private quoteDateRange(filter: QuotationListFilter): FindOperator<number> | undefined {
    const from = filter.quoteDateFrom;
    const to = filter.quoteDateTo;
    if (from !== undefined && to !== undefined) return Between(from, to);
    if (from !== undefined) return MoreThanOrEqual(from);
    if (to !== undefined) return LessThanOrEqual(to);
    return undefined;
  }

  /** Raw counts for GET /api/quotations/stats (excludes soft-deleted rows). */
  async statsRaw(organizationId: string): Promise<QuotationStatsRaw> {
    const monthStart =
      Math.floor(Date.now() / (SECONDS_PER_DAY * 1000)) * SECONDS_PER_DAY - 29 * SECONDS_PER_DAY;

    const totals = (await dbConfig
      .getRepository(Quotation)
      .createQueryBuilder('q')
      .select('COUNT(*)', 'total')
      .addSelect('COALESCE(SUM(q.grandTotal), 0)', 'totalQuotedValue')
      .addSelect('COUNT(*) FILTER (WHERE q.createdDate >= :monthStart)', 'newThisMonth')
      .where('q.organizationId = :organizationId', { organizationId })
      .andWhere('q.isDeleted = false')
      .setParameters({ monthStart })
      .getRawOne()) as Record<string, string | number | null>;

    const accepted = (await dbConfig
      .getRepository(Quotation)
      .createQueryBuilder('q')
      .innerJoin(QuotationStatus, 'qs', 'qs.quotationStatusId = q.quotationStatusId')
      .select('COALESCE(SUM(q.grandTotal), 0)', 'acceptedValue')
      .where('q.organizationId = :organizationId', { organizationId })
      .andWhere('q.isDeleted = false')
      .andWhere('qs.code = :acceptedCode', { acceptedCode: ACCEPTED_STATUS_CODE })
      .getRawOne()) as Record<string, string | number | null>;

    const statusRows = (await dbConfig
      .getRepository(Quotation)
      .createQueryBuilder('q')
      .select('q.quotationStatusId', 'statusId')
      .addSelect('COUNT(*)', 'count')
      .where('q.organizationId = :organizationId', { organizationId })
      .andWhere('q.isDeleted = false')
      .groupBy('q.quotationStatusId')
      .getRawMany()) as Array<Record<string, string | number>>;

    const statusCounts = new Map<string, number>();
    for (const row of statusRows) {
      statusCounts.set(String(row.statusId), Number(row.count));
    }

    return {
      total: Number(totals?.total ?? 0),
      totalQuotedValue: Number(totals?.totalQuotedValue ?? 0),
      acceptedValue: Number(accepted?.acceptedValue ?? 0),
      newThisMonth: Number(totals?.newThisMonth ?? 0),
      statusCounts,
    };
  }

  /** Item counts per quotation for the list view (single grouped query). */
  async countItemsByQuotationIds(
    organizationId: string,
    quotationIds: string[],
  ): Promise<Map<string, number>> {
    if (quotationIds.length === 0) {
      return new Map();
    }

    const rows = (await dbConfig
      .getRepository(QuotationItem)
      .createQueryBuilder('qi')
      .select('qi.quotationId', 'quotationId')
      .addSelect('COUNT(*)', 'count')
      .where('qi.organizationId = :organizationId', { organizationId })
      .andWhere('qi.quotationId IN (:...quotationIds)', { quotationIds })
      .groupBy('qi.quotationId')
      .getRawMany()) as Array<Record<string, string | number>>;

    return new Map(rows.map((row) => [String(row.quotationId), Number(row.count)]));
  }

  // ------------------------------------------------------------------ lookups

  /** Existing quotation row with the status relation loaded (deleted rows included). */
  async findById(organizationId: string, quotationId: string): Promise<Quotation | null> {
    return dbConfig.getRepository(Quotation).findOne({
      where: { organizationId, quotationId },
      relations: QUOTATION_RELATIONS,
    });
  }

  /** Quotation lines ordered by line_no (used by the detail payload). */
  async findItems(quotationId: string): Promise<QuotationItem[]> {
    return dbConfig.getRepository(QuotationItem).find({
      where: { quotationId },
      order: { lineNo: 'ASC' },
    });
  }

  async findStatus(
    organizationId: string,
    quotationStatusId: string,
  ): Promise<QuotationStatus | null> {
    return dbConfig.getRepository(QuotationStatus).findOneBy({ organizationId, quotationStatusId });
  }

  /** Organization's default quotation status (used when create omits one). */
  async findDefaultStatus(organizationId: string): Promise<QuotationStatus | null> {
    return dbConfig.getRepository(QuotationStatus).findOne({
      where: { organizationId, isDefault: true, isActive: true },
      order: { displayOrder: 'ASC' },
    });
  }

  /** All active statuses for the stats byStatus list. */
  async findActiveStatuses(organizationId: string): Promise<QuotationStatus[]> {
    return dbConfig.getRepository(QuotationStatus).find({
      where: { organizationId, isActive: true },
      order: { displayOrder: 'ASC' },
    });
  }

  async ensureQuotationSharedStatus(
    organizationId: string,
    userId: string,
    now: number,
  ): Promise<QuotationStatus> {
    const repo = dbConfig.getRepository(QuotationStatus);
    const active = await repo.find({
      where: { organizationId, isActive: true },
      order: { displayOrder: 'ASC' },
    });
    const existing = active.find(
      (s) => s.name.trim().toLowerCase() === 'quotation shared' || s.code === 'QST_QUOTATION_SHARED',
    );
    if (existing) return existing;

    return repo.save(
      repo.create({
        organizationId,
        code: 'QST_QUOTATION_SHARED',
        name: 'Quotation Shared',
        description: 'Quotation shared with customer/lead',
        color: '#f59e0b',
        displayOrder: active.length + 1,
        isDefault: false,
        isActive: true,
        createdDate: now,
        updatedDate: now,
        createdBy: userId,
        updatedBy: userId,
      }),
    );
  }

  async findSource(organizationId: string, leadSourceId: string): Promise<LeadSource | null> {
    return dbConfig.getRepository(LeadSource).findOneBy({ organizationId, leadSourceId });
  }

  /** Lead sources for a batch of ids (used to resolve list/detail refs). */
  async findSources(
    organizationId: string,
    leadSourceIds: Array<string | null>,
  ): Promise<Map<string, LeadSource>> {
    const unique = [...new Set(leadSourceIds.filter((id): id is string => Boolean(id)))];
    if (unique.length === 0) {
      return new Map();
    }
    const rows = await dbConfig.getRepository(LeadSource).find({
      where: { organizationId, leadSourceId: In(unique) },
    });
    return new Map(rows.map((row) => [row.leadSourceId, row]));
  }

  async findReferral(organizationId: string, referralId: string): Promise<Referral | null> {
    return dbConfig
      .getRepository(Referral)
      .findOne({ where: { organizationId, referralId, isDeleted: false } });
  }

  async findReferrals(
    organizationId: string,
    referralIds: Array<string | null>,
  ): Promise<Map<string, Referral>> {
    const unique = [...new Set(referralIds.filter((id): id is string => Boolean(id)))];
    if (unique.length === 0) {
      return new Map();
    }
    const rows = await dbConfig.getRepository(Referral).find({
      where: { organizationId, referralId: In(unique) },
    });
    return new Map(rows.map((row) => [row.referralId, row]));
  }

  /** Customer referenced by the optional header customer_id. */
  async findCustomer(organizationId: string, customerId: string): Promise<Customer | null> {
    return dbConfig.getRepository(Customer).findOneBy({ organizationId, customerId });
  }

  /** Lead referenced by the optional header lead_id. */
  async findLead(organizationId: string, leadId: string): Promise<Lead | null> {
    return dbConfig.getRepository(Lead).findOneBy({ organizationId, leadId });
  }

  /** Catalog products referenced by the item lines (batched existence check). */
  async findProducts(organizationId: string, productIds: string[]): Promise<Product[]> {
    if (productIds.length === 0) {
      return [];
    }
    return dbConfig.getRepository(Product).find({
      where: { organizationId, productId: In(productIds) },
    });
  }

  /** Taxes master rows referenced by the item lines (batched existence check). */
  async findTaxes(organizationId: string, taxIds: string[]): Promise<Tax[]> {
    if (taxIds.length === 0) {
      return [];
    }
    return dbConfig.getRepository(Tax).find({
      where: { organizationId, taxId: In(taxIds) },
    });
  }

  // ------------------------------------------------------------------- writes

  /**
   * Creates the quotation plus its item lines in a single transaction. The
   * code (QT00001 style) is allocated from organization_code_sequences with a
   * row lock, exactly like the masters, leads and customers. line_no is
   * assigned here (1..N in payload order) - clients never send it.
   */
  async create(
    organizationId: string,
    userId: string,
    now: number,
    row: CreateQuotationRow,
  ): Promise<Quotation> {
    return dbConfig.transaction(async (manager) => {
      const code = await this.allocateNextQuotationCode(manager, organizationId, now);

      const quotation = await manager.getRepository(Quotation).save(
        manager.getRepository(Quotation).create({
          organizationId,
          code,
          customerId: row.customerId,
          customerName: row.customerName,
          customerPhone: row.customerPhone,
          address: row.address,
          sourceType: row.sourceType,
          leadSourceId: row.leadSourceId,
          referralId: row.referralId,
          referrerName: row.referrerName,
          referrerPhone: row.referrerPhone,
          leadId: row.leadId,
          quoteDate: row.quoteDate,
          validUntil: row.validUntil,
          gstOption: row.gstOption,
          extraDiscountType: row.extraDiscountType,
          extraDiscountValue: row.extraDiscountValue,
          grossMrp: row.grossMrp,
          itemDiscountAmount: row.itemDiscountAmount,
          overallDiscountAmount: row.overallDiscountAmount,
          netTaxableAmount: row.netTaxableAmount,
          taxAmount: row.taxAmount,
          cgstAmount: row.cgstAmount,
          sgstAmount: row.sgstAmount,
          igstAmount: row.igstAmount,
          roundOff: row.roundOff,
          grandTotal: row.grandTotal,
          quotationStatusId: row.quotationStatusId,
          isDeleted: false,
          createdDate: now,
          updatedDate: now,
          createdBy: userId,
          updatedBy: userId,
        }),
      );

      await manager.getRepository(QuotationItem).insert(
        row.items.map((item, index) => ({
          organizationId,
          quotationId: quotation.quotationId,
          lineNo: index + 1,
          ...this.toItemRow(item),
          createdDate: now,
          updatedDate: now,
        })),
      );

      await this.syncLeadOnQuotationCreate(
        manager,
        organizationId,
        userId,
        now,
        quotation,
        row,
      );

      return quotation;
    });
  }

  private async syncLeadOnQuotationCreate(
    manager: EntityManager,
    organizationId: string,
    userId: string,
    now: number,
    quotation: Quotation,
    row: CreateQuotationRow,
  ): Promise<void> {
    const leadStatuses = await manager.getRepository(LeadStatus).find({
      where: { organizationId, isActive: true },
      order: { isDefault: 'DESC', name: 'ASC' },
    });

    const statusById = new Map(leadStatuses.map((s) => [s.leadStatusId, s]));
    let quotationSharedStatus =
      leadStatuses.find(
        (s) => s.name.trim().toLowerCase() === 'quotation shared' || s.code === 'LST_QUOTATION_SHARED',
      ) ?? null;
    if (!quotationSharedStatus) {
      const statusRepo = manager.getRepository(LeadStatus);
      quotationSharedStatus = await statusRepo.save(
        statusRepo.create({
          organizationId,
          code: 'LST_QUOTATION_SHARED',
          name: 'Quotation Shared',
          description: 'Quotation has been shared with the lead',
          color: '#f59e0b',
          displayOrder: leadStatuses.length + 1,
          isDefault: false,
          isActive: true,
          createdDate: now,
          updatedDate: now,
          createdBy: userId,
          updatedBy: userId,
        }),
      );
      statusById.set(quotationSharedStatus.leadStatusId, quotationSharedStatus);
    }

    const leadRepo = manager.getRepository(Lead);
    const logRepo = manager.getRepository(LeadLog);
    const quoteAmountText = `₹${Number(quotation.grandTotal || 0).toLocaleString('en-IN')}`;
    const quoteMeta = {
      quotationId: quotation.quotationId,
      quotationCode: quotation.code,
      grandTotal: Number(quotation.grandTotal || 0),
      quoteDate: Number(quotation.quoteDate || 0),
    };

    let targetLead: Lead | null = null;
    if (row.leadId) {
      targetLead = await leadRepo.findOne({
        where: { organizationId, leadId: row.leadId, isDeleted: false },
      });
    } else if (row.customerPhone) {
      const candidates = await leadRepo.find({
        where: { organizationId, phone: row.customerPhone, isDeleted: false },
        order: { createdDate: 'DESC' },
      });
      targetLead =
        candidates.find((l) => {
          const stName = (statusById.get(l.leadStatusId)?.name || '').toLowerCase();
          return (
            !stName.includes('converted') &&
            !stName.includes('won') &&
            !stName.includes('lost') &&
            !stName.includes('not interested')
          );
        }) ?? null;
    }

    if (targetLead) {
      if (!quotation.leadId) {
        quotation.leadId = targetLead.leadId;
        await manager.getRepository(Quotation).update(
          { organizationId, quotationId: quotation.quotationId },
          { leadId: targetLead.leadId, updatedBy: userId },
        );
      }

      const prevStatusId = targetLead.leadStatusId;
      const prevStatusName = statusById.get(prevStatusId)?.name ?? 'Previous Status';
      if (prevStatusId !== quotationSharedStatus.leadStatusId) {
        await leadRepo.update(
          { organizationId, leadId: targetLead.leadId },
          { leadStatusId: quotationSharedStatus.leadStatusId, updatedBy: userId },
        );
        await logRepo.save(
          logRepo.create({
            organizationId,
            leadId: targetLead.leadId,
            logType: 'status_change',
            message: `Lead ${targetLead.code} status changed from ${prevStatusName} to ${quotationSharedStatus.name}`,
            metadata: {
              previousStatusId: prevStatusId,
              newStatusId: quotationSharedStatus.leadStatusId,
              quotationId: quotation.quotationId,
              quotationCode: quotation.code,
            },
            performedBy: userId,
            createdDate: now,
          }),
        );
      }

      await logRepo.save(
        logRepo.create({
          organizationId,
          leadId: targetLead.leadId,
          logType: 'quotation',
          message: `Quotation ${quotation.code} shared (${quoteAmountText})`,
          metadata: quoteMeta,
          performedBy: userId,
          createdDate: now,
        }),
      );
      return;
    }

    // Auto-create a new Lead when creating a quotation with no existing open lead
    const leadCode = await this.allocateNextLeadCode(manager, organizationId, now);
    const createdLead = await leadRepo.save(
      leadRepo.create({
        organizationId,
        code: leadCode,
        customerName: row.customerName,
        phone: row.customerPhone,
        email: null,
        address: row.address ?? '',
        sourceType: row.sourceType,
        leadSourceId: row.sourceType === 'referral' ? null : row.leadSourceId,
        referralId: row.sourceType === 'referral' ? row.referralId : null,
        referrerName: row.referrerName,
        referrerPhone: row.referrerPhone,
        leadStatusId: quotationSharedStatus.leadStatusId,
        lostReasonId: null,
        assignedTo: null,
        priorityId: null,
        catalogMrp: Number(row.grossMrp || 0),
        estimatedValue: Number(row.grandTotal || 0),
        initialNote: `Auto-created from Quotation ${quotation.code}`,
        nextFollowUpAt: null,
        convertedCustomerId: row.customerId ?? null,
        convertedAt: row.customerId ? now : null,
        origin: 'quotation',
        isDeleted: false,
        createdDate: now,
        updatedDate: now,
        createdBy: userId,
        updatedBy: userId,
      }),
    );

    const productItems = row.items.filter((it) => Boolean(it.productId));
    if (productItems.length > 0) {
      await manager.getRepository(LeadProduct).insert(
        productItems.map((it) => ({
          organizationId,
          leadId: createdLead.leadId,
          productId: it.productId as string,
          quantity: it.quantity,
          unitMrp: it.mrp,
          lineMrp: Number((it.mrp * it.quantity).toFixed(2)),
          createdDate: now,
          updatedDate: now,
        })),
      );
    }

    quotation.leadId = createdLead.leadId;
    await manager.getRepository(Quotation).update(
      { organizationId, quotationId: quotation.quotationId },
      { leadId: createdLead.leadId, updatedBy: userId },
    );

    await logRepo.save([
      logRepo.create({
        organizationId,
        leadId: createdLead.leadId,
        logType: 'system',
        message: `Lead ${createdLead.code} auto-created from Quotation ${quotation.code} (${quotationSharedStatus.name})`,
        metadata: quoteMeta,
        performedBy: userId,
        createdDate: now,
      }),
      logRepo.create({
        organizationId,
        leadId: createdLead.leadId,
        logType: 'quotation',
        message: `Quotation ${quotation.code} shared (${quoteAmountText})`,
        metadata: quoteMeta,
        performedBy: userId,
        createdDate: now,
      }),
    ]);
  }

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
        masterTable: 'leads',
        codePrefix: 'LD',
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
      .andWhere('s.masterTable = :masterTable', { masterTable: 'leads' })
      .getOneOrFail();

    const nextNumber = seq.lastNumber + 1;
    seq.lastNumber = nextNumber;
    seq.codePrefix = 'LD';
    seq.updatedDate = now;
    await manager.save(seq);

    return `LD${String(nextNumber).padStart(5, '0')}`;
  }

  /** Maps a validated item input onto quotation_items columns. */
  private toItemRow(item: QuotationItemInput) {
    return {
      productId: item.productId ?? null,
      productName: item.productName,
      hsn: item.hsn,
      taxId: item.taxId ?? null,
      quantity: item.quantity,
      mrp: item.mrp,
      discountType: item.discountType,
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
   * Applies a partial header patch and (optionally) replaces the whole item
   * set, in one transaction. updated_date is set by the DB trigger.
   */
  async update(
    organizationId: string,
    userId: string,
    now: number,
    quotationId: string,
    patch: Partial<Quotation>,
    items: QuotationItemInput[] | null,
  ): Promise<void> {
    await dbConfig.transaction(async (manager) => {
      await manager
        .getRepository(Quotation)
        .update({ organizationId, quotationId }, { ...patch, updatedBy: userId });

      if (items !== null) {
        await manager.getRepository(QuotationItem).delete({ organizationId, quotationId });

        await manager.getRepository(QuotationItem).insert(
          items.map((item, index) => ({
            organizationId,
            quotationId,
            lineNo: index + 1,
            ...this.toItemRow(item),
            createdDate: now,
            updatedDate: now,
          })),
        );
      }
    });
  }

  /** Changes the quotation status (free transitions; updated_date via trigger). */
  async updateStatus(
    organizationId: string,
    userId: string,
    quotationId: string,
    quotationStatusId: string,
  ): Promise<void> {
    await dbConfig
      .getRepository(Quotation)
      .update({ organizationId, quotationId }, { quotationStatusId, updatedBy: userId });
  }

  /**
   * Reserves the next org-scoped quotation code inside the caller's transaction
   * (row lock on organization_code_sequences).
   */
  private async allocateNextQuotationCode(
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
        masterTable: QUOTATION_TABLE,
        codePrefix: QUOTATION_CODE_PREFIX,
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
      .andWhere('s.masterTable = :masterTable', { masterTable: QUOTATION_TABLE })
      .getOneOrFail();

    const nextNumber = seq.lastNumber + 1;
    seq.lastNumber = nextNumber;
    seq.codePrefix = QUOTATION_CODE_PREFIX;
    seq.updatedDate = now;
    await manager.save(seq);

    return `${QUOTATION_CODE_PREFIX}${String(nextNumber).padStart(5, '0')}`;
  }
}
