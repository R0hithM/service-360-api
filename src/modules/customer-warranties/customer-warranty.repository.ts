import { Service } from 'typedi';
import { In, Repository } from 'typeorm';
import { dbConfig } from '../../config/db';
import { CustomerProduct } from '../../models/entities/customer-product';
import { CustomerWarrantyService } from '../../models/entities/customer-warranty-service';
import { Product } from '../../models/entities/product';
import { StaffMember } from '../../models/entities/staff-member';
import { Warranty } from '../../models/entities/warranty';
import { unixSeconds } from '../../utils/unix-time';
import { ListWarrantyHistoryQuery } from './customer-warranty.schema';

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
  ): Promise<{ products: CustomerProduct[]; servicesMap: Map<string, CustomerWarrantyService[]> }> {
    const allProducts = await this.cpRepo.find({
      where: { organizationId, customerId, isDeleted: false },
      order: { createdDate: 'DESC' },
    });

    if (allProducts.length === 0) {
      return { products: [], servicesMap: new Map() };
    }

    const productIds = allProducts.map((p) => p.customerProductId);

    // Fetch existing services for all customer products
    let existingServices = await this.repo.find({
      where: { organizationId, customerProductId: In(productIds), isDeleted: false },
      order: { sequenceNumber: 'ASC' },
    });

    // Check which products need schedule generation
    const productsWithServices = new Set(existingServices.map((s) => s.customerProductId));

    for (const cp of allProducts) {
      if (!productsWithServices.has(cp.customerProductId)) {
        if (cp.productType === 'catalog' || cp.warrantyTimeline || cp.warrantyStartDate) {
          const generated = await this.generateScheduleForProduct(organizationId, cp, userId);
          if (generated.length > 0) {
            existingServices.push(...generated);
            productsWithServices.add(cp.customerProductId);
          }
        }
      }
    }

    const servicesMap = new Map<string, CustomerWarrantyService[]>();
    for (const s of existingServices) {
      const list = servicesMap.get(s.customerProductId) || [];
      list.push(s);
      servicesMap.set(s.customerProductId, list);
    }

    // Filter to ONLY products that legitimately have warranty coverage
    // Existing customer appliances with no warranty are excluded from the Warranty tab
    const warrantyProducts = allProducts.filter((p) => {
      const hasServices = servicesMap.has(p.customerProductId) && (servicesMap.get(p.customerProductId)?.length || 0) > 0;
      if (hasServices) return true;
      if (p.warrantyTimeline && p.warrantyTimeline.trim() && p.warrantyTimeline !== '—') return true;
      if (p.warrantyStartDate || p.warrantyEndDate) return true;
      return false;
    });

    return { products: warrantyProducts, servicesMap };
  }

  /**
   * Retrieves all services under a specific customer product.
   */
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
   * Idempotently generates service schedule cards for a customer product
   * based on warranty duration and visits configuration.
   */
  async generateScheduleForProduct(
    organizationId: string,
    cp: CustomerProduct,
    userId?: string | null
  ): Promise<CustomerWarrantyService[]> {
    const existing = await this.repo.count({
      where: { organizationId, customerProductId: cp.customerProductId, isDeleted: false },
    });
    if (existing > 0) return [];

    // CRITICAL: Existing customer appliances without explicit warranty DO NOT have warranty visits
    if (cp.productType === 'existing' && !cp.warrantyTimeline && !cp.warrantyStartDate) {
      return [];
    }

    let totalVisits = 0;
    let durationMonths = 0;

    // Check if master product has configured warranty visits
    if (cp.productId) {
      const masterProd = await dbConfig.getRepository(Product).findOne({
        where: { organizationId, productId: cp.productId },
      });
      if (masterProd?.warrantyId) {
        const masterWarranty = await dbConfig.getRepository(Warranty).findOne({
          where: { organizationId, warrantyId: masterProd.warrantyId },
        });
        if (masterWarranty?.visits && masterWarranty.visits > 0) {
          totalVisits = masterWarranty.visits;
        }
        if (masterWarranty?.duration) {
          const dLower = masterWarranty.duration.toLowerCase();
          if (dLower.includes('2 year') || dLower.includes('24 month')) durationMonths = 24;
          else if (dLower.includes('3 year') || dLower.includes('36 month')) durationMonths = 36;
          else if (dLower.includes('6 month')) durationMonths = 6;
          else if (dLower.includes('1 year') || dLower.includes('12 month')) durationMonths = 12;
        }
      } else if (masterProd?.warrantyMonths && masterProd.warrantyMonths > 0) {
        durationMonths = masterProd.warrantyMonths;
        totalVisits = Math.max(1, Math.round(durationMonths / 3)); // 1 service every 3 months
      }
    }

    // Parse warranty timeline string if available
    if (cp.warrantyTimeline) {
      const tl = cp.warrantyTimeline.toLowerCase();
      if (tl.includes('2 year') || tl.includes('24 month')) {
        durationMonths = 24;
        totalVisits = totalVisits || 6;
      } else if (tl.includes('3 year') || tl.includes('36 month')) {
        durationMonths = 36;
        totalVisits = totalVisits || 8;
      } else if (tl.includes('6 month')) {
        durationMonths = 6;
        totalVisits = totalVisits || 2;
      } else if (tl.includes('1 year') || tl.includes('12 month')) {
        durationMonths = 12;
        totalVisits = totalVisits || 4;
      }
    }

    // If no warranty was configured, do NOT generate any warranty services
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

