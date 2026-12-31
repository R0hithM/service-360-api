import { Service } from 'typedi';
import { In, Repository } from 'typeorm';
import { dbConfig } from '../../config/db';
import { Customer } from '../../models/entities/customer';
import { CustomerProduct } from '../../models/entities/customer-product';
import { CustomerWarrantyService } from '../../models/entities/customer-warranty-service';
import { Product } from '../../models/entities/product';
import { StaffMember } from '../../models/entities/staff-member';
import { Warranty } from '../../models/entities/warranty';
import { unixSeconds } from '../../utils/unix-time';
import {
  ListOrganizationWarrantiesQuery,
  ListWarrantyHistoryQuery,
  OrganizationWarrantiesResponseDto,
  OrganizationWarrantiesSummaryDto,
  OrganizationWarrantyItemDto,
} from './customer-warranty.schema';

/**
 * Dynamically parses duration string (e.g. "1 year", "2 years", "6 months", "18 months") into months.
 * Fully data-driven; zero hardcoded business constants.
 */
export function parseDurationMonths(durationStr?: string | null): number {
  if (!durationStr) return 0;
  const s = durationStr.toLowerCase().trim();
  const yearMatch = s.match(/(\d+)\s*(?:year|yr)s?/i);
  if (yearMatch) return Number(yearMatch[1]) * 12;
  const monthMatch = s.match(/(\d+)\s*(?:month|mo)s?/i);
  if (monthMatch) return Number(monthMatch[1]);
  const numMatch = s.match(/\d+/);
  if (numMatch) {
    const n = Number(numMatch[0]);
    return n <= 10 ? n * 12 : n;
  }
  return 0;
}

@Service()
export class CustomerWarrantyRepository {
  private get repo(): Repository<CustomerWarrantyService> {
    return dbConfig.getRepository(CustomerWarrantyService);
  }

  private get cpRepo(): Repository<CustomerProduct> {
    return dbConfig.getRepository(CustomerProduct);
  }

  /**
   * Finds all customer products with calculated warranty details,
   * live service completion counts (e.g. 1/4), and their scheduled services.
   */
  async findWarrantiesByCustomer(
    organizationId: string,
    customerId: string,
    userId?: string | null
  ): Promise<{
    products: CustomerProduct[];
    servicesMap: Map<string, CustomerWarrantyService[]>;
    entitlementMap: Map<string, number>;
    completedCountMap: Map<string, number>;
  }> {
    const allProducts = await this.cpRepo.find({
      where: { organizationId, customerId, isDeleted: false },
      order: { createdDate: 'DESC' },
    });

    if (allProducts.length === 0) {
      return {
        products: [],
        servicesMap: new Map(),
        entitlementMap: new Map(),
        completedCountMap: new Map(),
      };
    }

    const productIds = allProducts.map((p) => p.customerProductId);

    // Fetch existing services for all customer products
    const existingServices = await this.repo.find({
      where: { organizationId, customerProductId: In(productIds), isDeleted: false },
      order: { sequenceNumber: 'ASC' },
    });

    const servicesMap = new Map<string, CustomerWarrantyService[]>();
    for (const s of existingServices) {
      const list = servicesMap.get(s.customerProductId) || [];
      list.push(s);
      servicesMap.set(s.customerProductId, list);
    }

    // Filter to ONLY products that legitimately have warranty coverage.
    // Products with no warranty (None, 0, or no warranty dates) are excluded from the Warranty API.
    const warrantyProducts = allProducts.filter((p) => {
      const tl = (p.warrantyTimeline || '').trim().toLowerCase();
      if (tl === 'none' || tl === 'no warranty' || tl === '0' || tl === '0 months') {
        return false;
      }
      if (!p.warrantyTimeline && !p.warrantyStartDate && !p.warrantyEndDate) {
        return false;
      }
      return true;
    });

    // Resolve declared included visits from master Warranty plans without generating scheduler cards
    const entitlementMap = new Map<string, number>();
    if (warrantyProducts.length > 0) {
      const wRepo = dbConfig.getRepository(Warranty);
      const allWarranties = await wRepo.find({
        where: { organizationId, isActive: true },
      });

      const masterProdIds = Array.from(
        new Set(warrantyProducts.map((p) => p.productId).filter((id): id is string => Boolean(id)))
      );
      const masterProds =
        masterProdIds.length > 0
          ? await dbConfig.getRepository(Product).find({
              where: { organizationId, productId: In(masterProdIds) },
            })
          : [];
      const masterProdMap = new Map(masterProds.map((mp) => [mp.productId, mp]));

      for (const cp of warrantyProducts) {
        let selectedWarranty: Warranty | null = null;
        if (cp.warrantyCode) {
          selectedWarranty =
            allWarranties.find(
              (w) => w.code === cp.warrantyCode || w.warrantyId === cp.warrantyCode
            ) || null;
        }
        if (!selectedWarranty && cp.warrantyTimeline) {
          const tl = cp.warrantyTimeline.trim().toLowerCase();
          selectedWarranty =
            allWarranties.find((w) => w.name && w.name.trim().toLowerCase() === tl) || null;
          if (!selectedWarranty) {
            selectedWarranty =
              allWarranties.find((w) => w.duration && w.duration.trim().toLowerCase() === tl) ||
              null;
          }
          if (!selectedWarranty) {
            selectedWarranty =
              allWarranties.find(
                (w) =>
                  w.name &&
                  (w.name.trim().toLowerCase().includes(tl) ||
                    tl.includes(w.name.trim().toLowerCase()))
              ) || null;
          }
        }
        if (!selectedWarranty && cp.productId) {
          const masterProd = masterProdMap.get(cp.productId);
          if (masterProd?.warrantyId) {
            selectedWarranty =
              allWarranties.find((w) => w.warrantyId === masterProd.warrantyId) || null;
          }
        }
        const visits = selectedWarranty ? Number(selectedWarranty.visits ?? 0) : 0;
        entitlementMap.set(cp.customerProductId, Number.isFinite(visits) && visits > 0 ? visits : 0);
      }
    }

    // Count completed/approved Warranty & Installation service requests per product
    const completedCountMap = new Map<string, number>();
    if (warrantyProducts.length > 0) {
      const wpIds = warrantyProducts.map((p) => p.customerProductId);
      const countRows = (await dbConfig.query(
        `
        SELECT customer_product_id AS "customerProductId", COUNT(*)::int AS "completedCount"
        FROM customer_service_requests
        WHERE organization_id = $1
          AND customer_id = $2
          AND customer_product_id = ANY($3::uuid[])
          AND is_deleted = FALSE
          AND status = 'Completed'
          AND COALESCE(approval_status, 'approved') = 'approved'
          AND (
            service_type = 'Warranty'
            OR LOWER(COALESCE(service_category, '')) LIKE '%warranty%'
          )
          AND LOWER(TRIM(COALESCE(service_category, ''))) NOT LIKE 'install%'
        GROUP BY customer_product_id
        `,
        [organizationId, customerId, wpIds],
      )) as Array<{ customerProductId: string; completedCount: number }>;
      for (const r of countRows) {
        completedCountMap.set(r.customerProductId, Number(r.completedCount) || 0);
      }
    }

    return { products: warrantyProducts, servicesMap, entitlementMap, completedCountMap };
  }

  /**
   * Retrieves all services under a specific customer product.
   */

  /**
   * Retrieves organization-wide warranty agreements report across all customers,
   * with live stat metrics (active, expiring, expired, total products), customer details,
   * live service completion ratios, and search / period filtering.
   */
  async findOrganizationWarranties(
    organizationId: string,
    filter: ListOrganizationWarrantiesQuery
  ): Promise<OrganizationWarrantiesResponseDto> {
    // 1. Fetch all customer products for this organization
    const allCp = await this.cpRepo.find({
      where: { organizationId, isDeleted: false },
      order: { createdDate: 'DESC' },
    });

    const totalRegisteredProducts = allCp.length;

    // 2. Filter to customer products with legitimate warranty coverage
    const warrantyProducts = allCp.filter((cp) => {
      const tl = (cp.warrantyTimeline || '').trim().toLowerCase();
      if (tl === 'none' || tl === 'no warranty' || tl === '0' || tl === '0 months') {
        return false;
      }
      if (!cp.warrantyTimeline && !cp.warrantyStartDate && !cp.warrantyEndDate) {
        return false;
      }
      return true;
    });

    // 3. Batch fetch customer profiles for all warranty products
    const customerIds = Array.from(new Set(warrantyProducts.map((p) => p.customerId)));
    const customers =
      customerIds.length > 0
        ? await dbConfig.getRepository(Customer).find({
            where: { organizationId, customerId: In(customerIds) },
          })
        : [];
    const customerMap = new Map(customers.map((c) => [c.customerId, c]));

    // 3b. Batch fetch product category names for linked catalog products
    const catalogProductIds = Array.from(
      new Set(
        warrantyProducts
          .map((p) => p.productId)
          .filter((id): id is string => Boolean(id)),
      ),
    );
    const productCategoryByProductId = new Map<string, string>();
    if (catalogProductIds.length > 0) {
      const catRows = (await dbConfig.query(
        `SELECT p.product_id AS "productId", pc.name AS "categoryName"
         FROM products p
         INNER JOIN product_categories pc ON pc.product_category_id = p.category_id
         WHERE p.organization_id = $1 AND p.product_id = ANY($2::uuid[])`,
        [organizationId, catalogProductIds],
      )) as Array<{ productId: string; categoryName: string | null }>;
      for (const r of catRows) {
        if (r.categoryName) productCategoryByProductId.set(r.productId, r.categoryName);
      }
    }

    // 4. Batch fetch service visits to calculate live completion ratios
    const cpIds = warrantyProducts.map((p) => p.customerProductId);
    const services =
      cpIds.length > 0
        ? await this.repo.find({
            where: { organizationId, customerProductId: In(cpIds), isDeleted: false },
            order: { sequenceNumber: 'ASC' },
          })
        : [];
    const servicesMap = new Map<string, CustomerWarrantyService[]>();
    for (const s of services) {
      const list = servicesMap.get(s.customerProductId) || [];
      list.push(s);
      servicesMap.set(s.customerProductId, list);
    }

    const todayStr = new Date().toISOString().slice(0, 10);
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    // 5. Transform each warranty product into an OrganizationWarrantyItemDto
    const allItems: OrganizationWarrantyItemDto[] = warrantyProducts.map((cp) => {
      const cust = customerMap.get(cp.customerId);
      const customerName = cust?.name || 'Unknown Customer';
      const customerPhone = cust?.phone || cust?.whatsapp || '—';
      const baseAddr = (cust?.address || '').trim();
      const baseAddrLower = baseAddr.toLowerCase();
      const extraParts = [cust?.addressArea, cust?.city]
        .map((p) => (p || '').trim())
        .filter((p) => p && !baseAddrLower.includes(p.toLowerCase()));
      const addressParts = [baseAddr, ...extraParts].filter(Boolean);
      const customerAddress = addressParts.length > 0 ? addressParts.join(', ') : '—';

      const startDate = cp.warrantyStartDate || cp.purchaseDate || todayStr;
      let endDate = cp.warrantyEndDate;
      if (!endDate) {
        const start = new Date(startDate);
        const addMonths = parseDurationMonths(cp.warrantyTimeline) || 12;
        start.setMonth(start.getMonth() + addMonths);
        endDate = !isNaN(start.getTime()) ? start.toISOString().slice(0, 10) : todayStr;
      }

      const dEnd = new Date(endDate);
      dEnd.setHours(0, 0, 0, 0);
      const diffMs = dEnd.getTime() - today.getTime();
      const daysRemaining = Math.ceil(diffMs / (1000 * 60 * 60 * 24));

      let status: 'Active' | 'Expiring' | 'Expired' = 'Active';
      if (daysRemaining <= 0) {
        status = 'Expired';
      } else if (daysRemaining <= 30) {
        status = 'Expiring';
      }

      const prodServices = servicesMap.get(cp.customerProductId) || [];
      const totalServices = prodServices.length;
      const completedServices = prodServices.filter((s) => s.status === 'Completed').length;
      const servicesRatio = `${completedServices}/${totalServices}`;

      const warrantyReference =
        cp.warrantyCode ||
        (cp.serialNumber ? `SN-${cp.serialNumber}` : `WRT-${cp.customerProductId.slice(0, 8).toUpperCase()}`);

      return {
        customerProductId: cp.customerProductId,
        warrantyReference,
        customerId: cp.customerId,
        customerName,
        customerPhone,
        customerEmail: cust?.email ?? null,
        customerAddress,
        productId: cp.productId ?? null,
        productName: cp.productName,
        productCategoryName: cp.productId ? (productCategoryByProductId.get(cp.productId) ?? null) : null,
        brand: cp.brand ?? null,
        modelName: cp.modelName ?? null,
        sku: cp.sku ?? null,
        serialNumber: cp.serialNumber ?? null,
        invoiceNumber: cp.invoiceNumber ?? null,
        purchaseDate: cp.purchaseDate ?? null,
        startDate,
        endDate,
        daysRemaining,
        status,
        warrantyPeriod: cp.warrantyTimeline || '1 Year',
        totalServices,
        completedServices,
        servicesRatio,
      };
    });

    // 5b. Include direct B2C sales-order product warranties that do NOT have a customer_products row
    // (e.g. non-install, non-service warranty products like P5 sold as Guest B2C without creating a customer profile).
    // B2B sales are excluded unless explicitly opted into customer_products.
    const directB2cWarrantyRows = (await dbConfig.query(
      `SELECT
         soi.sales_order_item_id AS "salesOrderItemId",
         so.sales_order_id AS "salesOrderId",
         so.code AS "invoiceNumber",
         so.customer_id AS "customerId",
         COALESCE(NULLIF(TRIM(so.customer_name), ''), 'Guest Customer') AS "customerName",
         COALESCE(NULLIF(TRIM(so.customer_phone), ''), '—') AS "customerPhone",
         so.order_date AS "orderDate",
         soi.product_id AS "productId",
         soi.item_name AS "productName",
         soi.sku,
         pc.name AS "productCategoryName",
         b.name AS "brand",
         p.warranty_months AS "warrantyMonths",
         w.code AS "warrantyCode",
         w.name AS "warrantyName",
         w.duration AS "warrantyDuration"
       FROM sales_order_items soi
       INNER JOIN sales_orders so
         ON so.sales_order_id = soi.sales_order_id
        AND so.organization_id = soi.organization_id
       INNER JOIN products p
         ON p.product_id = soi.product_id
        AND p.organization_id = soi.organization_id
       LEFT JOIN product_categories pc
         ON pc.product_category_id = p.category_id
       LEFT JOIN brands b
         ON b.brand_id = p.brand_id
       LEFT JOIN warranties w
         ON w.warranty_id = p.warranty_id
        AND w.organization_id = p.organization_id
       WHERE soi.organization_id = $1
         AND so.is_deleted = FALSE
         AND so.status = 'Completed'
         AND soi.item_type = 'product'
         AND COALESCE(so.customer_segment, 'B2C') = 'B2C'
         AND COALESCE(TRIM(so.customer_gstin), '') = ''
         AND (p.warranty_id IS NOT NULL OR COALESCE(p.warranty_months, 0) > 0)
         AND NOT EXISTS (
           SELECT 1
           FROM customer_products cp
           WHERE cp.organization_id = soi.organization_id
             AND cp.sales_order_item_id = soi.sales_order_item_id
             AND cp.is_deleted = FALSE
         )
       ORDER BY so.order_date DESC`,
      [organizationId],
    )) as Array<{
      salesOrderItemId: string;
      salesOrderId: string;
      invoiceNumber: string;
      customerId: string | null;
      customerName: string;
      customerPhone: string;
      orderDate: string | number;
      productId: string | null;
      productName: string;
      sku: string | null;
      productCategoryName: string | null;
      brand: string | null;
      warrantyMonths: number | string | null;
      warrantyCode: string | null;
      warrantyName: string | null;
      warrantyDuration: string | null;
    }>;

    for (const row of directB2cWarrantyRows) {
      const rawOrderSec = Number(row.orderDate || 0);
      const orderDateObj =
        rawOrderSec > 0
          ? new Date(rawOrderSec < 10000000000 ? rawOrderSec * 1000 : rawOrderSec)
          : new Date();
      const startDate = !isNaN(orderDateObj.getTime())
        ? orderDateObj.toISOString().slice(0, 10)
        : todayStr;

      const wm =
        row.warrantyMonths !== null && row.warrantyMonths !== undefined && Number(row.warrantyMonths) > 0
          ? Number(row.warrantyMonths)
          : parseDurationMonths(row.warrantyDuration || row.warrantyName) || 12;

      const endObj = new Date(startDate);
      endObj.setMonth(endObj.getMonth() + wm);
      const endDate = !isNaN(endObj.getTime()) ? endObj.toISOString().slice(0, 10) : todayStr;

      const dEnd = new Date(endDate);
      dEnd.setHours(0, 0, 0, 0);
      const daysRemaining = Math.ceil((dEnd.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
      let status: 'Active' | 'Expiring' | 'Expired' = 'Active';
      if (daysRemaining <= 0) status = 'Expired';
      else if (daysRemaining <= 30) status = 'Expiring';

      const warrantyPeriod =
        row.warrantyName ||
        row.warrantyDuration ||
        (wm % 12 === 0 ? `${wm / 12} Year${wm > 12 ? 's' : ''}` : `${wm} Months`);

      const warrantyReference =
        row.warrantyCode || `WRT-${row.salesOrderItemId.slice(0, 8).toUpperCase()}`;

      allItems.push({
        customerProductId: row.salesOrderItemId,
        warrantyReference,
        customerId: row.customerId || '',
        customerName: row.customerName || 'Guest Customer',
        customerPhone: row.customerPhone || '—',
        customerEmail: null,
        customerAddress: '—',
        productId: row.productId ?? null,
        productName: row.productName,
        productCategoryName: row.productCategoryName ?? null,
        brand: row.brand ?? null,
        modelName: row.productName,
        sku: row.sku ?? null,
        serialNumber: null,
        invoiceNumber: row.invoiceNumber,
        purchaseDate: startDate,
        startDate,
        endDate,
        daysRemaining,
        status,
        warrantyPeriod,
        totalServices: 0,
        completedServices: 0,
        servicesRatio: '0/0',
      });
    }

    // 6. Compute global summary metrics across ALL warranties (before view filters)
    const activeCount = allItems.filter((i) => i.status === 'Active').length;
    const expiringCount = allItems.filter((i) => i.status === 'Expiring').length;
    const expiredCount = allItems.filter((i) => i.status === 'Expired').length;
    const allCount = allItems.length;

    // 7. Apply filtering
    let filtered = allItems;

    // Filter by tab / status
    if (filter.status && filter.status.toLowerCase() !== 'all') {
      const st = filter.status.toLowerCase();
      filtered = filtered.filter((i) => i.status.toLowerCase() === st);
    }

    // Filter by period
    if (filter.period && filter.period !== 'all') {
      const p = filter.period.toLowerCase();
      if (p === 'today') {
        filtered = filtered.filter((i) => i.endDate === todayStr);
      } else if (p === 'week') {
        const startOfWeek = new Date(today);
        startOfWeek.setDate(today.getDate() - today.getDay());
        const endOfWeek = new Date(today);
        endOfWeek.setDate(today.getDate() + (6 - today.getDay()));
        filtered = filtered.filter((i) => {
          const d = new Date(i.endDate);
          return d >= startOfWeek && d <= endOfWeek;
        });
      } else if (p === 'past_month') {
        const pastMonth = new Date(today);
        pastMonth.setDate(today.getDate() - 30);
        filtered = filtered.filter((i) => {
          const d = new Date(i.endDate);
          return d >= pastMonth && d <= today;
        });
      } else if (p === 'next_month') {
        const nextMonth = new Date(today);
        nextMonth.setDate(today.getDate() + 30);
        filtered = filtered.filter((i) => {
          const d = new Date(i.endDate);
          return d >= today && d <= nextMonth;
        });
      } else if (p === 'custom' && filter.startDate && filter.endDate) {
        const dStart = new Date(filter.startDate);
        const dEnd = new Date(filter.endDate);
        dEnd.setHours(23, 59, 59, 999);
        filtered = filtered.filter((i) => {
          const d = new Date(i.endDate);
          return d >= dStart && d <= dEnd;
        });
      }
    }

    // Filter by search string
    if (filter.search && filter.search.trim()) {
      const q = filter.search.trim().toLowerCase();
      filtered = filtered.filter(
        (i) =>
          i.customerName.toLowerCase().includes(q) ||
          i.customerPhone.includes(q) ||
          i.productName.toLowerCase().includes(q) ||
          i.warrantyReference.toLowerCase().includes(q) ||
          (i.serialNumber && i.serialNumber.toLowerCase().includes(q)) ||
          (i.sku && i.sku.toLowerCase().includes(q))
      );
    }

    // 8. Apply pagination
    const page = Math.max(1, Number(filter.page) || 1);
    const limit = Math.max(1, Number(filter.limit) || 100);
    const startIndex = (page - 1) * limit;
    const paginatedItems = filtered.slice(startIndex, startIndex + limit);

    return {
      items: paginatedItems,
      summary: {
        activeCount,
        expiringCount,
        expiredCount,
        totalRegisteredProducts,
        allCount,
      },
      total: filtered.length,
      page,
      limit,
    };
  }

  async findServicesByProduct(
    organizationId: string,
    customerProductId: string
  ): Promise<CustomerWarrantyService[]> {
    return this.repo.find({
      where: { organizationId, customerProductId, isDeleted: false },
      order: { sequenceNumber: 'ASC' },
    });
  }

  /**
   * Retrieves a single service by ID.
   */
  async findById(organizationId: string, id: string): Promise<CustomerWarrantyService | null> {
    return this.repo.findOne({
      where: { organizationId, customerWarrantyServiceId: id, isDeleted: false },
    });
  }

  /**
   * Saves or updates a service entity.
   */
  async save(service: CustomerWarrantyService): Promise<CustomerWarrantyService> {
    return this.repo.save(service);
  }

  /**
   * Deletes all scheduled service visits for a customer product (used when warranty is set to None or being rescheduled).
   */
  async deleteServicesByProduct(organizationId: string, customerProductId: string): Promise<void> {
    await this.repo.delete({ organizationId, customerProductId });
  }

  /**
   * Finds consolidated warranty history records for a customer with optional filters.
   */
  async findHistoryByCustomer(
    organizationId: string,
    customerId: string,
    query: ListWarrantyHistoryQuery
  ): Promise<{ rows: CustomerWarrantyService[]; productMap: Map<string, CustomerProduct> }> {
    const qb = this.repo
      .createQueryBuilder('s')
      .where('s.organization_id = :organizationId', { organizationId })
      .andWhere('s.customer_id = :customerId', { customerId })
      .andWhere('s.is_deleted = false');

    if (query.customerProductId) {
      qb.andWhere('s.customer_product_id = :cpId', { cpId: query.customerProductId });
    }

    if (query.status && query.status !== 'All') {
      qb.andWhere('s.status = :status', { status: query.status });
    }

    if (query.search && query.search.trim()) {
      const term = `%${query.search.trim()}%`;
      qb.andWhere(
        '(s.service_number ILIKE :term OR s.technician_name ILIKE :term OR s.service_type ILIKE :term)',
        { term }
      );
    }

    qb.orderBy('s.scheduled_date', 'ASC').addOrderBy('s.sequence_number', 'ASC');

    const rows = await qb.getMany();

    // Map associated products for quick reference
    const productIds = Array.from(new Set(rows.map((r) => r.customerProductId)));
    const productMap = new Map<string, CustomerProduct>();
    if (productIds.length > 0) {
      const prods = await this.cpRepo.find({
        where: { organizationId, customerProductId: In(productIds) },
      });
      prods.forEach((p) => productMap.set(p.customerProductId, p));
    }

    return { rows, productMap };
  }

  /**
   * Automatic warranty scheduler card generation is disabled.
   * Next Service Date is set manually during installation/service approval.
   */
  async generateScheduleForProduct(
    _organizationId: string,
    _cp: CustomerProduct,
    _userId?: string | null
  ): Promise<CustomerWarrantyService[]> {
    return [];
  }

  /** @deprecated Legacy helper retained only for reference; no longer called. */
  private async _legacyGenerateScheduleForProduct(
    organizationId: string,
    cp: CustomerProduct,
    userId?: string | null
  ): Promise<CustomerWarrantyService[]> {
    const existing = await this.repo.count({
      where: { organizationId, customerProductId: cp.customerProductId, isDeleted: false },
    });
    if (existing > 0) return [];

    // CRITICAL: Products with explicit None / 0 warranty DO NOT have warranty visits
    const tlNorm = (cp.warrantyTimeline || '').trim().toLowerCase();
    if (tlNorm === 'none' || tlNorm === 'no warranty' || tlNorm === '0' || tlNorm === '0 months') {
      return [];
    }
    if (!cp.warrantyTimeline && !cp.warrantyStartDate && !cp.warrantyEndDate) {
      return [];
    }
    if (cp.productType === 'existing' && !cp.warrantyTimeline && !cp.warrantyStartDate) {
      return [];
    }

    let totalVisits = 0;
    let durationMonths = 0;

    // Load active master warranties for the organization
    const wRepo = dbConfig.getRepository(Warranty);
    const allWarranties = await wRepo.find({
      where: { organizationId, isActive: true },
    });

    let selectedWarranty: Warranty | null = null;

    // 1. Match by warrantyCode or warrantyId from customer product
    if (cp.warrantyCode) {
      selectedWarranty = allWarranties.find(
        (w) => w.code === cp.warrantyCode || w.warrantyId === cp.warrantyCode
      ) || null;
    }

    // 2. Match by warrantyTimeline exact name (e.g. "sai", "1 Year Standard44", etc.)
    if (!selectedWarranty && cp.warrantyTimeline) {
      const tl = cp.warrantyTimeline.trim().toLowerCase();
      selectedWarranty = allWarranties.find(
        (w) => w.name && w.name.trim().toLowerCase() === tl
      ) || null;
    }

    // 3. Match by warrantyTimeline against warranty duration (e.g. "1 year", "2 years")
    if (!selectedWarranty && cp.warrantyTimeline) {
      const tl = cp.warrantyTimeline.trim().toLowerCase();
      selectedWarranty = allWarranties.find(
        (w) => w.duration && w.duration.trim().toLowerCase() === tl
      ) || null;
    }

    // 4. Fuzzy / substring match by warrantyTimeline against warranty name
    if (!selectedWarranty && cp.warrantyTimeline) {
      const tl = cp.warrantyTimeline.trim().toLowerCase();
      selectedWarranty = allWarranties.find(
        (w) => w.name && (w.name.trim().toLowerCase().includes(tl) || tl.includes(w.name.trim().toLowerCase()))
      ) || null;
    }

    // 5. If no explicit customer selection, check master product catalog warranty
    if (!selectedWarranty && cp.productId) {
      const masterProd = await dbConfig.getRepository(Product).findOne({
        where: { organizationId, productId: cp.productId },
      });
      if (masterProd?.warrantyId) {
        selectedWarranty = allWarranties.find(
          (w) => w.warrantyId === masterProd.warrantyId
        ) || null;
      } else if (masterProd?.warrantyMonths && masterProd.warrantyMonths > 0) {
        durationMonths = masterProd.warrantyMonths;
        const defaultWarranty = allWarranties.find((w) => w.isDefault);
        totalVisits = defaultWarranty?.visits ? Number(defaultWarranty.visits) : 1;
      }
    }

    if (selectedWarranty) {
      // Use configured visits directly from master warranty record
      totalVisits = Number(selectedWarranty.visits ?? 0);
      durationMonths = parseDurationMonths(selectedWarranty.duration);
    } else if (cp.warrantyTimeline && durationMonths === 0) {
      // Fallback only if custom timeline was typed and not present in master warranties table:
      durationMonths = parseDurationMonths(cp.warrantyTimeline);
      const defaultWarranty = allWarranties.find((w) => w.isDefault);
      totalVisits = defaultWarranty?.visits ? Number(defaultWarranty.visits) : (durationMonths > 0 ? 1 : 0);
    }

    if (totalVisits <= 0 || durationMonths <= 0) {
      return [];
    }

    const startDateStr = cp.warrantyStartDate || cp.purchaseDate || new Date().toISOString().slice(0, 10);
    const start = new Date(startDateStr);
    const baseDate = !isNaN(start.getTime()) ? start : new Date();

    const intervalMonths = durationMonths / totalVisits;
    const now = unixSeconds();
    const rows: CustomerWarrantyService[] = [];

    // Service numbering based on customer product sequence or prefix
    const prodCodeIndex = cp.unitIndex || 1;
    const prefix = `WS-${String(prodCodeIndex).padStart(2, '0')}`;

    for (let seq = 1; seq <= totalVisits; seq++) {
      let schedDateStr = '';
      if (seq === 1 && cp.firstServiceDate) {
        schedDateStr = cp.firstServiceDate;
      } else {
        const d = new Date(baseDate);
        d.setMonth(baseDate.getMonth() + Math.round(intervalMonths * seq));
        schedDateStr = !isNaN(d.getTime()) ? d.toISOString().slice(0, 10) : new Date().toISOString().slice(0, 10);
      }

      const s = this.repo.create({
        organizationId,
        customerId: cp.customerId,
        customerProductId: cp.customerProductId,
        serviceNumber: `${prefix}-${String(seq).padStart(2, '0')}`,
        sequenceNumber: seq,
        serviceType: seq === 1 ? 'Installation & First Inspection' : 'General Service',
        coverage: 'Under Warranty',
        scheduledDate: schedDateStr,
        technicianId: null,
        technicianName: null,
        status: 'Upcoming',
        startedDate: null,
        completedDate: null,
        completedBy: null,
        completionNotes: null,
        cancellationReason: null,
        isDeleted: false,
        createdBy: userId ?? null,
        updatedBy: userId ?? null,
        createdDate: now,
        updatedDate: now,
      });

      rows.push(s);
    }

    if (rows.length === 0) return [];
    return this.repo.save(rows);
  }
}

