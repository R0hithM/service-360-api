import { EntityManager, Repository } from 'typeorm';
import { Service } from 'typedi';
import { dbConfig } from '../../config/db';
import { OrderRequest } from '../../models/entities/order-request';
import { OrganizationCodeSequence } from '../../models/entities/organization-code-sequence';
import { unixSeconds } from '../../utils/unix-time';
import {
  CreateOrderRequestInput,
  OrderRequestDto,
  OrderRequestListResult,
  ListOrderRequestsQuery,
  UpdateOrderRequestInput,
} from './order-request.schema';

const ORDER_REQUEST_TABLE = 'order_requests';
const ORDER_REQUEST_CODE_PREFIX = 'REQ';

function isUuid(val: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val.trim());
}

@Service()
export class OrderRequestRepository {
  private get repo(): Repository<OrderRequest> {
    return dbConfig.getRepository(OrderRequest);
  }

  /**
   * Creates a new Order Request (Procurement Requisition)
   */
  public async create(
    input: CreateOrderRequestInput,
    organizationId: string,
    userId?: string,
  ): Promise<OrderRequestDto> {
    const now = unixSeconds();

    return dbConfig.transaction(async (manager: EntityManager) => {
      // 1. Allocate next sequence number (e.g. REQ-2026-001)
      const requestNo = await this.allocateNextCode(manager, organizationId, now);

      // 2. Calculate summary totals
      const cleanItems = (input.items || []).map((it) => ({
        id: it.id || String(Date.now()),
        itemType: it.itemType || 'product',
        productId: it.productId || null,
        sparePartId: it.sparePartId || null,
        productName: String(it.productName || 'Item').trim(),
        sku: it.sku || null,
        hsn: it.hsn || null,
        qty: Math.max(1, Number(it.qty || 1)),
      }));

      const totalItems = cleanItems.length;
      const totalQuantity = cleanItems.reduce((acc, curr) => acc + curr.qty, 0);

      const entity = manager.getRepository(OrderRequest).create({
        organizationId,
        requestNo,
        code: requestNo,
        supplierId: input.supplierId || null,
        supplierName: input.supplierName,
        supplierType: input.supplierType || (input.supplierId ? 'Registered Supplier' : 'Guest'),
        supplierPhone: input.supplierPhone || null,
        guestPhone: input.guestPhone || null,
        orderDate: input.orderDate,
        expectedDeliveryDate: input.expectedDeliveryDate,
        items: cleanItems,
        totalItems,
        totalQuantity,
        notes: input.notes || null,
        status: 'Pending',
        convertedPurchaseOrderId: null,
        createdBy: userId || null,
        createdDate: now,
        updatedDate: now,
      });

      const saved = await manager.getRepository(OrderRequest).save(entity);
      return this.toDto(saved);
    });
  }

  /**
   * Lists order requests for an organization with filtering & pagination
   */
  public async list(
    query: ListOrderRequestsQuery,
    organizationId: string,
  ): Promise<OrderRequestListResult> {
    const qb = this.repo
      .createQueryBuilder('r')
      .leftJoinAndSelect('r.supplier', 'supplier')
      .leftJoinAndSelect('r.creator', 'creator')
      .where('r.organizationId = :organizationId', { organizationId });

    if (query.search) {
      qb.andWhere(
        '(r.requestNo ILIKE :search OR r.code ILIKE :search OR r.supplierName ILIKE :search OR r.notes ILIKE :search)',
        { search: `%${query.search}%` },
      );
    }

    if (query.status && query.status !== 'All') {
      qb.andWhere('r.status = :status', { status: query.status });
    }

    if (query.supplierId && query.supplierId !== 'All') {
      qb.andWhere('r.supplierId = :supplierId', { supplierId: query.supplierId });
    }

    const sortOrder = query.sortOrder === 'asc' ? 'ASC' : 'DESC';
    qb.orderBy('r.createdDate', sortOrder);

    const page = Math.max(1, query.page || 1);
    const limit = Math.max(1, Math.min(100, query.limit || 10));
    const skip = (page - 1) * limit;

    const [items, total] = await qb.skip(skip).take(limit).getManyAndCount();

    return {
      data: items.map((item) => this.toDto(item)),
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit) || 1,
    };
  }

  /**
   * Retrieves single order request by ID or Request Number
   */
  public async getById(id: string, organizationId: string): Promise<OrderRequestDto | null> {
    const qb = this.repo
      .createQueryBuilder('r')
      .leftJoinAndSelect('r.supplier', 'supplier')
      .leftJoinAndSelect('r.creator', 'creator')
      .where('r.organizationId = :organizationId', { organizationId });

    if (isUuid(id)) {
      qb.andWhere('r.orderRequestId = :id', { id });
    } else {
      qb.andWhere('(r.requestNo = :id OR r.code = :id)', { id });
    }

    const entity = await qb.getOne();
    return entity ? this.toDto(entity) : null;
  }

  /**
   * Updates an existing order request
   */
  public async update(
    id: string,
    input: UpdateOrderRequestInput,
    organizationId: string,
    _userId?: string,
  ): Promise<OrderRequestDto | null> {
    const existing = await this.getById(id, organizationId);
    if (!existing) return null;

    const now = unixSeconds();
    const updates: Partial<OrderRequest> = {
      updatedDate: now,
    };

    if (input.supplierId !== undefined) updates.supplierId = input.supplierId;
    if (input.supplierName !== undefined) updates.supplierName = input.supplierName;
    if (input.supplierType !== undefined) updates.supplierType = input.supplierType;
    if (input.supplierPhone !== undefined) updates.supplierPhone = input.supplierPhone;
    if (input.guestPhone !== undefined) updates.guestPhone = input.guestPhone;
    if (input.orderDate !== undefined) updates.orderDate = input.orderDate;
    if (input.expectedDeliveryDate !== undefined) updates.expectedDeliveryDate = input.expectedDeliveryDate;
    if (input.notes !== undefined) updates.notes = input.notes;
    if (input.status !== undefined) updates.status = input.status;
    if (input.convertedPurchaseOrderId !== undefined) updates.convertedPurchaseOrderId = input.convertedPurchaseOrderId;

    if (input.items && Array.isArray(input.items)) {
      const cleanItems = input.items.map((it) => ({
        id: it.id || String(Date.now()),
        itemType: it.itemType || 'product',
        productId: it.productId || null,
        sparePartId: it.sparePartId || null,
        productName: String(it.productName || 'Item').trim(),
        sku: it.sku || null,
        hsn: it.hsn || null,
        qty: Math.max(1, Number(it.qty || 1)),
      }));
      updates.items = cleanItems;
      updates.totalItems = cleanItems.length;
      updates.totalQuantity = cleanItems.reduce((acc, curr) => acc + curr.qty, 0);
    }

    await this.repo
      .createQueryBuilder()
      .update(OrderRequest)
      .set(updates)
      .where('organizationId = :organizationId', { organizationId })
      .andWhere('orderRequestId = :id', { id: existing.id })
      .execute();

    return this.getById(existing.id, organizationId);
  }

  /**
   * Marks an order request as Converted to PO
   */
  public async convertToPo(
    id: string,
    purchaseOrderId: string | null | undefined,
    organizationId: string,
  ): Promise<OrderRequestDto | null> {
    const existing = await this.getById(id, organizationId);
    if (!existing) return null;

    const now = unixSeconds();
    await this.repo
      .createQueryBuilder()
      .update(OrderRequest)
      .set({
        status: 'Converted to PO',
        convertedPurchaseOrderId: purchaseOrderId || null,
        updatedDate: now,
      })
      .where('organizationId = :organizationId', { organizationId })
      .andWhere('orderRequestId = :id', { id: existing.id })
      .execute();

    return this.getById(existing.id, organizationId);
  }

  /**
   * Deletes an order request
   */
  public async delete(id: string, organizationId: string): Promise<boolean> {
    const qb = this.repo
      .createQueryBuilder()
      .delete()
      .from(OrderRequest)
      .where('organizationId = :organizationId', { organizationId });

    if (isUuid(id)) {
      qb.andWhere('orderRequestId = :id', { id });
    } else {
      qb.andWhere('requestNo = :id', { id });
    }

    const res = await qb.execute();
    return (res.affected ?? 0) > 0;
  }

  /**
   * Order Request aggregate statistics
   */
  public async stats(organizationId: string): Promise<{ total: number; pending: number; convertedToPo: number }> {
    const total = await this.repo.count({ where: { organizationId } });
    const pending = await this.repo.count({ where: { organizationId, status: 'Pending' } });
    const convertedToPo = await this.repo.count({ where: { organizationId, status: 'Converted to PO' } });
    return { total, pending, convertedToPo };
  }

  private toDto(r: OrderRequest): OrderRequestDto {
    return {
      id: r.orderRequestId,
      requestNo: r.requestNo,
      code: r.code || r.requestNo,
      supplierId: r.supplierId,
      supplierName: r.supplierName,
      supplierType: r.supplierType || (r.supplierId ? 'Registered Supplier' : 'Guest'),
      supplierPhone: r.supplierPhone,
      guestPhone: r.guestPhone,
      orderDate: r.orderDate,
      expectedDeliveryDate: r.expectedDeliveryDate,
      items: r.items || [],
      totalItems: r.totalItems || (r.items ? r.items.length : 0),
      totalQuantity: r.totalQuantity || (r.items ? r.items.reduce((acc, it) => acc + (it.qty || 1), 0) : 0),
      notes: r.notes,
      status: r.status || 'Pending',
      convertedPurchaseOrderId: r.convertedPurchaseOrderId,
      createdBy: r.createdBy,
      createdDate: r.createdDate,
      updatedDate: r.updatedDate,
    };
  }

  private async allocateNextCode(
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
        masterTable: ORDER_REQUEST_TABLE,
        codePrefix: ORDER_REQUEST_CODE_PREFIX,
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
      .andWhere('s.masterTable = :masterTable', { masterTable: ORDER_REQUEST_TABLE })
      .getOneOrFail();

    const nextNumber = seq.lastNumber + 1;
    seq.lastNumber = nextNumber;
    seq.codePrefix = ORDER_REQUEST_CODE_PREFIX;
    seq.updatedDate = now;
    await manager.save(seq);

    const year = new Date().getFullYear();
    return `${ORDER_REQUEST_CODE_PREFIX}-${year}-${String(nextNumber).padStart(3, '0')}`;
  }
}
