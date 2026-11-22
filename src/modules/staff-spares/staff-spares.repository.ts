import { Service } from 'typedi';
import { EntityManager, In } from 'typeorm';
import { dbConfig } from '../../config/db';
import { StaffSparePart } from '../../models/entities/staff-spare-part';
import { StaffSpareTransfer } from '../../models/entities/staff-spare-transfer';
import { SparePart } from '../../models/entities/spare-part';
import { StaffMember } from '../../models/entities/staff-member';
import { InventoryTransaction } from '../../models/entities/inventory-transaction';
import { Unit } from '../../models/entities/simple-masters';
import {
  AssignStaffSpareInput,
  ReturnStaffSpareInput,
  StaffTrunkItemDto,
  StaffSpareTransferDto,
} from './staff-spares.schema';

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

  /**
   * Retrieves all spare parts currently held in a staff member's handheld trunk.
   */
  async getStaffTrunk(
    staffMemberId: string,
    organizationId: string,
  ): Promise<StaffTrunkItemDto[]> {
    const sspRepo = dbConfig.getRepository(StaffSparePart);
    const rows = await sspRepo
      .createQueryBuilder('ssp')
      .innerJoinAndSelect('ssp.sparePart', 'spare')
      .where('ssp.organizationId = :organizationId', { organizationId })
      .andWhere('ssp.staffMemberId = :staffMemberId', { staffMemberId })
      .andWhere('ssp.quantity > 0')
      .orderBy('ssp.updatedDate', 'DESC')
      .getMany();

    return this.formatTrunkRows(organizationId, rows);
  }

  /**
   * Assigns spare parts to a technician's trunk in an atomic ACID transaction.
   * Decrements store stock, increments trunk stock, and records audit ledger entries.
   */
  async assignSparePart(
    input: AssignStaffSpareInput,
    organizationId: string,
    userId: string | null | undefined,
    now: number,
  ): Promise<StaffTrunkItemDto[]> {
    return dbConfig.transaction(async (manager) => {
      // 1. Verify staff exists and is active within this organization
      const staffRepo = manager.getRepository(StaffMember);
      const staff = await staffRepo.findOne({
        where: { organizationId, staffMemberId: input.staffMemberId, isDeleted: false },
      });
      if (!staff) {
        throw new Error(`Staff member not found or inactive: ${input.staffMemberId}`);
      }
      if (!staff.isActive) {
        throw new Error(`Staff member is inactive: ${staff.name}`);
      }

      // 2. Verify spare part exists within this organization and check stock
      const spareRepo = manager.getRepository(SparePart);
      const spare = await spareRepo.findOne({
        where: { organizationId, sparePartId: input.sparePartId },
      });
      if (!spare) {
        throw new Error(`Spare part not found: ${input.sparePartId}`);
      }

      if (spare.stock < input.quantity && !spare.negativeStockAllowed) {
        throw new Error(
          `Requested quantity (${input.quantity}) exceeds available store balance (${spare.stock}) for "${spare.name}".`,
        );
      }

      const sourceStoreBefore = spare.stock;
      const newStoreStock = Math.max(0, spare.stock - input.quantity);
      spare.stock = newStoreStock;
      spare.updatedDate = now;
      spare.updatedBy = userId || null;
      await spareRepo.save(spare);

      // 3. Upsert StaffSparePart
      const sspRepo = manager.getRepository(StaffSparePart);
      let ssp = await sspRepo.findOne({
        where: {
          organizationId,
          staffMemberId: input.staffMemberId,
          sparePartId: input.sparePartId,
        },
      });

      let targetBalance = input.quantity;
      if (ssp) {
        ssp.quantity += input.quantity;
        ssp.updatedDate = now;
        ssp.updatedBy = userId || null;
        await sspRepo.save(ssp);
        targetBalance = ssp.quantity;
      } else {
        ssp = sspRepo.create({
          organizationId,
          staffMemberId: input.staffMemberId,
          sparePartId: input.sparePartId,
          quantity: input.quantity,
          createdDate: now,
          updatedDate: now,
          createdBy: userId || null,
          updatedBy: userId || null,
        });
        await sspRepo.save(ssp);
      }

      // 4. Record StaffSpareTransfer log
      const transferRepo = manager.getRepository(StaffSpareTransfer);
      const transfer = transferRepo.create({
        organizationId,
        staffMemberId: input.staffMemberId,
        sparePartId: input.sparePartId,
        transferType: 'ISSUE',
        quantity: input.quantity,
        sourceBalance: sourceStoreBefore,
        targetBalance,
        notes: input.notes || `Assigned to ${staff.name}'s handheld trunk`,
        transferDate: now,
        createdBy: userId || null,
      });
      await transferRepo.save(transfer);

      // 5. Record company-wide InventoryTransaction
      const invTxRepo = manager.getRepository(InventoryTransaction);
      const invTx = invTxRepo.create({
        organizationId,
        sparePartId: input.sparePartId,
        referenceId: ssp.staffSparePartId,
        referenceType: 'staff_trunk_transfer',
        transactionType: 'TRUNK_ISSUE',
        quantityIn: 0,
        quantityOut: input.quantity,
        previousBalance: sourceStoreBefore,
        newBalance: newStoreStock,
        remarks: input.notes || `Stock transferred to technician trunk (${staff.name})`,
        createdBy: userId || null,
        transactionDate: now,
      });
      await invTxRepo.save(invTx);

      // 6. Return updated trunk list
      const rows = await sspRepo
        .createQueryBuilder('ssp')
        .innerJoinAndSelect('ssp.sparePart', 'spare')
        .where('ssp.organizationId = :organizationId', { organizationId })
        .andWhere('ssp.staffMemberId = :staffMemberId', { staffMemberId: input.staffMemberId })
        .andWhere('ssp.quantity > 0')
        .orderBy('ssp.updatedDate', 'DESC')
        .getMany();

      return this.formatTrunkRows(organizationId, rows, manager);
    });
  }

  /**
   * Returns unused spare parts from a technician's trunk back to main store inventory.
   */
  async returnSparePart(
    input: ReturnStaffSpareInput,
    organizationId: string,
    userId: string | null | undefined,
    now: number,
  ): Promise<StaffTrunkItemDto[]> {
    return dbConfig.transaction(async (manager) => {
      // 1. Verify staff exists and is active within this organization
      const staffRepo = manager.getRepository(StaffMember);
      const staff = await staffRepo.findOne({
        where: { organizationId, staffMemberId: input.staffMemberId, isDeleted: false },
      });
      if (!staff) {
        throw new Error(`Staff member not found or inactive: ${input.staffMemberId}`);
      }
      if (!staff.isActive) {
        throw new Error(`Staff member is inactive: ${staff.name}`);
      }

      // 2. Find StaffSparePart record
      const sspRepo = manager.getRepository(StaffSparePart);
      const ssp = await sspRepo.findOne({
        where: {
          organizationId,
          staffMemberId: input.staffMemberId,
          sparePartId: input.sparePartId,
        },
      });

      if (!ssp || ssp.quantity < input.quantity) {
        throw new Error(
          `Cannot return ${input.quantity} unit(s). Technician currently holds only ${ssp?.quantity ?? 0} unit(s).`,
        );
      }

      // 3. Verify spare part exists within this organization
      const spareRepo = manager.getRepository(SparePart);
      const spare = await spareRepo.findOne({
        where: { organizationId, sparePartId: input.sparePartId },
      });
      if (!spare) {
        throw new Error(`Spare part not found: ${input.sparePartId}`);
      }

      const sourceStoreBefore = spare.stock;
      const newStoreStock = spare.stock + input.quantity;
      spare.stock = newStoreStock;
      spare.updatedDate = now;
      spare.updatedBy = userId || null;
      await spareRepo.save(spare);

      // 4. Decrement trunk stock
      ssp.quantity -= input.quantity;
      ssp.updatedDate = now;
      ssp.updatedBy = userId || null;
      await sspRepo.save(ssp);
      const targetBalance = ssp.quantity;

      // 5. Record StaffSpareTransfer log
      const transferRepo = manager.getRepository(StaffSpareTransfer);
      const transfer = transferRepo.create({
        organizationId,
        staffMemberId: input.staffMemberId,
        sparePartId: input.sparePartId,
        transferType: 'RETURN',
        quantity: input.quantity,
        sourceBalance: sourceStoreBefore,
        targetBalance,
        notes: input.notes || `Returned from ${staff.name}'s handheld trunk to store`,
        transferDate: now,
        createdBy: userId || null,
      });
      await transferRepo.save(transfer);

      // 6. Record company-wide InventoryTransaction
      const invTxRepo = manager.getRepository(InventoryTransaction);
      const invTx = invTxRepo.create({
        organizationId,
        sparePartId: input.sparePartId,
        referenceId: ssp.staffSparePartId,
        referenceType: 'staff_trunk_transfer',
        transactionType: 'TRUNK_RETURN',
        quantityIn: input.quantity,
        quantityOut: 0,
        previousBalance: sourceStoreBefore,
        newBalance: newStoreStock,
        remarks: input.notes || `Stock returned from technician trunk (${staff.name}) to store`,
        createdBy: userId || null,
        transactionDate: now,
      });
      await invTxRepo.save(invTx);

      // 7. Return updated trunk list
      const rows = await sspRepo
        .createQueryBuilder('ssp')
        .innerJoinAndSelect('ssp.sparePart', 'spare')
        .where('ssp.organizationId = :organizationId', { organizationId })
        .andWhere('ssp.staffMemberId = :staffMemberId', { staffMemberId: input.staffMemberId })
        .andWhere('ssp.quantity > 0')
        .orderBy('ssp.updatedDate', 'DESC')
        .getMany();

      return this.formatTrunkRows(organizationId, rows, manager);
    });
  }

  /**
   * Retrieves transfer movement history for a staff member.
   */
  async getTransfers(
    staffMemberId: string,
    limit = 50,
    organizationId = '',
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

    const rows = await qb
      .orderBy('t.transferDate', 'DESC')
      .take(limit)
      .getMany();

    return rows.map((r) => ({
      transferId: r.transferId,
      staffMemberId: r.staffMemberId,
      sparePartId: r.sparePartId,
      transferType: r.transferType,
      quantity: r.quantity,
      sourceBalance: r.sourceBalance,
      targetBalance: r.targetBalance,
      referenceId: r.referenceId,
      notes: r.notes,
      transferDate: r.transferDate,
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
