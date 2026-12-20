import { EntityManager, In } from 'typeorm';
import { Service } from 'typedi';
import { dbConfig } from '../../config/db';
import { InventoryTransaction } from '../../models/entities/inventory-transaction';
import { OrganizationCodeSequence } from '../../models/entities/organization-code-sequence';
import { Product } from '../../models/entities/product';
import { SparePart } from '../../models/entities/spare-part';
import { StockAdjustment } from '../../models/entities/stock-adjustment';
import { Brand, Unit } from '../../models/entities/simple-masters';
import { User } from '../../models/entities/user';
import {
  CreateStockAdjustmentInput,
  StockAdjustmentDto,
  StockAdjustmentListFilter,
} from './inventory.schema';

const STOCK_ADJUSTMENT_TABLE = 'stock_adjustments';
const STOCK_ADJUSTMENT_CODE_PREFIX = 'SA';

@Service()
export class InventoryRepository {
  /**
   * Creates a stock adjustment record and reduces inventory in a single ACID transaction.
   */
  async createAdjustment(
    organizationId: string,
    userId: string,
    now: number,
    input: CreateStockAdjustmentInput,
  ): Promise<StockAdjustmentDto> {
    return dbConfig.transaction(async (manager) => {
      const isSpare = input.itemType === 'spare_part' || input.itemType === 'spare';
      let itemName = '';
      let itemCode = '';
      let sku: string | null = null;
      let brand: string | null = null;
      let uom = 'PCS';
      let previousStock = 0;
      let newStock = 0;

      if (isSpare) {
        const spareRepo = manager.getRepository(SparePart);
        const spare = await spareRepo.findOne({
          where: { organizationId, sparePartId: input.itemId },
        });
        if (!spare) {
          throw new Error(`Spare part not found: ${input.itemId}`);
        }

        previousStock = spare.stock;
        if (spare.stock < input.damagedQuantity && !spare.negativeStockAllowed) {
          throw new Error(
            `Damaged quantity (${input.damagedQuantity}) exceeds available stock (${spare.stock})`,
          );
        }

        newStock = Math.max(0, spare.stock - input.damagedQuantity);
        spare.stock = newStock;
        spare.updatedDate = now;
        await spareRepo.save(spare);

        itemName = spare.name;
        itemCode = spare.code;
        sku = spare.sku ?? null;

        // Fetch brand and unit if set
        if (spare.brandId) {
          const b = await manager.getRepository(Brand).findOne({ where: { brandId: spare.brandId, organizationId } });
          if (b) brand = b.name;
        }
        if (spare.unitId) {
          const u = await manager.getRepository(Unit).findOne({ where: { unitId: spare.unitId, organizationId } });
          if (u) uom = u.name;
        }
      } else {
        const productRepo = manager.getRepository(Product);
        const product = await productRepo.findOne({
          where: { organizationId, productId: input.itemId },
        });
        if (!product) {
          throw new Error(`Product not found: ${input.itemId}`);
        }

        previousStock = product.stock;
        if (product.stock < input.damagedQuantity && !product.negativeStockAllowed) {
          throw new Error(
            `Damaged quantity (${input.damagedQuantity}) exceeds available stock (${product.stock})`,
          );
        }

        newStock = Math.max(0, product.stock - input.damagedQuantity);
        product.stock = newStock;
        product.updatedDate = now;
        await productRepo.save(product);

        itemName = product.name;
        itemCode = product.code;
        sku = product.sku ?? null;

        // Fetch brand and unit if set
        if (product.brandId) {
          const b = await manager.getRepository(Brand).findOne({ where: { brandId: product.brandId, organizationId } });
          if (b) brand = b.name;
        }
        if (product.unitId) {
          const u = await manager.getRepository(Unit).findOne({ where: { unitId: product.unitId, organizationId } });
          if (u) uom = u.name;
        }
      }

      // 1. Allocate next sequence code: SA-0001
      const adjustmentNumber = await this.allocateNextAdjustmentCode(manager, organizationId, now);

      // Fetch creator user details
      const user = await manager.getRepository(User).findOne({ where: { userId } });
      const adjustedBy = user?.fullName || user?.email || 'Admin';

      // 2. Create StockAdjustment
      const adjRepo = manager.getRepository(StockAdjustment);
      const adjustment = adjRepo.create({
        organizationId,
        adjustmentNumber,
        itemType: isSpare ? 'spare_part' : 'product',
        productId: isSpare ? null : input.itemId,
        sparePartId: isSpare ? input.itemId : null,
        adjustmentType: input.adjustmentType || 'DAMAGED',
        quantity: input.damagedQuantity,
        reason: input.reason.slice(0, 255),
        remarks: input.remarks ?? input.reason,
        attachmentUrl: input.attachmentUrl ?? null,
        previousOnHandQuantity: previousStock,
        newOnHandQuantity: newStock,
        previousAvailableQuantity: previousStock,
        newAvailableQuantity: newStock,
        previousDamagedQuantity: 0,
        newDamagedQuantity: input.damagedQuantity,
        status: 'COMPLETED',
        createdBy: userId,
        approvedBy: userId,
        createdDate: now,
        updatedDate: now,
      });
      const savedAdjustment = await adjRepo.save(adjustment);

      // 3. Log to inventory_transactions
      const txRepo = manager.getRepository(InventoryTransaction);
      await txRepo.insert({
        organizationId,
        productId: isSpare ? null : input.itemId,
        sparePartId: isSpare ? input.itemId : null,
        referenceId: savedAdjustment.stockAdjustmentId,
        referenceType: 'STOCK_ADJUSTMENT',
        transactionType: input.adjustmentType || 'DAMAGED',
        quantityIn: 0,
        quantityOut: input.damagedQuantity,
        previousBalance: previousStock,
        newBalance: newStock,
        remarks: input.remarks ?? input.reason,
        createdBy: userId,
        transactionDate: now,
      });

      return {
        stockAdjustmentId: savedAdjustment.stockAdjustmentId,
        adjustmentNumber: savedAdjustment.adjustmentNumber,
        organizationId: savedAdjustment.organizationId,
        itemType: savedAdjustment.itemType,
        itemId: input.itemId,
        productId: savedAdjustment.productId,
        sparePartId: savedAdjustment.sparePartId,
        itemName,
        itemCode,
        sku,
        brand,
        uom,
        adjustmentType: savedAdjustment.adjustmentType,
        quantity: savedAdjustment.quantity,
        reason: savedAdjustment.reason,
        remarks: savedAdjustment.remarks,
        attachmentUrl: savedAdjustment.attachmentUrl,
        previousOnHandQuantity: savedAdjustment.previousOnHandQuantity,
        newOnHandQuantity: savedAdjustment.newOnHandQuantity,
        previousAvailableQuantity: savedAdjustment.previousAvailableQuantity,
        newAvailableQuantity: savedAdjustment.newAvailableQuantity,
        previousDamagedQuantity: savedAdjustment.previousDamagedQuantity,
        newDamagedQuantity: savedAdjustment.newDamagedQuantity,
        status: savedAdjustment.status,
        adjustedBy,
        createdDate: savedAdjustment.createdDate,
        updatedDate: savedAdjustment.updatedDate,
        createdAt: new Date(savedAdjustment.createdDate * 1000).toISOString(),
      };
    });
  }

  /**
   * Returns a paginated list of adjustments for the tenant.
   */
  async list(filter: StockAdjustmentListFilter): Promise<{ rows: StockAdjustmentDto[]; total: number }> {
    const qb = dbConfig
      .getRepository(StockAdjustment)
      .createQueryBuilder('sa')
      .leftJoinAndSelect('sa.product', 'p')
      .leftJoinAndSelect('sa.sparePart', 'sp')
      .leftJoinAndSelect('sa.creator', 'u')
      .where('sa.organizationId = :organizationId', { organizationId: filter.organizationId });

    if (filter.itemId) {
      qb.andWhere('(sa.productId = :itemId OR sa.sparePartId = :itemId)', { itemId: filter.itemId });
    }
    if (filter.productId) {
      qb.andWhere('sa.productId = :productId', { productId: filter.productId });
    }
    if (filter.sparePartId) {
      qb.andWhere('sa.sparePartId = :sparePartId', { sparePartId: filter.sparePartId });
    }
    if (filter.itemType) {
      qb.andWhere('sa.itemType = :itemType', { itemType: filter.itemType });
    }
    if (filter.adjustmentType) {
      qb.andWhere('sa.adjustmentType = :adjustmentType', { adjustmentType: filter.adjustmentType });
    }
    if (filter.status) {
      qb.andWhere('sa.status = :status', { status: filter.status });
    }
    if (filter.fromDate) {
      qb.andWhere('sa.createdDate >= :fromDate', { fromDate: filter.fromDate });
    }
    if (filter.toDate) {
      qb.andWhere('sa.createdDate <= :toDate', { toDate: filter.toDate });
    }
    if (filter.search) {
      qb.andWhere(
        '(sa.adjustmentNumber ILIKE :search OR sa.reason ILIKE :search OR sa.remarks ILIKE :search OR p.name ILIKE :search OR sp.name ILIKE :search)',
        { search: `%${filter.search}%` },
      );
    }

    const sortCol =
      filter.sortBy === 'adjustmentNumber'
        ? 'sa.adjustmentNumber'
        : filter.sortBy === 'quantity'
        ? 'sa.quantity'
        : 'sa.createdDate';
    qb.orderBy(sortCol, filter.sortOrder.toUpperCase() as 'ASC' | 'DESC');

    const skip = (filter.page - 1) * filter.limit;
    qb.skip(skip).take(filter.limit);

    const [entities, total] = await qb.getManyAndCount();

    // Collect distinct brandIds and unitIds to batch-resolve names
    const brandIds = new Set<string>();
    const unitIds = new Set<string>();
    for (const e of entities) {
      const item = e.itemType === 'spare_part' ? e.sparePart : e.product;
      if (item?.brandId) brandIds.add(item.brandId);
      if (item?.unitId) unitIds.add(item.unitId);
    }

    const brandMap = new Map<string, string>();
    if (brandIds.size > 0) {
      const brands = await dbConfig.getRepository(Brand).find({ where: { brandId: In(Array.from(brandIds)) } });
      for (const b of brands) brandMap.set(b.brandId, b.name);
    }

    const unitMap = new Map<string, string>();
    if (unitIds.size > 0) {
      const units = await dbConfig.getRepository(Unit).find({ where: { unitId: In(Array.from(unitIds)) } });
      for (const u of units) unitMap.set(u.unitId, u.name);
    }

    const rows: StockAdjustmentDto[] = entities.map((e) => {
      const isSpare = e.itemType === 'spare_part';
      const item = isSpare ? e.sparePart : e.product;
      const itemId = (isSpare ? e.sparePartId : e.productId) || '';
      const adjustedByName = e.creator?.fullName || e.creator?.email || 'Admin';
      const brand = item?.brandId ? (brandMap.get(item.brandId) ?? null) : null;
      const uom = item?.unitId ? (unitMap.get(item.unitId) ?? 'PCS') : 'PCS';

      return {
        stockAdjustmentId: e.stockAdjustmentId,
        adjustmentNumber: e.adjustmentNumber,
        organizationId: e.organizationId,
        itemType: e.itemType,
        itemId,
        productId: e.productId,
        sparePartId: e.sparePartId,
        itemName: item?.name || '—',
        itemCode: item?.code || '—',
        sku: item?.sku ?? null,
        brand,
        uom,
        adjustmentType: e.adjustmentType,
        quantity: e.quantity,
        reason: e.reason,
        remarks: e.remarks,
        attachmentUrl: e.attachmentUrl,
        previousOnHandQuantity: e.previousOnHandQuantity,
        newOnHandQuantity: e.newOnHandQuantity,
        previousAvailableQuantity: e.previousAvailableQuantity,
        newAvailableQuantity: e.newAvailableQuantity,
        previousDamagedQuantity: e.previousDamagedQuantity,
        newDamagedQuantity: e.newDamagedQuantity,
        status: e.status,
        adjustedBy: adjustedByName,
        createdDate: e.createdDate,
        updatedDate: e.updatedDate,
        createdAt: new Date(e.createdDate * 1000).toISOString(),
      };
    });

    return { rows, total };
  }

  /**
   * Finds one adjustment by ID.
   */
  async getById(organizationId: string, id: string): Promise<StockAdjustmentDto | null> {
    const e = await dbConfig
      .getRepository(StockAdjustment)
      .createQueryBuilder('sa')
      .leftJoinAndSelect('sa.product', 'p')
      .leftJoinAndSelect('sa.sparePart', 'sp')
      .leftJoinAndSelect('sa.creator', 'u')
      .where('sa.organizationId = :organizationId', { organizationId })
      .andWhere('(sa.stockAdjustmentId = :id OR sa.adjustmentNumber = :id)', { id })
      .getOne();

    if (!e) return null;

    const isSpare = e.itemType === 'spare_part';
    const item = isSpare ? e.sparePart : e.product;
    const itemId = (isSpare ? e.sparePartId : e.productId) || '';
    const adjustedByName = e.creator?.fullName || e.creator?.email || 'Admin';

    let brand: string | null = null;
    let uom = 'PCS';
    if (item?.brandId) {
      const b = await dbConfig.getRepository(Brand).findOne({ where: { brandId: item.brandId, organizationId: e.organizationId } });
      if (b) brand = b.name;
    }
    if (item?.unitId) {
      const u = await dbConfig.getRepository(Unit).findOne({ where: { unitId: item.unitId, organizationId: e.organizationId } });
      if (u) uom = u.name;
    }

    return {
      stockAdjustmentId: e.stockAdjustmentId,
      adjustmentNumber: e.adjustmentNumber,
      organizationId: e.organizationId,
      itemType: e.itemType,
      itemId,
      productId: e.productId,
      sparePartId: e.sparePartId,
      itemName: item?.name || '—',
      itemCode: item?.code || '—',
      sku: item?.sku ?? null,
      brand,
      uom,
      adjustmentType: e.adjustmentType,
      quantity: e.quantity,
      reason: e.reason,
      remarks: e.remarks,
      attachmentUrl: e.attachmentUrl,
      previousOnHandQuantity: e.previousOnHandQuantity,
      newOnHandQuantity: e.newOnHandQuantity,
      previousAvailableQuantity: e.previousAvailableQuantity,
      newAvailableQuantity: e.newAvailableQuantity,
      previousDamagedQuantity: e.previousDamagedQuantity,
      newDamagedQuantity: e.newDamagedQuantity,
      status: e.status,
      adjustedBy: adjustedByName,
      createdDate: e.createdDate,
      updatedDate: e.updatedDate,
      createdAt: new Date(e.createdDate * 1000).toISOString(),
    };
  }

  /**
   * Generates the next sequential adjustment code (e.g. SA-0006).
   */
  private async allocateNextAdjustmentCode(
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
        masterTable: STOCK_ADJUSTMENT_TABLE,
        codePrefix: STOCK_ADJUSTMENT_CODE_PREFIX,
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
      .andWhere('s.masterTable = :masterTable', { masterTable: STOCK_ADJUSTMENT_TABLE })
      .getOneOrFail();

    const nextNumber = seq.lastNumber + 1;
    seq.lastNumber = nextNumber;
    seq.codePrefix = STOCK_ADJUSTMENT_CODE_PREFIX;
    seq.updatedDate = now;
    await manager.save(seq);

    return `${STOCK_ADJUSTMENT_CODE_PREFIX}-${String(nextNumber).padStart(4, '0')}`;
  }
}

