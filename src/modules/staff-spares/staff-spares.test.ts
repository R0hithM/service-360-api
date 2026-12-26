import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  assignBulkStaffSparesSchema,
  assignStaffSpareSchema,
  consumeStaffSpareSchema,
  returnStaffSpareSchema,
} from './staff-spares.schema';
import { StaffSparesService } from './staff-spares.service';
import { StaffSparesRepository } from './staff-spares.repository';
import { dbConfig } from '../../config/db';
import { StaffSparePart } from '../../models/entities/staff-spare-part';
import { StaffSpareTransfer } from '../../models/entities/staff-spare-transfer';
import { SparePart } from '../../models/entities/spare-part';
import { StaffMember } from '../../models/entities/staff-member';
import { InventoryTransaction } from '../../models/entities/inventory-transaction';
import { Unit } from '../../models/entities/simple-masters';

describe('Staff Spares Module Test Suite (PR #49 Review)', () => {
  const orgA = '11111111-1111-4111-8111-111111111111';
  const orgB = '22222222-2222-4222-8222-222222222222';
  const staffA = '33333333-3333-4333-8333-333333333333';
  const staffInactive = '33333333-3333-4333-8333-333333333334';
  const staffDeleted = '33333333-3333-4333-8333-333333333335';
  const staffB = '33333333-3333-4333-8333-333333333336';
  const spareA = '44444444-4444-4444-8444-444444444444';
  const spareBackorder = '44444444-4444-4444-8444-444444444445';
  const spareB = '44444444-4444-4444-8444-444444444446';
  const unitPcs = '55555555-5555-4555-8555-555555555555';
  const userAdmin = '66666666-6666-4666-8666-666666666666';

  function createMockEnvironment(initialState?: {
    staff?: Partial<StaffMember>[];
    spares?: Partial<SparePart>[];
    trunk?: Partial<StaffSparePart>[];
    transfers?: Partial<StaffSpareTransfer>[];
    invTx?: Partial<InventoryTransaction>[];
    units?: Partial<Unit>[];
  }) {
    const staffList: StaffMember[] = [
      {
        staffMemberId: staffA,
        organizationId: orgA,
        name: 'Arun Kumar',
        isActive: true,
        isDeleted: false,
      } as StaffMember,
      {
        staffMemberId: staffInactive,
        organizationId: orgA,
        name: 'Inactive Tech',
        isActive: false,
        isDeleted: false,
      } as StaffMember,
      {
        staffMemberId: staffDeleted,
        organizationId: orgA,
        name: 'Deleted Tech',
        isActive: true,
        isDeleted: true,
      } as StaffMember,
      {
        staffMemberId: staffB,
        organizationId: orgB,
        name: 'Org B Tech',
        isActive: true,
        isDeleted: false,
      } as StaffMember,
      ...((initialState?.staff || []) as StaffMember[]),
    ];

    const spareList: SparePart[] = [
      {
        sparePartId: spareA,
        organizationId: orgA,
        name: 'RO Filter Sediment 10-inch',
        code: 'SPR-SED-01',
        sku: 'SKU-SED-01',
        stock: 20,
        sellPrice: 350,
        cost: 180,
        unitId: unitPcs,
        negativeStockAllowed: false,
      } as SparePart,
      {
        sparePartId: spareBackorder,
        organizationId: orgA,
        name: 'Special Mineral Cartridge',
        code: 'SPR-MIN-01',
        sku: 'SKU-MIN-01',
        stock: 3,
        sellPrice: 850,
        cost: 450,
        unitId: unitPcs,
        negativeStockAllowed: true,
      } as SparePart,
      {
        sparePartId: spareB,
        organizationId: orgB,
        name: 'Org B Filter',
        code: 'SPR-B-01',
        stock: 50,
        sellPrice: 400,
        cost: 200,
        unitId: unitPcs,
        negativeStockAllowed: false,
      } as SparePart,
      ...((initialState?.spares || []) as SparePart[]),
    ];

    const trunkList: StaffSparePart[] = [
      ...((initialState?.trunk || []) as StaffSparePart[]),
    ];

    const transferList: StaffSpareTransfer[] = [
      ...((initialState?.transfers || []) as StaffSpareTransfer[]),
    ];

    const invTxList: InventoryTransaction[] = [
      ...((initialState?.invTx || []) as InventoryTransaction[]),
    ];

    const unitList: Unit[] = [
      {
        unitId: unitPcs,
        organizationId: orgA,
        name: 'PCS',
      } as Unit,
      ...((initialState?.units || []) as Unit[]),
    ];

    const mockManager: any = {
      getRepository: (entityClass: any) => {
        if (entityClass === StaffMember) {
          return {
            findOne: async ({ where }: any) => {
              return staffList.find(
                (s) =>
                  (!where.organizationId || s.organizationId === where.organizationId) &&
                  (!where.staffMemberId || s.staffMemberId === where.staffMemberId) &&
                  (where.isDeleted === undefined || s.isDeleted === where.isDeleted),
              ) || null;
            },
          };
        }
        if (entityClass === SparePart) {
          return {
            findOne: async ({ where }: any) => {
              return spareList.find(
                (sp) =>
                  (!where.organizationId || sp.organizationId === where.organizationId) &&
                  (!where.sparePartId || sp.sparePartId === where.sparePartId),
              ) || null;
            },
            save: async (entity: SparePart) => {
              const idx = spareList.findIndex((s) => s.sparePartId === entity.sparePartId);
              if (idx >= 0) spareList[idx] = entity;
              else spareList.push(entity);
              return entity;
            },
          };
        }
        if (entityClass === StaffSparePart) {
          return {
            findOne: async ({ where }: any) => {
              return trunkList.find(
                (t) =>
                  (!where.organizationId || t.organizationId === where.organizationId) &&
                  (!where.staffMemberId || t.staffMemberId === where.staffMemberId) &&
                  (!where.sparePartId || t.sparePartId === where.sparePartId),
              ) || null;
            },
            create: (data: any) => ({
              staffSparePartId: `ssp-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
              ...data,
            }),
            save: async (entity: StaffSparePart) => {
              const idx = trunkList.findIndex(
                (t) =>
                  t.staffMemberId === entity.staffMemberId &&
                  t.sparePartId === entity.sparePartId,
              );
              if (idx >= 0) trunkList[idx] = entity;
              else trunkList.push(entity);
              return entity;
            },
            createQueryBuilder: () => ({
              innerJoinAndSelect: function () { return this; },
              where: function () { return this; },
              andWhere: function () { return this; },
              orderBy: function () { return this; },
              getMany: async () => {
                return trunkList
                  .filter((t) => t.quantity > 0)
                  .map((t) => ({
                    ...t,
                    sparePart: spareList.find((s) => s.sparePartId === t.sparePartId),
                  }));
              },
            }),
          };
        }
        if (entityClass === StaffSpareTransfer) {
          return {
            findOne: async ({ where }: any) => {
              return (
                transferList.find(
                  (t) =>
                    (!where.organizationId || t.organizationId === where.organizationId) &&
                    (!where.idempotencyKey || t.idempotencyKey === where.idempotencyKey),
                ) || null
              );
            },
            create: (data: any) => ({
              transferId: `transfer-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
              ...data,
            }),
            save: async (entity: StaffSpareTransfer) => {
              transferList.push(entity);
              return entity;
            },
          };
        }
        if (entityClass === InventoryTransaction) {
          return {
            create: (data: any) => ({
              transactionId: `tx-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
              ...data,
            }),
            save: async (entity: InventoryTransaction) => {
              invTxList.push(entity);
              return entity;
            },
          };
        }
        if (entityClass === Unit) {
          return {
            find: async ({ where }: any) => {
              return unitList.filter((u) => u.organizationId === where.organizationId);
            },
          };
        }
        throw new Error(`Unmocked entity in mock manager: ${entityClass?.name}`);
      },
    };

    return {
      staffList,
      spareList,
      trunkList,
      transferList,
      invTxList,
      unitList,
      mockManager,
    };
  }

  describe('1. Zod Input Validation Edge Cases', () => {
    it('should validate a correct assign payload', () => {
      const parsed = assignStaffSpareSchema.parse({
        staffMemberId: staffA,
        sparePartId: spareA,
        quantity: 5,
        notes: 'Handed over 5 sediment filters',
      });
      assert.strictEqual(parsed.quantity, 5);
      assert.strictEqual(parsed.staffMemberId, staffA);
      assert.strictEqual(parsed.notes, 'Handed over 5 sediment filters');
    });

    it('should reject non-positive quantity in assign payload', () => {
      assert.throws(() => {
        assignStaffSpareSchema.parse({
          staffMemberId: staffA,
          sparePartId: spareA,
          quantity: 0,
        });
      });
      assert.throws(() => {
        assignStaffSpareSchema.parse({
          staffMemberId: staffA,
          sparePartId: spareA,
          quantity: -3,
        });
      });
    });

    it('should reject non-UUID identifiers in assign schema', () => {
      assert.throws(() => {
        assignStaffSpareSchema.parse({
          staffMemberId: 'invalid-not-uuid',
          sparePartId: spareA,
          quantity: 2,
        });
      });
      assert.throws(() => {
        assignStaffSpareSchema.parse({
          staffMemberId: staffA,
          sparePartId: 'invalid-not-uuid',
          quantity: 2,
        });
      });
    });

    it('should validate a correct return payload', () => {
      const parsed = returnStaffSpareSchema.parse({
        staffMemberId: staffA,
        sparePartId: spareA,
        quantity: 2,
        notes: 'Unused returned to store',
      });
      assert.strictEqual(parsed.quantity, 2);
    });

    it('should reject non-positive quantity in return payload', () => {
      assert.throws(() => {
        returnStaffSpareSchema.parse({
          staffMemberId: staffA,
          sparePartId: spareA,
          quantity: 0,
        });
      });
    });
  });

  describe('2. Successful Stock Assignment & Ledger Audit', () => {
    it('should decrement store stock, increment trunk stock, and record audit records', async () => {
      const env = createMockEnvironment();
      (dbConfig as any).transaction = async (cb: any) => cb(env.mockManager);

      const repo = new StaffSparesRepository();
      const service = new StaffSparesService(repo);

      const result = await service.assignSparePart(
        {
          staffMemberId: staffA,
          sparePartId: spareA,
          quantity: 6,
          notes: 'Issued 6 filters for morning maintenance visits',
        },
        orgA,
        userAdmin,
      );

      // Verify store stock reduced
      const spare = env.spareList.find((s) => s.sparePartId === spareA)!;
      assert.strictEqual(spare.stock, 14); // 20 - 6

      // Verify trunk stock created/incremented
      const trunk = env.trunkList.find((t) => t.sparePartId === spareA)!;
      assert.strictEqual(trunk.quantity, 6);

      // Verify StaffSpareTransfer audit record
      assert.strictEqual(env.transferList.length, 1);
      const transfer = env.transferList[0];
      assert.strictEqual(transfer.transferType, 'ISSUE');
      assert.strictEqual(transfer.quantity, 6);
      assert.strictEqual(transfer.sourceBalance, 20);
      assert.strictEqual(transfer.targetBalance, 6);
      assert.strictEqual(transfer.createdBy, userAdmin);

      // Verify InventoryTransaction record
      assert.strictEqual(env.invTxList.length, 1);
      const invTx = env.invTxList[0];
      assert.strictEqual(invTx.transactionType, 'TRUNK_ISSUE');
      assert.strictEqual(invTx.quantityOut, 6);
      assert.strictEqual(invTx.quantityIn, 0);
      assert.strictEqual(invTx.previousBalance, 20);
      assert.strictEqual(invTx.newBalance, 14);
      assert.strictEqual(invTx.createdBy, userAdmin);

      // Verify returned DTO
      assert.strictEqual(result.length, 1);
      assert.strictEqual(result[0].quantity, 6);
      assert.strictEqual(result[0].name, 'RO Filter Sediment 10-inch');
      assert.strictEqual(result[0].uom, 'PCS');
    });

    it('should accumulate trunk stock when multiple assignments are performed', async () => {
      const env = createMockEnvironment({
        trunk: [
          {
            staffSparePartId: 'ssp-existing-1',
            organizationId: orgA,
            staffMemberId: staffA,
            sparePartId: spareA,
            quantity: 4,
          } as StaffSparePart,
        ],
      });
      (dbConfig as any).transaction = async (cb: any) => cb(env.mockManager);

      const repo = new StaffSparesRepository();
      const service = new StaffSparesService(repo);

      await service.assignSparePart(
        {
          staffMemberId: staffA,
          sparePartId: spareA,
          quantity: 5,
        },
        orgA,
        userAdmin,
      );

      const trunk = env.trunkList.find((t) => t.sparePartId === spareA)!;
      assert.strictEqual(trunk.quantity, 9); // 4 + 5

      const spare = env.spareList.find((s) => s.sparePartId === spareA)!;
      assert.strictEqual(spare.stock, 15); // 20 - 5
    });
  });

  describe('3. Insufficient Store Stock Enforcement', () => {
    it('should throw error when requested quantity exceeds available balance and negative stock disallowed', async () => {
      const env = createMockEnvironment();
      (dbConfig as any).transaction = async (cb: any) => cb(env.mockManager);

      const service = new StaffSparesService(new StaffSparesRepository());

      await assert.rejects(
        async () => {
          await service.assignSparePart(
            {
              staffMemberId: staffA,
              sparePartId: spareA,
              quantity: 25, // Available is only 20
            },
            orgA,
            userAdmin,
          );
        },
        (err: Error) => {
          assert.ok(err.message.includes('exceeds available store balance (20)'));
          return true;
        },
      );

      // Ensure no state mutated
      const spare = env.spareList.find((s) => s.sparePartId === spareA)!;
      assert.strictEqual(spare.stock, 20);
      assert.strictEqual(env.transferList.length, 0);
      assert.strictEqual(env.invTxList.length, 0);
    });

    it('should allow assignment when negative stock is explicitly permitted for the spare part', async () => {
      const env = createMockEnvironment();
      (dbConfig as any).transaction = async (cb: any) => cb(env.mockManager);

      const service = new StaffSparesService(new StaffSparesRepository());

      const result = await service.assignSparePart(
        {
          staffMemberId: staffA,
          sparePartId: spareBackorder, // stock is 3, negative allowed
          quantity: 10,
        },
        orgA,
        userAdmin,
      );

      assert.strictEqual(result.length, 1);
      assert.strictEqual(result[0].quantity, 10);
      const spare = env.spareList.find((s) => s.sparePartId === spareBackorder)!;
      assert.strictEqual(spare.stock, 0); // Math.max(0, 3 - 10)
    });
  });

  describe('4. Invalid & Inactive Staff Member Rejection', () => {
    it('should reject when staff member does not exist', async () => {
      const env = createMockEnvironment();
      (dbConfig as any).transaction = async (cb: any) => cb(env.mockManager);

      const service = new StaffSparesService(new StaffSparesRepository());

      await assert.rejects(
        async () => {
          await service.assignSparePart(
            {
              staffMemberId: '99999999-9999-4999-8999-999999999999',
              sparePartId: spareA,
              quantity: 2,
            },
            orgA,
            userAdmin,
          );
        },
        (err: Error) => {
          assert.ok(err.message.includes('Staff member not found or inactive'));
          return true;
        },
      );
    });

    it('should reject when staff member is marked inactive', async () => {
      const env = createMockEnvironment();
      (dbConfig as any).transaction = async (cb: any) => cb(env.mockManager);

      const service = new StaffSparesService(new StaffSparesRepository());

      await assert.rejects(
        async () => {
          await service.assignSparePart(
            {
              staffMemberId: staffInactive,
              sparePartId: spareA,
              quantity: 2,
            },
            orgA,
            userAdmin,
          );
        },
        (err: Error) => {
          assert.ok(err.message.includes('Staff member is inactive'));
          return true;
        },
      );
    });

    it('should reject when staff member is soft-deleted', async () => {
      const env = createMockEnvironment();
      (dbConfig as any).transaction = async (cb: any) => cb(env.mockManager);

      const service = new StaffSparesService(new StaffSparesRepository());

      await assert.rejects(
        async () => {
          await service.assignSparePart(
            {
              staffMemberId: staffDeleted,
              sparePartId: spareA,
              quantity: 2,
            },
            orgA,
            userAdmin,
          );
        },
        (err: Error) => {
          assert.ok(err.message.includes('Staff member not found or inactive'));
          return true;
        },
      );
    });
  });

  describe('5. Successful Stock Returns & Ledger Audit', () => {
    it('should decrement trunk stock, increment store stock, and record audit records', async () => {
      const env = createMockEnvironment({
        trunk: [
          {
            staffSparePartId: 'ssp-existing-1',
            organizationId: orgA,
            staffMemberId: staffA,
            sparePartId: spareA,
            quantity: 7,
          } as StaffSparePart,
        ],
      });
      (dbConfig as any).transaction = async (cb: any) => cb(env.mockManager);

      const service = new StaffSparesService(new StaffSparesRepository());

      const result = await service.returnSparePart(
        {
          staffMemberId: staffA,
          sparePartId: spareA,
          quantity: 3,
          notes: 'Returned 3 excess filters from trunk',
        },
        orgA,
        userAdmin,
      );

      // Verify store stock replenished
      const spare = env.spareList.find((s) => s.sparePartId === spareA)!;
      assert.strictEqual(spare.stock, 23); // 20 + 3

      // Verify trunk stock decremented
      const trunk = env.trunkList.find((t) => t.sparePartId === spareA)!;
      assert.strictEqual(trunk.quantity, 4); // 7 - 3

      // Verify transfer log
      assert.strictEqual(env.transferList.length, 1);
      const transfer = env.transferList[0];
      assert.strictEqual(transfer.transferType, 'RETURN');
      assert.strictEqual(transfer.quantity, 3);
      assert.strictEqual(transfer.sourceBalance, 20);
      assert.strictEqual(transfer.targetBalance, 4);

      // Verify inventory transaction
      assert.strictEqual(env.invTxList.length, 1);
      const invTx = env.invTxList[0];
      assert.strictEqual(invTx.transactionType, 'TRUNK_RETURN');
      assert.strictEqual(invTx.quantityIn, 3);
      assert.strictEqual(invTx.quantityOut, 0);
      assert.strictEqual(invTx.previousBalance, 20);
      assert.strictEqual(invTx.newBalance, 23);

      assert.strictEqual(result.length, 1);
      assert.strictEqual(result[0].quantity, 4);
    });
  });

  describe('6. Returning More Than Held Stock Enforcement', () => {
    it('should reject when technician attempts to return more stock than currently held', async () => {
      const env = createMockEnvironment({
        trunk: [
          {
            staffSparePartId: 'ssp-existing-1',
            organizationId: orgA,
            staffMemberId: staffA,
            sparePartId: spareA,
            quantity: 4,
          } as StaffSparePart,
        ],
      });
      (dbConfig as any).transaction = async (cb: any) => cb(env.mockManager);

      const service = new StaffSparesService(new StaffSparesRepository());

      await assert.rejects(
        async () => {
          await service.returnSparePart(
            {
              staffMemberId: staffA,
              sparePartId: spareA,
              quantity: 8, // Held is only 4
            },
            orgA,
            userAdmin,
          );
        },
        (err: Error) => {
          assert.ok(err.message.includes('Cannot return 8 unit(s)'));
          assert.ok(err.message.includes('currently holds only 4 unit(s)'));
          return true;
        },
      );
    });

    it('should reject when technician holds zero units of that spare part', async () => {
      const env = createMockEnvironment();
      (dbConfig as any).transaction = async (cb: any) => cb(env.mockManager);

      const service = new StaffSparesService(new StaffSparesRepository());

      await assert.rejects(
        async () => {
          await service.returnSparePart(
            {
              staffMemberId: staffA,
              sparePartId: spareA,
              quantity: 1,
            },
            orgA,
            userAdmin,
          );
        },
        (err: Error) => {
          assert.ok(err.message.includes('currently holds only 0 unit(s)'));
          return true;
        },
      );
    });
  });

  describe('7. Multi-Tenant Organization Isolation', () => {
    it('should prevent cross-organization staff assignment', async () => {
      const env = createMockEnvironment();
      (dbConfig as any).transaction = async (cb: any) => cb(env.mockManager);

      const service = new StaffSparesService(new StaffSparesRepository());

      // Staff B belongs to orgB, but orgA caller tries to assign
      await assert.rejects(
        async () => {
          await service.assignSparePart(
            {
              staffMemberId: staffB,
              sparePartId: spareA,
              quantity: 1,
            },
            orgA,
            userAdmin,
          );
        },
        (err: Error) => {
          assert.ok(err.message.includes('Staff member not found or inactive'));
          return true;
        },
      );
    });

    it('should prevent assigning spare parts belonging to a foreign organization', async () => {
      const env = createMockEnvironment();
      (dbConfig as any).transaction = async (cb: any) => cb(env.mockManager);

      const service = new StaffSparesService(new StaffSparesRepository());

      // spareB belongs to orgB, but orgA caller tries to issue it
      await assert.rejects(
        async () => {
          await service.assignSparePart(
            {
              staffMemberId: staffA,
              sparePartId: spareB,
              quantity: 1,
            },
            orgA,
            userAdmin,
          );
        },
        (err: Error) => {
          assert.ok(err.message.includes('Spare part not found'));
          return true;
        },
      );
    });
  });

  describe('Staff Spare Parts Handling Extensions', () => {
    it('validates bulk issue, return conditions, and consume schemas', () => {
      const bulk = assignBulkStaffSparesSchema.safeParse({
        staffMemberId: staffA,
        items: [{ sparePartId: spareA, quantity: 2 }],
        idempotencyKey: 'issue-key-1',
      });
      assert.equal(bulk.success, true);

      const retDamaged = returnStaffSpareSchema.safeParse({
        staffMemberId: staffA,
        sparePartId: spareA,
        quantity: 1,
        condition: 'Damaged',
      });
      assert.equal(retDamaged.success, true);

      const retBad = returnStaffSpareSchema.safeParse({
        staffMemberId: staffA,
        sparePartId: spareA,
        quantity: 1,
        condition: 'Unknown',
      });
      assert.equal(retBad.success, false);

      const consume = consumeStaffSpareSchema.safeParse({
        staffMemberId: staffA,
        sparePartId: spareA,
        quantity: 1,
        serviceRequestId: '77777777-7777-4777-8777-777777777777',
      });
      assert.equal(consume.success, true);
    });

    it('excludes Damaged returns from sellable org store stock while decrementing staff trunk', async () => {
      const env = createMockEnvironment({
        trunk: [
          {
            staffSparePartId: '88888888-8888-4888-8888-888888888888',
            organizationId: orgA,
            staffMemberId: staffA,
            sparePartId: spareA,
            quantity: 5,
          },
        ],
      });
      (dbConfig as any).transaction = async (cb: any) => cb(env.mockManager);

      const service = new StaffSparesService(new StaffSparesRepository());
      const storeBefore = env.spareList.find((s) => s.sparePartId === spareA)!.stock;

      await service.returnSparePart(
        {
          staffMemberId: staffA,
          sparePartId: spareA,
          quantity: 2,
          condition: 'Damaged',
        },
        orgA,
        userAdmin,
      );

      const storeAfter = env.spareList.find((s) => s.sparePartId === spareA)!.stock;
      const trunkAfter = env.trunkList.find((t) => t.sparePartId === spareA)!.quantity;
      assert.equal(trunkAfter, 3);
      assert.equal(storeAfter, storeBefore);
    });
  });
});
