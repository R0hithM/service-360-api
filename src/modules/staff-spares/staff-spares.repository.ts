import { Service } from 'typedi';
import { EntityManager, In } from 'typeorm';
import { dbConfig } from '../../config/db';
import { StaffSparePart } from '../../models/entities/staff-spare-part';
import { StaffSpareTransfer } from '../../models/entities/staff-spare-transfer';
import { SparePart } from '../../models/entities/spare-part';
import { StaffMember } from '../../models/entities/staff-member';
import { CustomerServiceRequest } from '../../models/entities/customer-service-request';
import { InventoryTransaction } from '../../models/entities/inventory-transaction';
import { Unit } from '../../models/entities/simple-masters';
import {
  AssignBulkStaffSparesInput,
  AssignStaffSpareInput,
  ConsumeStaffSpareInput,
  DailyMovementResponseDto,
  DailyMovementRowDto,
  FieldStaffSpareDashboardDto,
  ReturnCondition,
  ReturnStaffSpareInput,
  StaffSpareTransferDto,
  StaffTrunkItemDto,
  TransferHistoryFilter,
} from './staff-spares.schema';

const IST_OFFSET_SEC = 19800; // +05:30

function toUnixSec(raw: unknown): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return n > 10_000_000_000 ? Math.floor(n / 1000) : Math.floor(n);
}

function getTodayIstIso(nowSec: number): string {
  return new Date((nowSec + IST_OFFSET_SEC) * 1000).toISOString().slice(0, 10);
}

function getIstDayBoundsSec(isoDate: string): { startSec: number; endSec: number } {
  const safe = /^\d{4}-\d{2}-\d{2}$/.test(isoDate)
    ? isoDate
    : getTodayIstIso(Math.floor(Date.now() / 1000));
  const startSec = Math.floor(new Date(`${safe}T00:00:00+05:30`).getTime() / 1000);
  return { startSec, endSec: startSec + 86399 };
}

@Service()
export class StaffSparesRepository {
  /**
   * Helper to format trunk rows and resolve unit names without relying on non-existent relations.
   */
  private async formatTrunkRows(
    organizationId: string,
    rows: StaffSparePart[],
    manager?: EntityManager,
  ): Promise<StaffTrunkItemDto[]> {
    const unitIds = [...new Set(rows.map((r) => r.sparePart?.unitId).filter(Boolean))] as string[];
    const unitMap = new Map<string, string>();
    if (unitIds.length > 0) {
      const repo = manager ? manager.getRepository(Unit) : dbConfig.getRepository(Unit);
      const units = await repo.find({
        where: { organizationId, unitId: In(unitIds) },
        select: { unitId: true, name: true },
      });
      units.forEach((u) => unitMap.set(u.unitId, u.name));
    }

    return rows.map((r) => {
      const spare = r.sparePart!;
      return {
        staffSparePartId: r.staffSparePartId,
        staffMemberId: r.staffMemberId,
        sparePartId: r.sparePartId,
        name: spare?.name ?? '',
        sku: spare?.sku || spare?.code || '',
        code: spare?.code ?? '',
        quantity: r.quantity,
        uom: (spare?.unitId && unitMap.get(spare.unitId)) || 'PCS',
        sellPrice: Number(spare?.sellPrice) || 0,
        cost: Number(spare?.cost) || 0,
        storeStock: Number(spare?.stock) || 0,
        negativeStockAllowed: Boolean(spare?.negativeStockAllowed),
        isSparePart: true,
        updatedDate: r.updatedDate,
      };
    });
  }

  private async loadTrunkRows(
    organizationId: string,
    staffMemberId: string,
    manager?: EntityManager,
  ): Promise<StaffTrunkItemDto[]> {
    const sspRepo = manager
      ? manager.getRepository(StaffSparePart)
      : dbConfig.getRepository(StaffSparePart);
    const rows = await sspRepo
      .createQueryBuilder('ssp')
      .innerJoinAndSelect('ssp.sparePart', 'spare')
      .where('ssp.organizationId = :organizationId', { organizationId })
      .andWhere('ssp.staffMemberId = :staffMemberId', { staffMemberId })
      .andWhere('ssp.quantity > 0')
      .orderBy('ssp.updatedDate', 'DESC')
      .getMany();

    return this.formatTrunkRows(organizationId, rows, manager);
  }

  private async requireActiveStaff(
    manager: EntityManager,
    organizationId: string,
    staffMemberId: string,
  ): Promise<StaffMember> {
    const staffRepo = manager.getRepository(StaffMember);
    const staff = await staffRepo.findOne({
      where: { organizationId, staffMemberId, isDeleted: false },
    });
    if (!staff) {
      throw new Error(`Staff member not found or inactive: ${staffMemberId}`);
    }
    if (!staff.isActive) {
      throw new Error(`Staff member is inactive: ${staff.name}`);
    }
    return staff;
  }

  private async isDuplicateIdempotencyKey(
    manager: EntityManager,
    organizationId: string,
    idempotencyKey?: string | null,
  ): Promise<boolean> {
    if (!idempotencyKey) return false;
    const existing = await manager.getRepository(StaffSpareTransfer).findOne({
      where: { organizationId, idempotencyKey },
      select: { transferId: true },
    });
    return Boolean(existing);
  }

  private async applyIssueInTx(
    manager: EntityManager,
    organizationId: string,
    staff: StaffMember,
    sparePartId: string,
    quantity: number,
    notes: string | null | undefined,
    idempotencyKey: string | null | undefined,
    userId: string | null | undefined,
    now: number,
  ): Promise<void> {
    const spareRepo = manager.getRepository(SparePart);
    const spare = await spareRepo.findOne({
      where: { organizationId, sparePartId },
      lock: { mode: 'pessimistic_write' },
    });
    if (!spare) {
      throw new Error(`Spare part not found: ${sparePartId}`);
    }

    if (spare.stock < quantity && !spare.negativeStockAllowed) {
      throw new Error(
        `Requested quantity (${quantity}) exceeds available store balance (${spare.stock}) for "${spare.name}".`,
      );
    }

    const sourceStoreBefore = spare.stock;
    const newStoreStock = Math.max(0, spare.stock - quantity);
    spare.stock = newStoreStock;
    spare.updatedDate = now;
    spare.updatedBy = userId || null;
    await spareRepo.save(spare);

    const sspRepo = manager.getRepository(StaffSparePart);
    let ssp = await sspRepo.findOne({
      where: {
        organizationId,
        staffMemberId: staff.staffMemberId,
        sparePartId,
      },
      lock: { mode: 'pessimistic_write' },
    });

    let targetBalance = quantity;
    if (ssp) {
      ssp.quantity += quantity;
      ssp.updatedDate = now;
      ssp.updatedBy = userId || null;
      await sspRepo.save(ssp);
      targetBalance = ssp.quantity;
    } else {
      ssp = sspRepo.create({
        organizationId,
        staffMemberId: staff.staffMemberId,
        sparePartId,
        quantity,
        createdDate: now,
        updatedDate: now,
        createdBy: userId || null,
        updatedBy: userId || null,
      });
      await sspRepo.save(ssp);
    }

    const transferRepo = manager.getRepository(StaffSpareTransfer);
    await transferRepo.save(
      transferRepo.create({
        organizationId,
        staffMemberId: staff.staffMemberId,
        sparePartId,
        transferType: 'ISSUE',
        quantity,
        sourceBalance: sourceStoreBefore,
        targetBalance,
        condition: null,
        idempotencyKey: idempotencyKey || null,
        notes: notes || `Assigned to ${staff.name}'s handheld trunk`,
        transferDate: now,
        createdBy: userId || null,
      }),
    );

    const invTxRepo = manager.getRepository(InventoryTransaction);
    await invTxRepo.save(
      invTxRepo.create({
        organizationId,
        sparePartId,
        referenceId: ssp.staffSparePartId,
        referenceType: 'staff_trunk_transfer',
        transactionType: 'TRUNK_ISSUE',
        quantityIn: 0,
        quantityOut: quantity,
        previousBalance: sourceStoreBefore,
        newBalance: newStoreStock,
        remarks: notes || `Stock transferred to technician trunk (${staff.name})`,
        createdBy: userId || null,
        transactionDate: now,
      }),
    );
  }

  private async applyReturnInTx(
    manager: EntityManager,
    organizationId: string,
    staff: StaffMember,
    sparePartId: string,
    quantity: number,
    condition: ReturnCondition,
    notes: string | null | undefined,
    idempotencyKey: string | null | undefined,
    userId: string | null | undefined,
    now: number,
  ): Promise<void> {
    const sspRepo = manager.getRepository(StaffSparePart);
    const ssp = await sspRepo.findOne({
      where: {
        organizationId,
        staffMemberId: staff.staffMemberId,
        sparePartId,
      },
      lock: { mode: 'pessimistic_write' },
    });

    if (!ssp || ssp.quantity < quantity) {
      throw new Error(
        `Cannot return ${quantity} unit(s). Technician currently holds only ${ssp?.quantity ?? 0} unit(s).`,
      );
    }

    const spareRepo = manager.getRepository(SparePart);
    const spare = await spareRepo.findOne({
      where: { organizationId, sparePartId },
      lock: { mode: 'pessimistic_write' },
    });
    if (!spare) {
      throw new Error(`Spare part not found: ${sparePartId}`);
    }

    const isRestockable = condition === 'Good';
    const sourceStoreBefore = spare.stock;
    const newStoreStock = isRestockable ? spare.stock + quantity : spare.stock;

    if (isRestockable) {
      spare.stock = newStoreStock;
      spare.updatedDate = now;
      spare.updatedBy = userId || null;
      await spareRepo.save(spare);
    }

    ssp.quantity -= quantity;
    ssp.updatedDate = now;
    ssp.updatedBy = userId || null;
    await sspRepo.save(ssp);
    const targetBalance = ssp.quantity;

    const txType =
      condition === 'Good'
        ? 'TRUNK_RETURN'
        : condition === 'Damaged'
          ? 'TRUNK_RETURN_DAMAGED'
          : condition === 'Defective'
            ? 'TRUNK_RETURN_DEFECTIVE'
            : 'TRUNK_RETURN_SCRAP';

    const defaultNote = isRestockable
      ? `Returned from ${staff.name}'s handheld trunk to store (Good)`
      : `Returned from ${staff.name}'s handheld trunk (${condition} - excluded from sellable stock)`;

    const transferRepo = manager.getRepository(StaffSpareTransfer);
    await transferRepo.save(
      transferRepo.create({
        organizationId,
        staffMemberId: staff.staffMemberId,
        sparePartId,
        transferType: 'RETURN',
        quantity,
        sourceBalance: sourceStoreBefore,
        targetBalance,
        condition,
        idempotencyKey: idempotencyKey || null,
        notes: notes || defaultNote,
        transferDate: now,
        createdBy: userId || null,
      }),
    );

    const invTxRepo = manager.getRepository(InventoryTransaction);
    await invTxRepo.save(
      invTxRepo.create({
        organizationId,
        sparePartId,
        referenceId: ssp.staffSparePartId,
        referenceType: 'staff_trunk_transfer',
        transactionType: txType,
        quantityIn: isRestockable ? quantity : 0,
        quantityOut: 0,
        previousBalance: sourceStoreBefore,
        newBalance: newStoreStock,
        remarks: notes || defaultNote,
        createdBy: userId || null,
        transactionDate: now,
      }),
    );
  }

  /**
   * Retrieves all spare parts currently held in a staff member's handheld trunk.
   */
  async getStaffTrunk(
    staffMemberId: string,
    organizationId: string,
  ): Promise<StaffTrunkItemDto[]> {
    return this.loadTrunkRows(organizationId, staffMemberId);
  }

  /**
   * Assigns a single spare part to a technician's trunk in an atomic ACID transaction.
   */
  async assignSparePart(
    input: AssignStaffSpareInput,
    organizationId: string,
    userId: string | null | undefined,
    now: number,
  ): Promise<StaffTrunkItemDto[]> {
    return dbConfig.transaction(async (manager) => {
      const staff = await this.requireActiveStaff(manager, organizationId, input.staffMemberId);
      if (await this.isDuplicateIdempotencyKey(manager, organizationId, input.idempotencyKey)) {
        return this.loadTrunkRows(organizationId, input.staffMemberId, manager);
      }

      await this.applyIssueInTx(
        manager,
        organizationId,
        staff,
        input.sparePartId,
        input.quantity,
        input.notes,
        input.idempotencyKey,
        userId,
        now,
      );

      return this.loadTrunkRows(organizationId, input.staffMemberId, manager);
    });
  }

  /**
   * Assigns one or multiple spare parts in a single atomic transaction.
   */
  async assignBulkSpareParts(
    input: AssignBulkStaffSparesInput,
    organizationId: string,
    userId: string | null | undefined,
    now: number,
  ): Promise<StaffTrunkItemDto[]> {
    return dbConfig.transaction(async (manager) => {
      const staff = await this.requireActiveStaff(manager, organizationId, input.staffMemberId);
      if (await this.isDuplicateIdempotencyKey(manager, organizationId, input.idempotencyKey)) {
        return this.loadTrunkRows(organizationId, input.staffMemberId, manager);
      }

      // Aggregate duplicate sparePartIds in the same request so stock validation is exact
      const merged = new Map<string, number>();
      for (const item of input.items) {
        merged.set(item.sparePartId, (merged.get(item.sparePartId) ?? 0) + item.quantity);
      }

      let idx = 0;
      for (const [sparePartId, quantity] of merged.entries()) {
        const key = input.idempotencyKey
          ? idx === 0
            ? input.idempotencyKey
            : `${input.idempotencyKey}:${idx}`
          : null;
        idx += 1;
        await this.applyIssueInTx(
          manager,
          organizationId,
          staff,
          sparePartId,
          quantity,
          input.notes,
          key,
          userId,
          now,
        );
      }

      return this.loadTrunkRows(organizationId, input.staffMemberId, manager);
    });
  }

  /**
   * Returns unused spare parts from a technician's trunk back to main store inventory.
   * Only 'Good' condition returns restock sellable org inventory.
   */
  async returnSparePart(
    input: ReturnStaffSpareInput,
    organizationId: string,
    userId: string | null | undefined,
    now: number,
  ): Promise<StaffTrunkItemDto[]> {
    const condition: ReturnCondition = input.condition ?? 'Good';
    return dbConfig.transaction(async (manager) => {
      const staff = await this.requireActiveStaff(manager, organizationId, input.staffMemberId);
      if (await this.isDuplicateIdempotencyKey(manager, organizationId, input.idempotencyKey)) {
        return this.loadTrunkRows(organizationId, input.staffMemberId, manager);
      }

      await this.applyReturnInTx(
        manager,
        organizationId,
        staff,
        input.sparePartId,
        input.quantity,
        condition,
        input.notes,
        input.idempotencyKey,
        userId,
        now,
      );

      return this.loadTrunkRows(organizationId, input.staffMemberId, manager);
    });
  }

  /**
   * Records spare part consumption during a customer service call linked to serviceRequestId.
   * Service completion checks already-recorded CONSUME entries to prevent double-deduction.
   */
  async consumeSparePart(
    input: ConsumeStaffSpareInput,
    organizationId: string,
    userId: string | null | undefined,
    now: number,
  ): Promise<StaffTrunkItemDto[]> {
    return dbConfig.transaction(async (manager) => {
      const staff = await this.requireActiveStaff(manager, organizationId, input.staffMemberId);
      if (await this.isDuplicateIdempotencyKey(manager, organizationId, input.idempotencyKey)) {
        return this.loadTrunkRows(organizationId, input.staffMemberId, manager);
      }

      const sr = await manager.getRepository(CustomerServiceRequest).findOne({
        where: {
          organizationId,
          serviceRequestId: input.serviceRequestId,
          isDeleted: false,
        },
        select: { serviceRequestId: true, requestNumber: true },
      });
      if (!sr) {
        throw new Error(`Service request not found: ${input.serviceRequestId}`);
      }

      const sspRepo = manager.getRepository(StaffSparePart);
      const ssp = await sspRepo.findOne({
        where: {
          organizationId,
          staffMemberId: input.staffMemberId,
          sparePartId: input.sparePartId,
        },
        lock: { mode: 'pessimistic_write' },
      });
      if (!ssp || ssp.quantity < input.quantity) {
        throw new Error(
          `Cannot record usage of ${input.quantity} unit(s). Technician currently holds only ${ssp?.quantity ?? 0} unit(s).`,
        );
      }

      const trunkBefore = ssp.quantity;
      ssp.quantity -= input.quantity;
      ssp.updatedDate = now;
      ssp.updatedBy = userId || null;
      await sspRepo.save(ssp);

      const transferRepo = manager.getRepository(StaffSpareTransfer);
      await transferRepo.save(
        transferRepo.create({
          organizationId,
          staffMemberId: input.staffMemberId,
          sparePartId: input.sparePartId,
          transferType: 'CONSUME',
          quantity: input.quantity,
          sourceBalance: trunkBefore,
          targetBalance: ssp.quantity,
          referenceId: input.serviceRequestId,
          condition: null,
          idempotencyKey: input.idempotencyKey || null,
          notes: input.notes || `Used during Service ${sr.requestNumber}`,
          transferDate: now,
          createdBy: userId || null,
        }),
      );

      const invTxRepo = manager.getRepository(InventoryTransaction);
      await invTxRepo.save(
        invTxRepo.create({
          organizationId,
          sparePartId: input.sparePartId,
          referenceId: input.serviceRequestId,
          referenceType: 'customer_service_request',
          transactionType: 'TRUNK_CONSUME',
          quantityIn: 0,
          quantityOut: input.quantity,
          previousBalance: trunkBefore,
          newBalance: ssp.quantity,
          remarks: input.notes || `Trunk part used for Service ${sr.requestNumber}`,
          createdBy: userId || null,
          transactionDate: now,
        }),
      );

      return this.loadTrunkRows(organizationId, input.staffMemberId, manager);
    });
  }

  /**
   * Centralized dashboard strictly for Field Agents (staff_type = 'Field Agent').
   */
  async getDashboard(
    organizationId: string,
    opts?: {
      search?: string;
      status?: 'all' | 'active' | 'inactive';
      stockFilter?: 'all' | 'with_stock' | 'zero_stock';
      date?: string;
    },
  ): Promise<FieldStaffSpareDashboardDto> {
    const nowSec = Math.floor(Date.now() / 1000);
    const isoDate =
      opts?.date && /^\d{4}-\d{2}-\d{2}$/.test(opts.date) ? opts.date : getTodayIstIso(nowSec);
    const { startSec, endSec } = getIstDayBoundsSec(isoDate);

    const staffRows = (await dbConfig.query(
      `SELECT staff_member_id AS id, name, code, phone, is_active AS "isActive"
       FROM staff_members
       WHERE organization_id = $1
         AND is_deleted = FALSE
         AND LOWER(COALESCE(staff_type, '')) = 'field agent'
       ORDER BY name ASC`,
      [organizationId],
    )) as Array<{ id: string; name: string; code: string; phone: string; isActive: boolean }>;

    const staffIds = staffRows.map((s) => s.id);
    const stockMap = new Map<string, { partCount: number; totalHeldQty: number; lastUpdated: number }>();
    const moveMap = new Map<
      string,
      { issuedToday: number; returnedToday: number; usedToday: number; lastMovementAt: number }
    >();

    if (staffIds.length > 0) {
      const heldRows = (await dbConfig.query(
        `SELECT
           staff_member_id AS "staffId",
           COUNT(*)::int AS "partCount",
           COALESCE(SUM(quantity), 0)::int AS "totalHeldQty",
           MAX(updated_date)::bigint AS "lastUpdated"
         FROM staff_spare_parts
         WHERE organization_id = $1
           AND staff_member_id = ANY($2::uuid[])
           AND quantity > 0
         GROUP BY staff_member_id`,
        [organizationId, staffIds],
      )) as Array<{ staffId: string; partCount: number; totalHeldQty: number; lastUpdated: string | null }>;

      for (const r of heldRows) {
        stockMap.set(r.staffId, {
          partCount: Number(r.partCount) || 0,
          totalHeldQty: Number(r.totalHeldQty) || 0,
          lastUpdated: toUnixSec(r.lastUpdated),
        });
      }

      const txRows = (await dbConfig.query(
        `SELECT staff_member_id AS "staffId", transfer_type AS type, quantity, transfer_date AS "transferDate"
         FROM staff_spare_transfers
         WHERE organization_id = $1
           AND staff_member_id = ANY($2::uuid[])`,
        [organizationId, staffIds],
      )) as Array<{ staffId: string; type: string; quantity: number; transferDate: string | number }>;

      for (const tx of txRows) {
        const ts = toUnixSec(tx.transferDate);
        const cur = moveMap.get(tx.staffId) ?? {
          issuedToday: 0,
          returnedToday: 0,
          usedToday: 0,
          lastMovementAt: 0,
        };
        if (ts > cur.lastMovementAt) cur.lastMovementAt = ts;
        if (ts >= startSec && ts <= endSec) {
          const qty = Number(tx.quantity) || 0;
          if (tx.type === 'ISSUE') cur.issuedToday += qty;
          else if (tx.type === 'RETURN') cur.returnedToday += qty;
          else if (tx.type === 'CONSUME') cur.usedToday += qty;
        }
        moveMap.set(tx.staffId, cur);
      }
    }

    const search = (opts?.search || '').trim().toLowerCase();
    const statusFilter = opts?.status || 'all';
    const stockFilter = opts?.stockFilter || 'all';

    let items = staffRows.map((s) => {
      const st = stockMap.get(s.id);
      const mv = moveMap.get(s.id);
      const lastTs = mv?.lastMovementAt || st?.lastUpdated || null;
      return {
        staffMemberId: s.id,
        name: s.name,
        code: s.code,
        phone: s.phone,
        isActive: Boolean(s.isActive),
        partCount: st?.partCount ?? 0,
        totalHeldQty: st?.totalHeldQty ?? 0,
        issuedToday: mv?.issuedToday ?? 0,
        returnedToday: mv?.returnedToday ?? 0,
        usedToday: mv?.usedToday ?? 0,
        lastMovementAt: lastTs && lastTs > 0 ? lastTs : null,
      };
    });

    if (search) {
      items = items.filter(
        (i) =>
          i.name.toLowerCase().includes(search) ||
          i.code.toLowerCase().includes(search) ||
          (i.phone || '').toLowerCase().includes(search),
      );
    }
    if (statusFilter === 'active') items = items.filter((i) => i.isActive);
    if (statusFilter === 'inactive') items = items.filter((i) => !i.isActive);
    if (stockFilter === 'with_stock') items = items.filter((i) => i.totalHeldQty > 0);
    if (stockFilter === 'zero_stock') items = items.filter((i) => i.totalHeldQty === 0);

    const summary = items.reduce(
      (acc, i) => {
        acc.totalFieldStaff += 1;
        if (i.isActive) acc.activeFieldStaff += 1;
        acc.totalHeldQty += i.totalHeldQty;
        acc.issuedToday += i.issuedToday;
        acc.returnedToday += i.returnedToday;
        acc.usedToday += i.usedToday;
        return acc;
      },
      {
        totalFieldStaff: 0,
        activeFieldStaff: 0,
        totalHeldQty: 0,
        issuedToday: 0,
        returnedToday: 0,
        usedToday: 0,
      },
    );

    return { date: isoDate, summary, items };
  }

  /**
   * Computes part-wise daily movement (Opening / Issued / Returned / Used / Closing) for an IST date.
   */
  async getDailyMovement(
    staffMemberId: string,
    organizationId: string,
    date?: string,
  ): Promise<DailyMovementResponseDto> {
    const nowSec = Math.floor(Date.now() / 1000);
    const isoDate =
      date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : getTodayIstIso(nowSec);
    const { startSec, endSec } = getIstDayBoundsSec(isoDate);

    const currentRows = (await dbConfig.query(
      `SELECT ssp.spare_part_id AS "sparePartId", ssp.quantity, sp.name, sp.sku, sp.code
       FROM staff_spare_parts ssp
       INNER JOIN spare_parts sp ON sp.spare_part_id = ssp.spare_part_id
       WHERE ssp.organization_id = $1 AND ssp.staff_member_id = $2`,
      [organizationId, staffMemberId],
    )) as Array<{ sparePartId: string; quantity: number; name: string; sku: string | null; code: string | null }>;

    const txRows = (await dbConfig.query(
      `SELECT
         t.spare_part_id AS "sparePartId",
         t.transfer_type AS "transferType",
         t.quantity,
         t.transfer_date AS "transferDate",
         sp.name,
         sp.sku,
         sp.code
       FROM staff_spare_transfers t
       INNER JOIN spare_parts sp ON sp.spare_part_id = t.spare_part_id
       WHERE t.organization_id = $1 AND t.staff_member_id = $2`,
      [organizationId, staffMemberId],
    )) as Array<{
      sparePartId: string;
      transferType: 'ISSUE' | 'RETURN' | 'CONSUME';
      quantity: number;
      transferDate: string | number;
      name: string;
      sku: string | null;
      code: string | null;
    }>;

    const partMap = new Map<
      string,
      DailyMovementRowDto & { currentQty: number; afterDayDelta: number }
    >();

    for (const r of currentRows) {
      partMap.set(r.sparePartId, {
        sparePartId: r.sparePartId,
        name: r.name,
        sku: r.sku || r.code || '',
        code: r.code || '',
        currentQty: Number(r.quantity) || 0,
        afterDayDelta: 0,
        openingStock: 0,
        issued: 0,
        returned: 0,
        used: 0,
        closingStock: 0,
      });
    }

    for (const tx of txRows) {
      const ts = toUnixSec(tx.transferDate);
      const qty = Number(tx.quantity) || 0;
      const entry =
        partMap.get(tx.sparePartId) ??
        {
          sparePartId: tx.sparePartId,
          name: tx.name,
          sku: tx.sku || tx.code || '',
          code: tx.code || '',
          currentQty: 0,
          afterDayDelta: 0,
          openingStock: 0,
          issued: 0,
          returned: 0,
          used: 0,
          closingStock: 0,
        };

      const signed = tx.transferType === 'ISSUE' ? qty : -qty;
      if (ts > endSec) {
        entry.afterDayDelta += signed;
      } else if (ts >= startSec && ts <= endSec) {
        if (tx.transferType === 'ISSUE') entry.issued += qty;
        else if (tx.transferType === 'RETURN') entry.returned += qty;
        else if (tx.transferType === 'CONSUME') entry.used += qty;
      }
      partMap.set(tx.sparePartId, entry);
    }

    const items: DailyMovementRowDto[] = [];
    const totals = { openingStock: 0, issued: 0, returned: 0, used: 0, closingStock: 0 };

    for (const entry of partMap.values()) {
      const closing = Math.max(0, entry.currentQty - entry.afterDayDelta);
      const opening = Math.max(0, closing - entry.issued + entry.returned + entry.used);
      if (opening === 0 && entry.issued === 0 && entry.returned === 0 && entry.used === 0 && closing === 0) {
        continue;
      }
      const row: DailyMovementRowDto = {
        sparePartId: entry.sparePartId,
        name: entry.name,
        sku: entry.sku,
        code: entry.code,
        openingStock: opening,
        issued: entry.issued,
        returned: entry.returned,
        used: entry.used,
        closingStock: closing,
      };
      items.push(row);
      totals.openingStock += opening;
      totals.issued += row.issued;
      totals.returned += row.returned;
      totals.used += row.used;
      totals.closingStock += closing;
    }

    items.sort((a, b) => a.name.localeCompare(b.name));
    return { staffMemberId, date: isoDate, totals, items };
  }

  /**
   * Retrieves transfer movement history for a staff member with optional filters.
   */
  async getTransfers(
    staffMemberId: string,
    limit = 50,
    organizationId = '',
    filters?: TransferHistoryFilter,
  ): Promise<StaffSpareTransferDto[]> {
    const transferRepo = dbConfig.getRepository(StaffSpareTransfer);
    const qb = transferRepo
      .createQueryBuilder('t')
      .innerJoinAndSelect('t.sparePart', 'spare')
      .innerJoinAndSelect('t.staffMember', 'staff')
      .where('t.staffMemberId = :staffMemberId', { staffMemberId });

    if (organizationId) {
      qb.andWhere('t.organizationId = :organizationId', { organizationId });
    }
    if (filters?.transferType) {
      qb.andWhere('t.transferType = :transferType', { transferType: filters.transferType });
    }
    if (filters?.sparePartId) {
      qb.andWhere('t.sparePartId = :sparePartId', { sparePartId: filters.sparePartId });
    }

    const maxRows = Math.min(Math.max(limit || 50, 1), 500);
    const rows = await qb.getMany();

    const filteredRows = rows
      .filter((r) => {
        const ts = toUnixSec(r.transferDate);
        if (filters?.fromDate && ts < filters.fromDate) return false;
        if (filters?.toDate && ts > filters.toDate) return false;
        return true;
      })
      .sort((a, b) => toUnixSec(b.transferDate) - toUnixSec(a.transferDate))
      .slice(0, maxRows);

    // Resolve SR numbers for CONSUME reference IDs
    const srIds = Array.from(
      new Set(
        filteredRows
          .filter((r) => r.transferType === 'CONSUME' && r.referenceId)
          .map((r) => r.referenceId as string),
      ),
    );
    const srMap = new Map<string, string>();
    if (srIds.length > 0 && organizationId) {
      try {
        const srRows = (await dbConfig.query(
          `SELECT service_request_id AS id, request_number AS code
           FROM customer_service_requests
           WHERE organization_id = $1 AND service_request_id = ANY($2::uuid[])`,
          [organizationId, srIds],
        )) as Array<{ id: string; code: string }>;
        srRows.forEach((s) => srMap.set(s.id, s.code));
      } catch {
        // non-blocking
      }
    }

    return filteredRows.map((r) => ({
      transferId: r.transferId,
      staffMemberId: r.staffMemberId,
      sparePartId: r.sparePartId,
      transferType: r.transferType,
      quantity: r.quantity,
      sourceBalance: r.sourceBalance,
      targetBalance: r.targetBalance,
      referenceId: r.referenceId,
      referenceCode: r.referenceId ? srMap.get(r.referenceId) ?? null : null,
      condition: r.condition ?? null,
      notes: r.notes,
      transferDate: toUnixSec(r.transferDate),
      spareName: r.sparePart?.name,
      spareSku: r.sparePart?.sku || r.sparePart?.code,
      staffName: r.staffMember?.name,
    }));
  }

  /**
   * Batch resolves field stock (sum of units held across all staff trunks) for a list of spare part IDs.
   */
  async getFieldStockBySparePartIds(
    organizationId: string,
    sparePartIds: string[],
  ): Promise<Map<string, number>> {
    const map = new Map<string, number>();
    if (sparePartIds.length === 0) return map;

    const raw: Array<{ spare_part_id: string; total_field_stock: string | number }> =
      await dbConfig.query(
        `SELECT spare_part_id, COALESCE(SUM(quantity), 0) AS total_field_stock
         FROM staff_spare_parts
         WHERE organization_id = $1 AND spare_part_id = ANY($2) AND quantity > 0
         GROUP BY spare_part_id`,
        [organizationId, sparePartIds],
      );

    raw.forEach((r) => {
      map.set(r.spare_part_id, Number(r.total_field_stock) || 0);
    });

    return map;
  }
}
