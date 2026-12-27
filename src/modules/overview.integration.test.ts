import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import { dbConfig, initializeDatabase } from '../config/db';
import { Customer } from '../models/entities/customer';
import { CustomerServiceRequest } from '../models/entities/customer-service-request';
import { Invoice } from '../models/entities/invoice';
import { Organization } from '../models/entities/organization';
import { PurchaseOrder } from '../models/entities/purchase-order';
import { SalesOrder } from '../models/entities/sales-order';
import { unixSeconds } from '../utils/unix-time';
import amcContractsRouter from './amc-contracts/amc-contract.router';
import complaintRouter from './complaints/complaint.router';
import creditNotesRouter from './credit-notes/credit-notes.router';
import customerServiceRequestsRouter from './customer-service-requests/customer-service-request.router';
import customerSparesRouter from './customer-spares/customer-spares.router';
import customerWarrantiesRouter from './customer-warranties/customer-warranty.router';
import customersRouter from './customers/customers.router';
import expenseRouter from './expenses/expense.router';
import followUpsRouter from './follow-ups/follow-ups.router';
import inventoryRouter from './inventory/inventory.router';
import invoicesRouter from './invoices/invoices.router';
import leadsRouter from './leads/leads.router';
import mastersRouter from './masters/masters.router';
import orderRequestsRouter from './order-requests/order-request.router';
import purchaseOrdersRouter from './purchase-orders/purchase-orders.router';
import quotationsRouter from './quotations/quotations.router';
import referralsRouter from './referrals/referrals.router';
import salesOrdersRouter from './sales-orders/sales-orders.router';
import staffRouter from './staff/staff.router';

describe('Overview Endpoints - Envelope, Isolation, Route Order & Exclusions', () => {
  const orgA = '99990000-2222-4222-8222-222200000001';
  const orgB = '99990000-2222-4222-8222-222200000002';
  const userId = '99990000-2222-4222-8222-222200000099';
  let isDbConnected = false;

  async function cleanup() {
    if (!isDbConnected) return;
    for (const orgId of [orgA, orgB]) {
      await dbConfig.getRepository(CustomerServiceRequest).delete({ organizationId: orgId });
      await dbConfig.getRepository(Invoice).delete({ organizationId: orgId });
      await dbConfig.getRepository(SalesOrder).delete({ organizationId: orgId });
      await dbConfig.getRepository(PurchaseOrder).delete({ organizationId: orgId });
      await dbConfig.getRepository(Customer).delete({ organizationId: orgId });
    }
  }

  function createTestApp(orgId: string) {
    const app = express();
    app.use(express.json());
    app.use((req, res, next) => {
      res.locals.user = { organizationId: orgId, userId, role: 'Admin' };
      req.headers['x-organization-id'] = orgId;
      next();
    });
    app.use('/api/amc-contracts', amcContractsRouter);
    app.use('/api/complaints', complaintRouter);
    app.use('/api/credit-notes', creditNotesRouter);
    app.use('/api/customer-service-requests', customerServiceRequestsRouter);
    app.use('/api/customer-spares', customerSparesRouter);
    app.use('/api/customer-warranties', customerWarrantiesRouter);
    app.use('/api/customers', customersRouter);
    app.use('/api/expenses', expenseRouter);
    app.use('/api/follow-ups', followUpsRouter);
    app.use('/api/inventory', inventoryRouter);
    app.use('/api/invoices', invoicesRouter);
    app.use('/api/leads', leadsRouter);
    app.use('/api/masters', mastersRouter);
    app.use('/api/order-requests', orderRequestsRouter);
    app.use('/api/purchase-orders', purchaseOrdersRouter);
    app.use('/api/quotations', quotationsRouter);
    app.use('/api/referrals', referralsRouter);
    app.use('/api/sales-orders', salesOrdersRouter);
    app.use('/api/staff', staffRouter);
    return app;
  }

  async function withServer<T>(orgId: string, fn: (baseUrl: string) => Promise<T>): Promise<T> {
    const app = createTestApp(orgId);
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, resolve));
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;
    try {
      return await fn(`http://127.0.0.1:${port}`);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }

  before(async () => {
    try {
      await initializeDatabase();
      isDbConnected = dbConfig.isInitialized;
    } catch {
      isDbConnected = false;
      return;
    }

    const now = unixSeconds();
    const orgRepo = dbConfig.getRepository(Organization);
    for (const [id, name, slug] of [
      [orgA, 'Overview Test Org A', 'overview-test-org-a'],
      [orgB, 'Overview Test Org B', 'overview-test-org-b'],
    ] as const) {
      if (!(await orgRepo.findOne({ where: { organizationId: id } }))) {
        await orgRepo.save(
          orgRepo.create({
            organizationId: id,
            name,
            slug,
            createdDate: now,
            updatedDate: now,
          }),
        );
      }
    }
    await cleanup();
  });

  after(async () => {
    await cleanup();
  });

  it('returns { success: true, data } without /:id route shadowing across all overview endpoints', async (t) => {
    if (!isDbConnected) {
      t.skip('PostgreSQL not available');
      return;
    }

    const endpoints = [
      '/api/amc-contracts/overview',
      '/api/complaints/overview',
      '/api/credit-notes/overview',
      '/api/customer-service-requests/management-overview',
      '/api/customer-service-requests/overview',
      '/api/customer-spares/overview',
      '/api/customer-warranties/overview',
      '/api/customers/overview',
      '/api/customers/guests/overview',
      '/api/expenses/overview',
      '/api/follow-ups/overview',
      '/api/inventory/overview',
      '/api/invoices/due-payments/overview',
      '/api/leads/overview',
      '/api/masters/suppliers/overview',
      '/api/order-requests/overview',
      '/api/purchase-orders/overview',
      '/api/quotations/overview',
      '/api/referrals/overview',
      '/api/sales-orders/overview',
      '/api/staff/overview',
    ];

    await withServer(orgA, async (base) => {
      for (const path of endpoints) {
        const res = await fetch(`${base}${path}`);
        assert.equal(res.status, 200, `${path} should return HTTP 200`);
        const json = (await res.json()) as { success?: boolean; data?: Record<string, unknown> };
        assert.equal(json.success, true, `${path} should return success: true`);
        assert.ok(json.data && typeof json.data === 'object', `${path} should return data object`);
        for (const [k, v] of Object.entries(json.data)) {
          assert.equal(typeof v, 'number', `${path} field ${k} should be a number`);
        }
      }
    });
  });

  it('enforces organization isolation and excludes draft/cancelled records from monetary totals', async (t) => {
    if (!isDbConnected) {
      t.skip('PostgreSQL not available');
      return;
    }

    const now = unixSeconds();
    const custRepo = dbConfig.getRepository(Customer);
    const csrRepo = dbConfig.getRepository(CustomerServiceRequest);
    const soRepo = dbConfig.getRepository(SalesOrder);
    const poRepo = dbConfig.getRepository(PurchaseOrder);
    const invRepo = dbConfig.getRepository(Invoice);

    const guestA = await custRepo.save(
      custRepo.create({
        organizationId: orgA,
        code: 'CUST-OV-A1',
        name: 'Guest A',
        phone: '9000000001',
        isGuest: true,
        productsCount: 2,
        totalSpent: 1500,
        status: 'Active',
        createdDate: now,
        updatedDate: now,
      }),
    );

    await csrRepo.save(
      csrRepo.create({
        organizationId: orgA,
        requestNumber: 'SR-OV-A1',
        customerId: guestA.customerId,
        customerType: 'Guest',
        serviceCategory: 'Paid Service',
        serviceType: 'Paid Service',
        serviceLocation: 'Test Location',
        scheduledDate: '2026-12-27',
        timeSlot: '10:00 AM - 12:00 PM',
        priority: 'Medium',
        status: 'Completed',
        completedDate: '2026-12-27',
        createdDate: now,
        updatedDate: now,
      }),
    );

    await soRepo.save([
      soRepo.create({
        organizationId: orgB,
        code: 'SO-OV-D1',
        customerName: 'Buyer Draft',
        orderDate: now,
        grandTotal: 5000,
        amountPaid: 0,
        balanceDue: 5000,
        status: 'Draft',
        createdDate: now,
        updatedDate: now,
      }),
      soRepo.create({
        organizationId: orgB,
        code: 'SO-OV-C1',
        customerName: 'Buyer Done',
        orderDate: now,
        grandTotal: 1200,
        amountPaid: 1200,
        balanceDue: 0,
        status: 'Completed',
        completedDate: now,
        createdDate: now,
        updatedDate: now,
      }),
    ]);

    await poRepo.save([
      poRepo.create({
        organizationId: orgB,
        code: 'PO-OV-D1',
        supplierName: 'Supplier Draft',
        poDate: now,
        grandTotal: 3000,
        amountPaid: 0,
        balanceDue: 3000,
        status: 'Draft',
        createdDate: now,
        updatedDate: now,
      }),
      poRepo.create({
        organizationId: orgB,
        code: 'PO-OV-C1',
        supplierName: 'Supplier Done',
        poDate: now,
        grandTotal: 2000,
        amountPaid: 1500,
        balanceDue: 500,
        status: 'Completed',
        completedDate: now,
        createdDate: now,
        updatedDate: now,
      }),
    ]);

    await invRepo.save([
      invRepo.create({
        organizationId: orgB,
        invoiceNumber: 'INV-OV-CAN1',
        customerName: 'Cancelled Client',
        invoiceCategory: 'Sales',
        sourceType: 'sales_order',
        invoiceDate: now,
        grandTotal: 900,
        amountPaid: 0,
        balanceDue: 900,
        status: 'Cancelled',
        createdDate: now,
        updatedDate: now,
      }),
      invRepo.create({
        organizationId: orgB,
        invoiceNumber: 'INV-OV-DUE1',
        customerName: 'Due Client',
        invoiceCategory: 'Sales',
        sourceType: 'sales_order',
        invoiceDate: now,
        grandTotal: 400,
        amountPaid: 0,
        balanceDue: 400,
        status: 'Pending',
        createdDate: now,
        updatedDate: now,
      }),
    ]);

    // Org A sees its guest; Org B does not
    await withServer(orgA, async (base) => {
      const res = await fetch(`${base}/api/customers/guests/overview`);
      const json = (await res.json()) as { success: boolean; data: { guestTotal: number } };
      assert.equal(json.data.guestTotal, 1);
    });

    await withServer(orgB, async (base) => {
      const guestRes = await fetch(`${base}/api/customers/guests/overview`);
      const guestJson = (await guestRes.json()) as { success: boolean; data: { guestTotal: number } };
      assert.equal(guestJson.data.guestTotal, 0);

      const soRes = await fetch(`${base}/api/sales-orders/overview`);
      const soJson = (await soRes.json()) as {
        success: boolean;
        data: {
          totalOrders: number;
          totalInvoiced: number;
          totalCollected: number;
          totalOutstanding: number;
          completedOrders: number;
        };
      };
      assert.deepEqual(soJson.data, {
        totalOrders: 2,
        totalInvoiced: 1200,
        totalCollected: 1200,
        totalOutstanding: 0,
        completedOrders: 1,
      });

      const poRes = await fetch(`${base}/api/purchase-orders/overview`);
      const poJson = (await poRes.json()) as {
        success: boolean;
        data: {
          pendingDelivery: number;
          totalSpent: number;
          totalCount: number;
          unpaidAmount: number;
        };
      };
      assert.deepEqual(poJson.data, {
        pendingDelivery: 1,
        totalSpent: 2000,
        totalCount: 2,
        unpaidAmount: 500,
      });

      const dueRes = await fetch(`${base}/api/invoices/due-payments/overview`);
      const dueJson = (await dueRes.json()) as {
        success: boolean;
        data: {
          totalDueCustomersCount: number;
          totalDueValue: number;
          totalOverdueValue: number;
        };
      };
      assert.equal(dueJson.data.totalDueCustomersCount, 1);
      assert.equal(dueJson.data.totalDueValue, 400);
    });
  });
});
