import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { dbConfig, initializeDatabase } from '../../config/db';
import { Organization } from '../../models/entities/organization';
import { Customer } from '../../models/entities/customer';
import { SparePart } from '../../models/entities/spare-part';
import { CustomerSparePart } from '../../models/entities/customer-spare-part';
import { ExchangeTransaction } from '../../models/entities/exchange-transaction';
import { SalesOrderRepository } from '../sales-orders/sales-order.repository';
import { unixSeconds } from '../../utils/unix-time';

describe('Customer Spares & PR #57 - Live PostgreSQL Integration Tests', () => {
  const runTag = randomUUID().slice(0, 8);
  const orgId = randomUUID();
  const custId = randomUUID();
  const unitId = randomUUID();
  const spareNoDueId = randomUUID();
  const spare12MoId = randomUUID();
  const userId = randomUUID();

  let isDbConnected = false;

  const cleanupTables = [
    'inventory_transactions',
    'customer_spare_parts',
    'exchange_transactions',
    'sales_order_payments',
    'sales_order_items',
    'sales_orders',
    'spare_parts',
    'units',
    'customers',
    'organization_code_sequences',
    'organizations',
  ] as const;

  async function cleanup() {
    if (!isDbConnected) return;
    for (const table of cleanupTables) {
      await dbConfig.query(`DELETE FROM ${table} WHERE organization_id = $1`, [orgId]);
    }
  }

  async function cleanupSalesOrder(orderId: string) {
    if (!isDbConnected) return;
    await dbConfig.query(`DELETE FROM sales_order_payments WHERE organization_id = $1 AND sales_order_id = $2`, [orgId, orderId]);
    await dbConfig.query(`DELETE FROM customer_spare_parts WHERE organization_id = $1 AND sales_order_id = $2`, [orgId, orderId]);
    await dbConfig.query(`DELETE FROM inventory_transactions WHERE organization_id = $1 AND reference_id = $2`, [orgId, orderId]);
    await dbConfig.query(`DELETE FROM sales_order_items WHERE organization_id = $1 AND sales_order_id = $2`, [orgId, orderId]);
    await dbConfig.query(`DELETE FROM sales_orders WHERE organization_id = $1 AND sales_order_id = $2`, [orgId, orderId]);
  }

  before(async () => {
    try {
      await initializeDatabase();
      isDbConnected = dbConfig.isInitialized;
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      if (process.env.REQUIRE_DB === 'true') {
        throw new Error(`[Customer Spares Integration Test] Database required: ${msg}`);
      }
      console.warn('[Customer Spares Integration Test] Database unavailable, skipping:', msg);
      return;
    }
    if (!isDbConnected) return;

    await cleanup();
    const now = unixSeconds();

    try {
      await dbConfig.getRepository(Organization).save({
        organizationId: orgId,
        name: 'Spares IT Org',
        slug: `spares-it-${runTag}`,
        isActive: true,
        createdDate: now,
        updatedDate: now,
      });

      await dbConfig.query(
        `INSERT INTO units (unit_id, organization_id, code, name, is_active, created_date, updated_date)
         VALUES ($1, $2, $3, 'PCS', true, $4, $4)`,
        [unitId, orgId, `UNT-${runTag}`, now]
      );

      await dbConfig.getRepository(Customer).save({
        customerId: custId,
        organizationId: orgId,
        code: `CUS-SPR-${runTag}`,
        name: 'Spares IT Customer',
        phone: '9876500001',
        status: 'Active',
        isGuest: false,
        isDeleted: false,
        createdDate: now,
        updatedDate: now,
      });

      const spareRepo = dbConfig.getRepository(SparePart);
      await spareRepo.save([
        spareRepo.create({
          sparePartId: spareNoDueId,
          organizationId: orgId,
          code: `SPR-ND-${runTag}`,
          name: `Compressor No Renewal ${runTag}`,
          sku: `SKU-ND-${runTag}`,
          unitId,
          mrp: 3000,
          sellPrice: 2800,
          cost: 2000,
          stock: 50,
          reorderLevel: 5,
          negativeStockAllowed: false,
          renewalMonths: null,
          renewalType: null,
          isActive: true,
          createdDate: now,
          updatedDate: now,
        }),
        spareRepo.create({
          sparePartId: spare12MoId,
          organizationId: orgId,
          code: `SPR-12M-${runTag}`,
          name: `RO Membrane 12M ${runTag}`,
          sku: `SKU-12M-${runTag}`,
          unitId,
          mrp: 1500,
          sellPrice: 1400,
          cost: 900,
          stock: 50,
          reorderLevel: 5,
          negativeStockAllowed: false,
          renewalMonths: 12,
          renewalType: 'Time-based',
          isActive: true,
          createdDate: now,
          updatedDate: now,
        }),
      ]);
    } catch (err) {
      await cleanup();
      throw err;
    }
  });

  after(async () => {
    if (!isDbConnected) return;
    await cleanup();

    for (const table of cleanupTables) {
      const rows = await dbConfig.query(
        `SELECT COUNT(*)::int AS cnt FROM ${table} WHERE organization_id = $1`,
        [orgId]
      );
      assert.equal(rows[0].cnt, 0, `${table} must have zero leftover rows for org ${orgId}`);
    }
  });

  it('should track completed walk-in sales order spare parts without hardcoded due date and prevent duplicates on re-completion', async (t) => {
    if (!isDbConnected) return t.skip('PostgreSQL unavailable');

    const repo = new SalesOrderRepository();
    const now = unixSeconds();
    const orderDate = 1795600000; // 2026-11-25

    let created: Awaited<ReturnType<SalesOrderRepository['create']>> | null = null;
    try {
      created = await repo.create(
      orgId,
      null as unknown as string,
      now,
      {
        customerId: null,
        customerName: 'Walk-in Spare Buyer',
        customerPhone: '9888877777',
        customerGstin: null,
        orderDate,
        grossAmount: 4200,
        discountAmount: 0,
        taxableAmount: 4200,
        taxAmount: 0,
        cgstAmount: 0,
        sgstAmount: 0,
        igstAmount: 0,
        otherCharges: 0,
        roundOff: 0,
        grandTotal: 4200,
        status: 'Completed',
        notes: 'Walk-in counter spare sale',
        items: [
          {
            itemType: 'spare_part',
            productId: null,
            sparePartId: spareNoDueId,
            serviceTypeId: null,
            itemName: 'Compressor No Renewal',
            sku: 'SKU-NO-DUE',
            hsn: '8414',
            taxId: null,
            quantity: 1,
            unitPrice: 2800,
            unitMrp: 3000,
            discountAmount: 0,
            gstRate: 0,
            taxableAmount: 2800,
            taxAmount: 0,
            lineTotal: 2800,
          },
          {
            itemType: 'spare_part',
            productId: null,
            sparePartId: spare12MoId,
            serviceTypeId: null,
            itemName: 'RO Membrane 12M',
            sku: 'SKU-12MO',
            hsn: '8421',
            taxId: null,
            quantity: 1,
            unitPrice: 1400,
            unitMrp: 1500,
            discountAmount: 0,
            gstRate: 0,
            taxableAmount: 1400,
            taxAmount: 0,
            lineTotal: 1400,
          },
        ],
        payments: [],
      }
    );

    const cspRepo = dbConfig.getRepository(CustomerSparePart);
    const trackedRows = await cspRepo.find({
      where: { organizationId: orgId, salesOrderId: created.salesOrderId, isDeleted: false },
    });

    assert.equal(trackedRows.length, 2);

    const noDueRow = trackedRows.find((r) => r.sparePartId === spareNoDueId);
    const due12Row = trackedRows.find((r) => r.sparePartId === spare12MoId);
    assert.ok(noDueRow);
    assert.ok(due12Row);

    assert.equal(noDueRow.customerId, null);
    assert.equal(noDueRow.customerType, 'Walk-in');
    assert.equal(noDueRow.sourceType, 'sales_billing');
    assert.equal(noDueRow.replacementDueDate, null, 'Unconfigured spare must NOT have a hardcoded 6-month due date');
    assert.equal(noDueRow.warrantyMonths, null);

    assert.equal(due12Row.warrantyMonths, 12);
    assert.ok(due12Row.replacementDueDate, '12-month configured spare must compute replacementDueDate');

    // Re-running autoCreateTrackedSpareParts must be idempotent (zero duplicates)
    await (repo as unknown as {
      autoCreateTrackedSpareParts: (
        m: unknown,
        o: string,
        h: unknown,
        c: null,
        n: number,
        u: string
      ) => Promise<void>;
    }).autoCreateTrackedSpareParts(dbConfig.manager, orgId, created, null, now, userId);

      const afterRetryRows = await cspRepo.find({
        where: { organizationId: orgId, salesOrderId: created.salesOrderId, isDeleted: false },
      });
      assert.equal(afterRetryRows.length, 2, 'Duplicate customer_spare_parts rows must not be created');
    } finally {
      if (created?.salesOrderId) {
        await cleanupSalesOrder(created.salesOrderId);
      }
    }
  });

  it('should set customer_id = NULL on customer_spare_parts and exchange_transactions when customer is deleted (ON DELETE SET NULL)', async (t) => {
    if (!isDbConnected) return t.skip('PostgreSQL unavailable');

    const now = unixSeconds();
    const delCustId = randomUUID();
    let createdCspId: string | null = null;
    let createdExchId: string | null = null;

    try {
      await dbConfig.getRepository(Customer).save({
        customerId: delCustId,
        organizationId: orgId,
        code: `CUS-DEL-${randomUUID().slice(0, 8)}`,
        name: 'Customer To Delete',
        phone: '9876500099',
        status: 'Active',
        isGuest: false,
        isDeleted: false,
        createdDate: now,
        updatedDate: now,
      });

      const csp = await dbConfig.getRepository(CustomerSparePart).save({
        organizationId: orgId,
        customerId: delCustId,
        customerName: 'Customer To Delete',
        customerPhone: '9876500099',
        customerType: 'Onboarded',
        sourceType: 'direct_sale',
        sparePartId: spareNoDueId,
        partName: 'Compressor No Renewal',
        partCode: 'SPR-NO-DUE',
        partCategory: 'Spare Part',
        quantity: 1,
        unitPrice: 2800,
        totalPrice: 2800,
        mappingType: 'DIRECT_SALE',
        saleDate: '2026-11-25',
        replacementDueDate: null,
        status: 'Installed',
        isDeleted: false,
        createdDate: now,
        updatedDate: now,
      });
      createdCspId = csp.customerSparePartId;

      const exch = await dbConfig.getRepository(ExchangeTransaction).save({
        organizationId: orgId,
        customerId: delCustId,
        exchangeProductName: 'Old Purifier',
        offerPrice: 1500,
        status: 'Received',
        isDeleted: false,
        createdDate: now,
        updatedDate: now,
      });
      createdExchId = exch.exchangeTransactionId;

      // Delete the customer row
      await dbConfig.query(`DELETE FROM customers WHERE customer_id = $1`, [delCustId]);

      const reloadedCsp = await dbConfig.getRepository(CustomerSparePart).findOne({
        where: { customerSparePartId: csp.customerSparePartId },
      });
      const reloadedExch = await dbConfig.getRepository(ExchangeTransaction).findOne({
        where: { exchangeTransactionId: exch.exchangeTransactionId },
      });

      assert.ok(reloadedCsp, 'customer_spare_parts row must survive customer deletion');
      assert.equal(reloadedCsp.customerId, null, 'customer_spare_parts.customer_id must be SET NULL');
      assert.ok(reloadedExch, 'exchange_transactions row must survive customer deletion');
      assert.equal(reloadedExch.customerId, null, 'exchange_transactions.customer_id must be SET NULL');
    } finally {
      if (createdCspId) {
        await dbConfig.query(
          `DELETE FROM customer_spare_parts WHERE organization_id = $1 AND customer_spare_part_id = $2`,
          [orgId, createdCspId]
        );
      }
      if (createdExchId) {
        await dbConfig.query(
          `DELETE FROM exchange_transactions WHERE organization_id = $1 AND exchange_transaction_id = $2`,
          [orgId, createdExchId]
        );
      }
      await dbConfig.query(
        `DELETE FROM customers WHERE organization_id = $1 AND customer_id = $2`,
        [orgId, delCustId]
      );
    }
  });

  it('should create customer_spare_parts exactly once for Onboarded, Service Guest, and Walk-in completed sales orders', async (t) => {
    if (!isDbConnected) return t.skip('PostgreSQL unavailable');

    const repo = new SalesOrderRepository();
    const now = unixSeconds();
    const guestCustId = randomUUID();
    const guestCode = `CUS-GST-${randomUUID().slice(0, 8)}`;
    const createdOrderIds: string[] = [];

    try {
      await dbConfig.getRepository(Customer).save({
        customerId: guestCustId,
        organizationId: orgId,
        code: guestCode,
        name: 'Service Guest Buyer',
        phone: '9876500077',
        status: 'Active',
        isGuest: true,
        isDeleted: false,
        createdDate: now,
        updatedDate: now,
      });

      const onboardedOrder = await repo.create(orgId, null as unknown as string, now, {
        customerId: custId,
        customerName: 'Spares IT Customer',
        customerPhone: '9876500001',
        customerGstin: null,
        orderDate: now,
        grossAmount: 1400,
        discountAmount: 0,
        taxableAmount: 1400,
        taxAmount: 0,
        cgstAmount: 0,
        sgstAmount: 0,
        igstAmount: 0,
        otherCharges: 0,
        roundOff: 0,
        grandTotal: 1400,
        status: 'Completed',
        notes: 'Onboarded spare order',
        items: [
          {
            itemType: 'spare_part',
            productId: null,
            sparePartId: spare12MoId,
            serviceTypeId: null,
            itemName: `RO Membrane 12M ${runTag}`,
            sku: `SKU-12M-${runTag}`,
            hsn: '8421',
            taxId: null,
            quantity: 1,
            unitPrice: 1400,
            unitMrp: 1500,
            discountAmount: 0,
            gstRate: 0,
            taxableAmount: 1400,
            taxAmount: 0,
            lineTotal: 1400,
          },
        ],
        payments: [],
      });
      createdOrderIds.push(onboardedOrder.salesOrderId);

      const guestOrder = await repo.create(orgId, null as unknown as string, now, {
        customerId: guestCustId,
        customerName: 'Service Guest Buyer',
        customerPhone: '9876500077',
        customerGstin: null,
        orderDate: now,
        grossAmount: 2800,
        discountAmount: 0,
        taxableAmount: 2800,
        taxAmount: 0,
        cgstAmount: 0,
        sgstAmount: 0,
        igstAmount: 0,
        otherCharges: 0,
        roundOff: 0,
        grandTotal: 2800,
        status: 'Completed',
        notes: 'Service Guest spare order',
        items: [
          {
            itemType: 'spare_part',
            productId: null,
            sparePartId: spareNoDueId,
            serviceTypeId: null,
            itemName: `Compressor No Renewal ${runTag}`,
            sku: `SKU-ND-${runTag}`,
            hsn: '8414',
            taxId: null,
            quantity: 1,
            unitPrice: 2800,
            unitMrp: 3000,
            discountAmount: 0,
            gstRate: 0,
            taxableAmount: 2800,
            taxAmount: 0,
            lineTotal: 2800,
          },
        ],
        payments: [],
      });
      createdOrderIds.push(guestOrder.salesOrderId);

      const walkInOrder = await repo.create(orgId, null as unknown as string, now, {
        customerId: null,
        customerName: 'Walk-in Test Buyer',
        customerPhone: '9876500088',
        customerGstin: null,
        orderDate: now,
        grossAmount: 2800,
        discountAmount: 0,
        taxableAmount: 2800,
        taxAmount: 0,
        cgstAmount: 0,
        sgstAmount: 0,
        igstAmount: 0,
        otherCharges: 0,
        roundOff: 0,
        grandTotal: 2800,
        status: 'Completed',
        notes: 'Walk-in spare order',
        items: [
          {
            itemType: 'spare_part',
            productId: null,
            sparePartId: spareNoDueId,
            serviceTypeId: null,
            itemName: `Compressor No Renewal ${runTag}`,
            sku: `SKU-ND-${runTag}`,
            hsn: '8414',
            taxId: null,
            quantity: 1,
            unitPrice: 2800,
            unitMrp: 3000,
            discountAmount: 0,
            gstRate: 0,
            taxableAmount: 2800,
            taxAmount: 0,
            lineTotal: 2800,
          },
        ],
        payments: [],
      });
      createdOrderIds.push(walkInOrder.salesOrderId);

      const cspRepo = dbConfig.getRepository(CustomerSparePart);
      const onboardedRows = await cspRepo.find({
        where: { organizationId: orgId, salesOrderId: onboardedOrder.salesOrderId, isDeleted: false },
      });
      const guestRows = await cspRepo.find({
        where: { organizationId: orgId, salesOrderId: guestOrder.salesOrderId, isDeleted: false },
      });
      const walkInRows = await cspRepo.find({
        where: { organizationId: orgId, salesOrderId: walkInOrder.salesOrderId, isDeleted: false },
      });

      assert.equal(onboardedRows.length, 1);
      assert.equal(onboardedRows[0].customerType, 'Onboarded');
      assert.equal(onboardedRows[0].customerId, custId);

      assert.equal(guestRows.length, 1);
      assert.equal(guestRows[0].customerType, 'Service Guest');
      assert.equal(guestRows[0].customerId, guestCustId);
      assert.equal(guestRows[0].replacementDueDate, null);

      assert.equal(walkInRows.length, 1);
      assert.equal(walkInRows[0].customerType, 'Walk-in');
      assert.equal(walkInRows[0].customerId, null);
      assert.equal(walkInRows[0].replacementDueDate, null);
    } finally {
      for (const orderId of createdOrderIds) {
        await cleanupSalesOrder(orderId);
      }
      await dbConfig.query(`DELETE FROM customers WHERE organization_id = $1 AND customer_id = $2`, [orgId, guestCustId]);
    }
  });
});
