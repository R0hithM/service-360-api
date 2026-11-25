import { describe, it, before, after } from 'node:test';
import assert from 'node:assert';
import { dbConfig, initializeDatabase } from '../../config/db';
import { CustomerServiceRequestService } from './customer-service-request.service';
import { CustomerServiceRequest } from '../../models/entities/customer-service-request';
import { Customer } from '../../models/entities/customer';
import { StaffMember } from '../../models/entities/staff-member';
import { SparePart } from '../../models/entities/spare-part';
import { StaffSparePart } from '../../models/entities/staff-spare-part';
import { StaffSpareTransfer } from '../../models/entities/staff-spare-transfer';
import { InventoryTransaction } from '../../models/entities/inventory-transaction';
import { CustomerSparePart } from '../../models/entities/customer-spare-part';
import { Invoice } from '../../models/entities/invoice';
import { Role } from '../../models/entities/role';
import { Unit } from '../../models/entities/simple-masters';
import { Organization } from '../../models/entities/organization';
import { ApiError } from '../../models/api-error';
import { unixSeconds } from '../../utils/unix-time';

describe('Customer Service Request - Live PostgreSQL Integration Tests', () => {
  const service = new CustomerServiceRequestService();
  const testOrgId = 'a1b2c3d4-e5f6-4a1b-8c2d-3e4f5a6b7c8d';
  const testRoleId = 'b1c2d3e4-f5a6-4b1c-8d2e-3f4a5b6c7d8e';
  const testUnitId = 'e1f2a3b4-c5d6-4e1f-8a2b-3c4d5e6f7a8b';
  const testTechId = 'b2c3d4e5-f6a1-4b2c-9d3e-4f5a6b7c8d9e';
  const testCustomerId = 'c3d4e5f6-a1b2-4c3d-ae4f-5a6b7c8d9e0f';
  const testSpareId = 'd4e5f6a1-b2c3-4d4e-bf5a-6b7c8d9e0f1a';
  const testSrId1 = 'e5f6a1b2-c3d4-4e5f-8a6b-7c8d9e0f1a2b';
  const testSrId2 = 'f6a1b2c3-d4e5-4f6a-9b7c-8d9e0f1a2b3c';

  let isDbConnected = false;

  before(async () => {
    try {
      await initializeDatabase();
      isDbConnected = dbConfig.isInitialized;
    } catch (err: any) {
      if (process.env.REQUIRE_DB === 'true') {
        throw new Error(`[PostgreSQL Integration Test] Database required (REQUIRE_DB=true) but unavailable: ${err.message}`);
      }
      console.warn('[PostgreSQL Integration Test] Database unavailable, skipping integration tests:', err.message);
      return;
    }

    if (!isDbConnected) return;

    const now = unixSeconds();

    // 1. Clean existing test org artifacts if any
    await cleanupTestData();

    // 2. Seed test tenant records
    const orgRepo = dbConfig.getRepository(Organization);
    await orgRepo.save(
      orgRepo.create({
        organizationId: testOrgId,
        name: 'Integration Test Org',
        slug: 'it-org-' + Date.now(),
        isActive: true,
        createdDate: now,
        updatedDate: now,
      })
    );

    const roleRepo = dbConfig.getRepository(Role);
    await roleRepo.save(
      roleRepo.create({
        roleId: testRoleId,
        organizationId: testOrgId,
        name: 'Integration Field Technician',
        isSystem: true,
        isActive: true,
        createdDate: now,
        updatedDate: now,
      } as any)
    );

    const staffRepo = dbConfig.getRepository(StaffMember);
    await staffRepo.save(
      staffRepo.create({
        staffMemberId: testTechId,
        organizationId: testOrgId,
        code: 'STF-INT-1',
        name: 'Integration Technician Rajesh',
        phone: '9845099881',
        email: 'rajesh.it@test.com',
        staffType: 'Field Agent',
        roleId: testRoleId,
        isActive: true,
        isDeleted: false,
        createdDate: now,
        updatedDate: now,
      } as any)
    );

    const customerRepo = dbConfig.getRepository(Customer);
    await customerRepo.save(
      customerRepo.create({
        customerId: testCustomerId,
        organizationId: testOrgId,
        code: 'CUS-INT-1',
        name: 'Integration Test Customer',
        phone: '9876500112',
        address: '100 Feet Road, Indiranagar',
        customerSegment: 'B2C',
        isGuest: false,
        status: 'Active',
        isDeleted: false,
        createdDate: now,
        updatedDate: now,
      } as any)
    );

    const unitRepo = dbConfig.getRepository(Unit);
    await unitRepo.save(
      unitRepo.create({
        unitId: testUnitId,
        organizationId: testOrgId,
        code: 'PCS',
        name: 'Pieces',
        isActive: true,
        createdDate: now,
        updatedDate: now,
      } as any)
    );

    const spareRepo = dbConfig.getRepository(SparePart);
    await spareRepo.save(
      spareRepo.create({
        sparePartId: testSpareId,
        organizationId: testOrgId,
        unitId: testUnitId,
        name: 'Dual Stage Carbon Block Filter',
        code: 'SP-CBF-01',
        sku: 'CBF-01',
        stock: 20,
        sellPrice: 650,
        mrp: 750,
        negativeStockAllowed: false,
        renewalMonths: 6,
        isActive: true,
        createdDate: now,
        updatedDate: now,
      } as any)
    );

    const sspRepo = dbConfig.getRepository(StaffSparePart);
    await sspRepo.save(
      sspRepo.create({
        organizationId: testOrgId,
        staffMemberId: testTechId,
        sparePartId: testSpareId,
        quantity: 5,
        createdDate: now,
        updatedDate: now,
      })
    );

    const csrRepo = dbConfig.getRepository(CustomerServiceRequest);
    await csrRepo.save(
      csrRepo.create({
        serviceRequestId: testSrId1,
        organizationId: testOrgId,
        requestNumber: 'SR-INT-001',
        customerId: testCustomerId,
        serviceCategory: 'Purifier Service',
        serviceType: 'Paid Service',
        serviceLocation: 'Indiranagar, Bangalore',
        scheduledDate: '2026-11-24',
        timeSlot: 'Morning',
        priority: 'High',
        technicianId: testTechId,
        technicianName: 'Integration Technician Rajesh',
        status: 'Assigned',
        complaintRemarks: 'Filter choked, poor water flow',
        isDeleted: false,
        createdDate: now,
        updatedDate: now,
      })
    );

    await csrRepo.save(
      csrRepo.create({
        serviceRequestId: testSrId2,
        organizationId: testOrgId,
        requestNumber: 'SR-INT-002',
        customerId: testCustomerId,
        serviceCategory: 'Purifier Service',
        serviceType: 'Paid Service',
        serviceLocation: 'Indiranagar, Bangalore',
        scheduledDate: '2026-11-24',
        timeSlot: 'Afternoon',
        priority: 'Medium',
        technicianId: testTechId,
        technicianName: 'Integration Technician Rajesh',
        status: 'Assigned',
        complaintRemarks: 'General checkup',
        isDeleted: false,
        createdDate: now,
        updatedDate: now,
      })
    );
  });

  after(async () => {
    if (isDbConnected) {
      await cleanupTestData();
    }
  });

  async function cleanupTestData() {
    try {
      await dbConfig.query(`DELETE FROM staff_spare_transfers WHERE organization_id = $1`, [testOrgId]);
      await dbConfig.query(`DELETE FROM inventory_transactions WHERE organization_id = $1`, [testOrgId]);
      await dbConfig.query(`DELETE FROM customer_spare_parts WHERE organization_id = $1`, [testOrgId]);
      await dbConfig.query(`DELETE FROM invoice_payments WHERE organization_id = $1`, [testOrgId]);
      await dbConfig.query(`DELETE FROM due_payments WHERE organization_id = $1`, [testOrgId]);
      await dbConfig.query(`DELETE FROM invoices WHERE organization_id = $1`, [testOrgId]);
      await dbConfig.query(`DELETE FROM staff_spare_parts WHERE organization_id = $1`, [testOrgId]);
      await dbConfig.query(`DELETE FROM customer_service_requests WHERE organization_id = $1`, [testOrgId]);
      await dbConfig.query(`DELETE FROM spare_parts WHERE organization_id = $1`, [testOrgId]);
      await dbConfig.query(`DELETE FROM units WHERE organization_id = $1`, [testOrgId]);
      await dbConfig.query(`DELETE FROM customers WHERE organization_id = $1`, [testOrgId]);
      await dbConfig.query(`DELETE FROM staff_members WHERE organization_id = $1`, [testOrgId]);
      await dbConfig.query(`DELETE FROM roles WHERE organization_id = $1`, [testOrgId]);
      await dbConfig.query(`DELETE FROM organization_code_sequences WHERE organization_id = $1`, [testOrgId]);
      await dbConfig.query(`DELETE FROM organizations WHERE organization_id = $1`, [testOrgId]);
    } catch {
      // Ignore cleanup errors
    }
  }

  it('should execute end-to-end completeAndClose against real PostgreSQL with row locking and schema parity', async (t) => {
    if (!isDbConnected) {
      t.skip('Database unavailable');
      return;
    }

    const result = await service.completeAndClose(testOrgId, testSrId1, {
      workVerified: true,
      verificationRemarks: 'Filter installed and verified with TDS meter',
      usedParts: [
        {
          sparePartId: testSpareId,
          source: 'trunk',
          quantity: 2,
          unitPrice: 650,
        },
      ],
      labourFee: 300,
      taxMode: 'included',
      customerPaidAmount: 1600,
      customerPaymentMode: 'Cash',
      cashHandedOver: 1600,
      officeVerifiedCash: 1600,
      verifiedBy: 'Office Lead Priya',
      billDate: '2026-11-24',
    });

    // 1. Assert Service DTO response
    assert.strictEqual(result.status, 'Completed');
    assert.strictEqual(result.totalCharges, 1600);
    assert.strictEqual(result.customerPaidAmount, 1600);
    assert.strictEqual(result.customerBalanceDue, 0);
    assert.strictEqual(result.officeVerifiedCash, 1600);
    assert.ok(result.manualBillNumber?.startsWith('MB-'));

    // 2. Direct PostgreSQL DB assertions
    const csr = await dbConfig.getRepository(CustomerServiceRequest).findOne({
      where: { serviceRequestId: testSrId1 },
    });
    assert.strictEqual(csr?.status, 'Completed');
    assert.strictEqual(Number(csr?.officeVerifiedCash), 1600);
    assert.strictEqual(Number(csr?.totalCharges), 1600);

    // 3. Trunk stock deduction assertion in PostgreSQL
    const ssp = await dbConfig.getRepository(StaffSparePart).findOne({
      where: { organizationId: testOrgId, staffMemberId: testTechId, sparePartId: testSpareId },
    });
    assert.strictEqual(ssp?.quantity, 3); // 5 - 2 = 3

    // 4. StaffSpareTransfer CONSUME assertion in PostgreSQL
    const transfer = await dbConfig.getRepository(StaffSpareTransfer).findOne({
      where: { organizationId: testOrgId, referenceId: testSrId1 },
    });
    assert.ok(transfer);
    assert.strictEqual(transfer?.transferType, 'CONSUME');
    assert.strictEqual(transfer?.quantity, 2);

    // 5. InventoryTransaction TRUNK_CONSUME assertion in PostgreSQL
    const invTx = await dbConfig.getRepository(InventoryTransaction).findOne({
      where: { organizationId: testOrgId, referenceId: testSrId1 },
    });
    assert.ok(invTx);
    assert.strictEqual(invTx?.transactionType, 'TRUNK_CONSUME');
    assert.strictEqual(invTx?.quantityOut, 2);

    // 6. Invoice assertion in PostgreSQL
    const invoice = await dbConfig.getRepository(Invoice).findOne({
      where: { organizationId: testOrgId, invoiceNumber: result.manualBillNumber! },
    });
    assert.ok(invoice);
    assert.strictEqual(invoice?.status, 'Paid');
    assert.strictEqual(Number(invoice?.grandTotal), 1600);
  });

  it('should reject repeated closure on the completed row (pessimistic lock guard)', async (t) => {
    if (!isDbConnected) {
      t.skip('Database unavailable');
      return;
    }

    await assert.rejects(
      async () => {
        await service.completeAndClose(testOrgId, testSrId1, {
          workVerified: true,
          labourFee: 500,
          customerPaidAmount: 500,
          customerPaymentMode: 'Cash',
          verifiedBy: 'Office Staff',
        });
      },
      (err: any) => {
        assert.ok(err instanceof ApiError);
        assert.ok(err.message.includes('Service request is already marked Completed'));
        return true;
      }
    );
  });

  it('should roll back PostgreSQL transaction completely when inventory is insufficient (two-phase validation)', async (t) => {
    if (!isDbConnected) {
      t.skip('Database unavailable');
      return;
    }

    // Attempt closure on SR-2 requesting 50 units (only 20 in store, 3 in trunk)
    await assert.rejects(
      async () => {
        await service.completeAndClose(testOrgId, testSrId2, {
          workVerified: true,
          usedParts: [
            {
              sparePartId: testSpareId,
              source: 'store',
              quantity: 50, // exceeds available 20
              unitPrice: 650,
            },
          ],
          labourFee: 200,
          verifiedBy: 'Staff',
        });
      },
      (err: any) => {
        assert.ok(err instanceof ApiError);
        assert.ok(err.message.includes('Insufficient store stock'));
        return true;
      }
    );

    // Invariant Verification: PostgreSQL transaction was completely rolled back
    const sr = await dbConfig.getRepository(CustomerServiceRequest).findOne({
      where: { serviceRequestId: testSrId2 },
    });
    assert.strictEqual(sr?.status, 'Assigned', 'SR status must still be Assigned');

    const spare = await dbConfig.getRepository(SparePart).findOne({
      where: { sparePartId: testSpareId },
    });
    assert.strictEqual(spare?.stock, 20, 'Store stock must remain at 20');

    const ssp = await dbConfig.getRepository(StaffSparePart).findOne({
      where: { organizationId: testOrgId, staffMemberId: testTechId, sparePartId: testSpareId },
    });
    assert.strictEqual(ssp?.quantity, 3, 'Trunk stock must remain at 3');

    const uncreatedInvoice = await dbConfig.getRepository(Invoice).findOne({
      where: { organizationId: testOrgId, invoiceNumber: 'SR-INT-002' },
    });
    assert.strictEqual(uncreatedInvoice, null, 'No invoice must have been created');
  });
});
