import { Service } from 'typedi';
import { EntityManager, FindOptionsOrder, FindOptionsRelations, FindOptionsWhere } from 'typeorm';
import { dbConfig } from '../../config/db';
import { Customer } from '../../models/entities/customer';
import { Lead } from '../../models/entities/lead';
import { LeadSource } from '../../models/entities/lead-source';
import { Location } from '../../models/entities/location';
import { Referral } from '../../models/entities/referral';
import { CustomerCategory, CustomerTag, CustomerType } from '../../models/entities/simple-masters';
import { OrganizationCodeSequence } from '../../models/entities/organization-code-sequence';
import { CustomerListFilter, CustomerOptionOrderBy } from './customers.schema';

/** Customer codes (CUS00001 style) are allocated per organization. */
const CUSTOMER_CODE_PREFIX = 'CUS';
const CUSTOMER_TABLE = 'customers';
const SECONDS_PER_DAY = 86_400;

const SORT_COLUMNS: Record<string, string> = {
  createdAt: 'c.createdDate',
  name: 'c.name',
  code: 'c.code',
  totalSpent: 'c.totalSpent',
  customerSegment: 'c.customerSegment',
};

/** Master relations eager-loaded for every list row / detail response. */
const CUSTOMER_RELATIONS: FindOptionsRelations<Customer> = {
  customerType: true,
  customerCategory: true,
  customerTag: true,
  zone: true,
  customerSource: true,
  referral: true,
};

/** Entity property names accepted by find options order (no alias prefix). */
const SORT_FIELDS: Record<string, keyof Customer> = {
  createdAt: 'createdDate',
  name: 'name',
  code: 'code',
  totalSpent: 'totalSpent',
  customerSegment: 'customerSegment',
};

/** Fully-validated create payload handed to create(); nulls normalized. */
export interface CreateCustomerRow {
  name: string;
  phone: string;
  customerSegment: string | null;
  tradeName: string | null;
  contactPerson: string | null;
  designation: string | null;
  pan: string | null;
  email: string | null;
  whatsapp: string | null;
  gstin: string | null;
  dob: number | null;
  specialDay: string | null;
  specialDate: number | null;
  notes: string | null;
  customerTypeId: string | null;
  customerCategoryId: string | null;
  customerTagId: string | null;
  zoneId: string | null;
  mainArea: string | null;
  customerSourceId: string | null;
  customerSourceType: 'lead_source' | 'referral';
  referralId: string | null;
  houseNumber: string | null;
  buildingName: string | null;
  landmark: string | null;
  addressArea: string | null;
  pincode: string | null;
  city: string | null;
  mapLink: string | null;
  address: string | null;
  siteAddress: string | null;
  status: string;
  sourceLeadId: string | null;
  isGuest?: boolean;
}

/** Raw aggregates for GET /api/customers/stats. */
export interface CustomerStatsRaw {
  total: number;
  guestTotal: number;
  totalSpent: number;
  productsSold: number;
  newThisMonth: number;
  statusCounts: Map<string, number>;
  typeCounts: Array<{ id: string; name: string; count: number }>;
}

@Service()
export class CustomerRepository {
  // -------------------------------------------------------------- list + stats

  async list(filter: CustomerListFilter): Promise<{ rows: Customer[]; total: number }> {
    // Free-text search, product/product-category EXISTS filters, and guest
    // completed-service filtering require the query builder path so rows never
    // duplicate and counts stay exact.
    if (
      filter.search ||
      filter.productCategoryId ||
      filter.productId ||
      filter.serviceCategory ||
      filter.isGuest === true
    ) {
      return this.listWithSearch(filter);
    }

    const isGuest = filter.isGuest !== undefined ? filter.isGuest : false;
    const where: FindOptionsWhere<Customer> = {
      organizationId: filter.organizationId,
      isDeleted: false,
      isGuest,
    };
    if (filter.status) where.status = filter.status;
    if (filter.customerSegment) where.customerSegment = filter.customerSegment;
    if (filter.typeId) where.customerTypeId = filter.typeId;
    if (filter.categoryId) where.customerCategoryId = filter.categoryId;
    if (filter.tagId) where.customerTagId = filter.tagId;
    if (filter.zoneId) where.zoneId = filter.zoneId;
    if (filter.sourceId) where.customerSourceId = filter.sourceId;

    const order: FindOptionsOrder<Customer> = {};
    order[SORT_FIELDS[filter.sortBy] ?? SORT_FIELDS.createdAt] =
      filter.sortOrder === 'asc' ? 'ASC' : 'DESC';

    const [rows, total] = await dbConfig.getRepository(Customer).findAndCount({
      where,
      relations: CUSTOMER_RELATIONS,
      order,
      skip: (filter.page - 1) * filter.limit,
      take: filter.limit,
    });

    return { rows, total };
  }

  /**
   * Search path (OR of five ILIKE columns) - a genuinely complex query, so it
   * uses the query builder. The master relations are left-joined so rows come
   * back as fully resolved as the findAndCount() path.
   */
  private async listWithSearch(
    filter: CustomerListFilter,
  ): Promise<{ rows: Customer[]; total: number }> {
    const isGuest = filter.isGuest !== undefined ? filter.isGuest : false;
    const qb = dbConfig
      .getRepository(Customer)
      .createQueryBuilder('c')
      .leftJoinAndSelect('c.customerType', 'customerType')
      .leftJoinAndSelect('c.customerCategory', 'customerCategory')
      .leftJoinAndSelect('c.customerTag', 'customerTag')
      .leftJoinAndSelect('c.zone', 'zone')
      .leftJoinAndSelect('c.customerSource', 'customerSource')
      .where('c.organizationId = :organizationId', { organizationId: filter.organizationId })
      .andWhere('c.isDeleted = false')
      .andWhere('c.isGuest = :isGuest', { isGuest });

    if (isGuest) {
      qb.andWhere(
        `EXISTS (
          SELECT 1
          FROM customer_service_requests csr
          WHERE csr.organization_id = c.organization_id
            AND csr.customer_id = c.customer_id
            AND csr.is_deleted = FALSE
            AND csr.status = 'Completed'
        )`,
      );
    }

    if (filter.search) {
      qb.andWhere(
        `(
          c.name ILIKE :search
          OR c.phone ILIKE :search
          OR c.code ILIKE :search
          OR c.email ILIKE :search
          OR c.contactPerson ILIKE :search
        )`,
        { search: `%${filter.search}%` },
      );
    }

    if (filter.productCategoryId) {
      let categoryName: string | null = null;
      if (dbConfig.isInitialized) {
        const catRows = (await dbConfig
          .query(
            `SELECT name FROM product_categories
             WHERE organization_id = $1 AND product_category_id = $2
             LIMIT 1`,
            [filter.organizationId, filter.productCategoryId],
          )
          .catch(() => [])) as Array<{ name: string | null }>;
        categoryName = catRows[0]?.name?.trim() || null;
      }

      if (categoryName) {
        const escapedCategoryName = categoryName.replace(/[\\%_]/g, (ch) => `\\${ch}`);
        qb.andWhere(
          `(
            EXISTS (
              SELECT 1
              FROM customer_products cp
              LEFT JOIN products p ON p.product_id = cp.product_id
              WHERE cp.organization_id = c.organization_id
                AND cp.customer_id = c.customer_id
                AND cp.is_deleted = FALSE
                AND COALESCE(cp.category_id, p.category_id) = :productCategoryId
            )
            OR EXISTS (
              SELECT 1
              FROM customer_service_requests csr
              WHERE csr.organization_id = c.organization_id
                AND csr.customer_id = c.customer_id
                AND csr.is_deleted = FALSE
                AND csr.complaint_remarks ILIKE :productCategoryRemark ESCAPE '\\'
            )
            OR EXISTS (
              SELECT 1
              FROM complaints cmp
              WHERE cmp.organization_id = c.organization_id
                AND cmp.customer_id = c.customer_id
                AND cmp.is_deleted = FALSE
                AND cmp.remarks ILIKE :productCategoryRemark ESCAPE '\\'
            )
          )`,
          {
            productCategoryId: filter.productCategoryId,
            productCategoryRemark: `%Product Category: ${escapedCategoryName}%`,
          },
        );
      } else {
        qb.andWhere(
          `EXISTS (
            SELECT 1
            FROM customer_products cp
            LEFT JOIN products p ON p.product_id = cp.product_id
            WHERE cp.organization_id = c.organization_id
              AND cp.customer_id = c.customer_id
              AND cp.is_deleted = FALSE
              AND COALESCE(cp.category_id, p.category_id) = :productCategoryId
          )`,
          { productCategoryId: filter.productCategoryId },
        );
      }
    }

    if (filter.productId) {
      qb.andWhere(
        `EXISTS (
          SELECT 1
          FROM customer_products cp
          WHERE cp.organization_id = c.organization_id
            AND cp.customer_id = c.customer_id
            AND cp.is_deleted = FALSE
            AND cp.product_id = :productId
        )`,
        { productId: filter.productId },
      );
    }

    if (filter.serviceCategory) {
      qb.andWhere(
        `EXISTS (
          SELECT 1
          FROM customer_service_requests csr
          WHERE csr.organization_id = c.organization_id
            AND csr.customer_id = c.customer_id
            AND csr.is_deleted = FALSE
            AND csr.status = 'Completed'
            AND LOWER(TRIM(csr.service_category)) = LOWER(TRIM(:serviceCategory))
        )`,
        { serviceCategory: filter.serviceCategory },
      );
    }

    if (filter.status) qb.andWhere('c.status = :status', { status: filter.status });
    if (filter.customerSegment) {
      qb.andWhere('c.customerSegment = :customerSegment', {
        customerSegment: filter.customerSegment,
      });
    }
    if (filter.typeId) qb.andWhere('c.customerTypeId = :typeId', { typeId: filter.typeId });
    if (filter.categoryId) {
      qb.andWhere('c.customerCategoryId = :categoryId', { categoryId: filter.categoryId });
    }
    if (filter.tagId) qb.andWhere('c.customerTagId = :tagId', { tagId: filter.tagId });
    if (filter.zoneId) qb.andWhere('c.zoneId = :zoneId', { zoneId: filter.zoneId });
    if (filter.sourceId) {
      qb.andWhere('c.customerSourceId = :sourceId', { sourceId: filter.sourceId });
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

  /**
   * Lightweight dropdown query: Active, non-deleted customers only, selecting
   * just the option columns. Capped by `limit` since the table can be large -
   * callers narrow results with `search`.
   */
  async listOptions(
    organizationId: string,
    limit: number,
    search?: string,
    orderBy?: CustomerOptionOrderBy,
    isActive?: boolean,
    includeGuests?: boolean,
  ): Promise<Customer[]> {
    const qb = dbConfig
      .getRepository(Customer)
      .createQueryBuilder('c')
      .select(['c.customerId', 'c.code', 'c.name', 'c.phone', 'c.isGuest'])
      .where('c.organizationId = :organizationId', { organizationId })
      .andWhere('c.isDeleted = false');

    if (!includeGuests) {
      qb.andWhere('c.isGuest = false');
    }

    if (isActive !== undefined) {
      if (isActive) {
        qb.andWhere('c.status = :status', { status: 'Active' });
      } else {
        qb.andWhere('c.status != :status', { status: 'Active' });
      }
    } else {
      qb.andWhere('c.status = :status', { status: 'Active' });
    }

    if (search) {
      qb.andWhere('(c.name ILIKE :search OR c.code ILIKE :search OR c.phone ILIKE :search)', {
        search: `%${search}%`,
      });
    }

    if (orderBy === 'createdDate') {
      qb.orderBy('c.createdDate', 'DESC');
    } else {
      qb.orderBy('c.name', 'ASC').addOrderBy('c.code', 'ASC');
    }

    return qb.take(limit).getMany();
  }

  /** Raw counts for GET /api/customers/stats (excludes soft-deleted rows). */
  async statsRaw(organizationId: string): Promise<CustomerStatsRaw> {
    const monthStart =
      Math.floor(Date.now() / (SECONDS_PER_DAY * 1000)) * SECONDS_PER_DAY - 29 * SECONDS_PER_DAY;

    const totals = (await dbConfig
      .getRepository(Customer)
      .createQueryBuilder('c')
      .select('COUNT(*) FILTER (WHERE c.isGuest = false)', 'total')
      .addSelect(
        `COUNT(*) FILTER (WHERE c.isGuest = true AND EXISTS (
          SELECT 1 FROM customer_service_requests csr
          WHERE csr.organization_id = c.organization_id
            AND csr.customer_id = c.customer_id
            AND csr.is_deleted = FALSE
            AND csr.status = 'Completed'
        ))`,
        'guestTotal',
      )
      .addSelect('COALESCE(SUM(CASE WHEN c.isGuest = false THEN c.totalSpent ELSE 0 END), 0)', 'totalSpent')
      .addSelect('COALESCE(SUM(CASE WHEN c.isGuest = false THEN c.productsCount ELSE 0 END), 0)', 'productsSold')
      .addSelect('COUNT(*) FILTER (WHERE c.createdDate >= :monthStart AND c.isGuest = false)', 'newThisMonth')
      .where('c.organizationId = :organizationId', { organizationId })
      .andWhere('c.isDeleted = false')
      .setParameters({ monthStart })
      .getRawOne()) as Record<string, string | number | null>;

    const statusRows = (await dbConfig
      .getRepository(Customer)
      .createQueryBuilder('c')
      .select('c.status', 'status')
      .addSelect('COUNT(*)', 'count')
      .where('c.organizationId = :organizationId', { organizationId })
      .andWhere('c.isDeleted = false')
      .andWhere('c.isGuest = false')
      .groupBy('c.status')
      .getRawMany()) as Array<Record<string, string | number>>;

    const typeRows = (await dbConfig
      .getRepository(Customer)
      .createQueryBuilder('c')
      .innerJoin(CustomerType, 't', 't.customerTypeId = c.customerTypeId')
      .select('t.customerTypeId', 'id')
      .addSelect('t.name', 'name')
      .addSelect('t.displayOrder', 'displayOrder')
      .addSelect('COUNT(*)', 'count')
      .where('c.organizationId = :organizationId', { organizationId })
      .andWhere('c.isDeleted = false')
      .andWhere('c.isGuest = false')
      .groupBy('t.customerTypeId')
      .addGroupBy('t.name')
      .addGroupBy('t.displayOrder')
      .orderBy('t.displayOrder', 'ASC')
      .getRawMany()) as Array<Record<string, string | number>>;

    const statusCounts = new Map<string, number>();
    for (const row of statusRows) {
      statusCounts.set(String(row.status), Number(row.count));
    }

    return {
      total: Number(totals?.total ?? 0),
      guestTotal: Number(totals?.guestTotal ?? 0),
      totalSpent: Number(totals?.totalSpent ?? 0),
      productsSold: Number(totals?.productsSold ?? 0),
      newThisMonth: Number(totals?.newThisMonth ?? 0),
      statusCounts,
      typeCounts: typeRows.map((row) => ({
        id: String(row.id),
        name: String(row.name),
        count: Number(row.count),
      })),
    };
  }

  /** Converts a shadow guest customer to a regular registered customer */
  async convertGuestToRegular(organizationId: string, customerId: string): Promise<Customer | null> {
    const repo = dbConfig.getRepository(Customer);
    const customer = await repo.findOne({
      where: { customerId, organizationId, isDeleted: false },
      relations: CUSTOMER_RELATIONS,
    });
    if (!customer) return null;
    customer.isGuest = false;
    customer.updatedDate = Math.floor(Date.now() / 1000);
    return repo.save(customer);
  }

  // ------------------------------------------------------------------ lookups

  /** Existing customer row with master relations loaded (deleted rows included). */
  async findById(organizationId: string, customerId: string): Promise<Customer | null> {
    return dbConfig.getRepository(Customer).findOne({
      where: { organizationId, customerId },
      relations: CUSTOMER_RELATIONS,
    });
  }

  async findType(organizationId: string, customerTypeId: string): Promise<CustomerType | null> {
    return dbConfig.getRepository(CustomerType).findOneBy({ organizationId, customerTypeId });
  }

  async findCategory(
    organizationId: string,
    customerCategoryId: string,
  ): Promise<CustomerCategory | null> {
    return dbConfig
      .getRepository(CustomerCategory)
      .findOneBy({ organizationId, customerCategoryId });
  }

  async findTag(organizationId: string, customerTagId: string): Promise<CustomerTag | null> {
    return dbConfig.getRepository(CustomerTag).findOneBy({ organizationId, customerTagId });
  }

  async findZone(organizationId: string, zoneId: string): Promise<Location | null> {
    return dbConfig.getRepository(Location).findOneBy({ organizationId, locationId: zoneId });
  }

  async findSource(organizationId: string, customerSourceId: string): Promise<LeadSource | null> {
    return dbConfig
      .getRepository(LeadSource)
      .findOneBy({ organizationId, leadSourceId: customerSourceId });
  }

  async findReferral(organizationId: string, referralId: string): Promise<Referral | null> {
    return dbConfig
      .getRepository(Referral)
      .findOneBy({ organizationId, referralId, isDeleted: false });
  }

  /** Converting lead referenced by source_lead_id (any state, same tenant). */
  async findSourceLead(organizationId: string, leadId: string): Promise<Lead | null> {
    return dbConfig.getRepository(Lead).findOneBy({ organizationId, leadId });
  }

  /** Batch-resolves lead codes for a list of sourceLeadIds within the same tenant. */
  async findSourceLeadCodes(organizationId: string, leadIds: string[]): Promise<Map<string, string>> {
    const map = new Map<string, string>();
    const unique = Array.from(new Set(leadIds.filter(Boolean)));
    if (unique.length === 0) return map;

    const rows = (await dbConfig.query(
      `SELECT lead_id, code FROM leads WHERE organization_id = $1 AND lead_id = ANY($2::uuid[])`,
      [organizationId, unique],
    )) as Array<{ lead_id: string; code: string | null }>;

    for (const r of rows) {
      if (r.code) map.set(r.lead_id, r.code);
    }
    return map;
  }

  // ------------------------------------------------------------------- writes

  /**
   * Creates the customer in a single transaction. The code (CUS00001 style) is
   * allocated from organization_code_sequences with a row lock, exactly like
   * the masters and leads.
   */
  async create(
    organizationId: string,
    userId: string,
    now: number,
    row: CreateCustomerRow,
  ): Promise<Customer> {
    return dbConfig.transaction(async (manager) => {
      const code = await this.allocateNextCustomerCode(manager, organizationId, now);

      return manager.getRepository(Customer).save(
        manager.getRepository(Customer).create({
          organizationId,
          code,
          name: row.name,
          phone: row.phone,
          customerSegment: row.customerSegment ?? 'B2C',
          tradeName: row.tradeName,
          contactPerson: row.contactPerson,
          designation: row.designation,
          pan: row.pan,
          email: row.email,
          whatsapp: row.whatsapp,
          gstin: row.gstin,
          dob: row.dob,
          specialDay: row.specialDay,
          specialDate: row.specialDate,
          notes: row.notes,
          customerTypeId: row.customerTypeId,
          customerCategoryId: row.customerCategoryId,
          customerTagId: row.customerTagId,
          zoneId: row.zoneId,
          mainArea: row.mainArea,
          customerSourceId: row.customerSourceId,
          customerSourceType: row.customerSourceType,
          referralId: row.referralId,
          houseNumber: row.houseNumber,
          buildingName: row.buildingName,
          landmark: row.landmark,
          addressArea: row.addressArea,
          pincode: row.pincode,
          city: row.city,
          mapLink: row.mapLink,
          address: row.address,
          siteAddress: row.siteAddress,
          status: row.status,
          sourceLeadId: row.sourceLeadId,
          isGuest: Boolean(row.isGuest),
          totalSpent: 0,
          productsCount: 0,
          isDeleted: false,
          createdDate: now,
          updatedDate: now,
          createdBy: userId,
          updatedBy: userId,
        }),
      );
    });
  }

  /** Applies a partial profile patch (updated_date is set by the DB trigger). */
  async update(
    organizationId: string,
    userId: string,
    customerId: string,
    patch: Partial<Customer>,
  ): Promise<void> {
    await dbConfig
      .getRepository(Customer)
      .update({ organizationId, customerId }, { ...patch, updatedBy: userId });
  }

  /** Soft delete (sets is_deleted so list/detail endpoints hide the row). */
  async softDelete(organizationId: string, userId: string, customerId: string): Promise<void> {
    await dbConfig
      .getRepository(Customer)
      .update({ organizationId, customerId }, { isDeleted: true, updatedBy: userId });
  }

  /**
   * Reserves the next org-scoped customer code inside the caller's transaction
   * (row lock on organization_code_sequences).
   */
  private async allocateNextCustomerCode(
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
        masterTable: CUSTOMER_TABLE,
        codePrefix: CUSTOMER_CODE_PREFIX,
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
      .andWhere('s.masterTable = :masterTable', { masterTable: CUSTOMER_TABLE })
      .getOneOrFail();

    const nextNumber = seq.lastNumber + 1;
    seq.lastNumber = nextNumber;
    seq.codePrefix = CUSTOMER_CODE_PREFIX;
    seq.updatedDate = now;
    await manager.save(seq);

    return `${CUSTOMER_CODE_PREFIX}${String(nextNumber).padStart(5, '0')}`;
  }
}
