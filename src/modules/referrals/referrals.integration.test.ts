import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import { Container } from 'typedi';
import { dbConfig, initializeDatabase } from '../../config/db';
import { Customer } from '../../models/entities/customer';
import { CustomerProduct } from '../../models/entities/customer-product';
import { DuePayment } from '../../models/entities/due-payment';
import { Invoice } from '../../models/entities/invoice';
import { InvoicePayment } from '../../models/entities/invoice-payment';
import { Lead } from '../../models/entities/lead';
import { LeadFollowup } from '../../models/entities/lead-followup';
import { LeadLog } from '../../models/entities/lead-log';
import { LeadProduct } from '../../models/entities/lead-product';
import { LeadSource } from '../../models/entities/lead-source';
import { Organization } from '../../models/entities/organization';
import { Product } from '../../models/entities/product';
import { Referral } from '../../models/entities/referral';
import { ReferralCommission } from '../../models/entities/referral-commission';
import { ReferralPayout } from '../../models/entities/referral-payout';
import { LeadStatus, Unit } from '../../models/entities/simple-masters';
import { User } from '../../models/entities/user';
import { unixSeconds } from '../../utils/unix-time';
import { CustomerService } from '../customers/customer.service';
import invoicesRouter from '../invoices/invoices.router';
import { LeadService } from '../leads/lead.service';
import { PaymentsLedgerService } from '../payments/payments-ledger.service';
import referralsRouter from './referrals.router';

describe('Referrals & Combined Lead Source - Live PostgreSQL Integration Tests', () => {
  const orgId = '99990000-4444-4444-8444-444400009999';
  const userId = '99990000-4444-4444-8444-444400008888';
  let isDbConnected = false;
  let server: http.Server | null = null;
  let baseUrl = '';

  let leadSourceId = '';
  let leadStatusId = '';
  let unitId = '';
  let fixedProductId = '';
  let pctProductId = '';
  let disabledProductId = '';

  async function cleanup() {
    if (!isDbConnected) return;
    await dbConfig.getRepository(ReferralPayout).delete({ organizationId: orgId });
    await dbConfig.getRepository(ReferralCommission).delete({ organizationId: orgId });
    await dbConfig.getRepository(InvoicePayment).delete({ organizationId: orgId });
    await dbConfig.getRepository(DuePayment).delete({ organizationId: orgId });
    await dbConfig.getRepository(Invoice).delete({ organizationId: orgId });
    await dbConfig.getRepository(CustomerProduct).delete({ organizationId: orgId });
    await dbConfig.getRepository(LeadFollowup).delete({ organizationId: orgId });
    await dbConfig.getRepository(LeadLog).delete({ organizationId: orgId });
    await dbConfig.getRepository(LeadProduct).delete({ organizationId: orgId });
    // Leads and customers reference each other, so unlink them before deleting either.
    await dbConfig
      .getRepository(Customer)
      .update({ organizationId: orgId }, { sourceLeadId: null });
    await dbConfig.getRepository(Lead).delete({ organizationId: orgId });
    await dbConfig.getRepository(Customer).delete({ organizationId: orgId });
    await dbConfig.getRepository(Referral).delete({ organizationId: orgId });
    await dbConfig.getRepository(Product).delete({ organizationId: orgId });
    await dbConfig.getRepository(LeadSource).delete({ organizationId: orgId });
    await dbConfig.getRepository(LeadStatus).delete({ organizationId: orgId });
    await dbConfig.getRepository(Unit).delete({ organizationId: orgId });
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
    if (!(await orgRepo.findOne({ where: { organizationId: orgId } }))) {
      await orgRepo.save(
        orgRepo.create({
          organizationId: orgId,
          name: 'Referral Test Org',
          slug: `ref-test-${Date.now()}`,
          isActive: true,
          createdDate: now,
          updatedDate: now,
        }),
      );
    }

    const roleId = '99990000-4444-4444-8444-444400007777';
    await dbConfig.query(
      `INSERT INTO roles (role_id, organization_id, name, created_date, updated_date)
       VALUES ($1, $2, 'Admin', $3, $3)
       ON CONFLICT (role_id) DO NOTHING`,
      [roleId, orgId, now],
    );

    const userRepo = dbConfig.getRepository(User);
    if (!(await userRepo.findOne({ where: { userId } }))) {
      await userRepo.save(
        userRepo.create({
          userId,
          organizationId: orgId,
          roleId,
          fullName: 'Referral Test Admin',
          email: `ref-admin-${Date.now()}@test.local`,
          passwordHash: 'test-hash',
          isActive: true,
          createdDate: now,
          updatedDate: now,
        }),
      );
    }

    await cleanup();

    const lsRepo = dbConfig.getRepository(LeadSource);
    const ls = await lsRepo.save(
      lsRepo.create({
        organizationId: orgId,
        code: `LS-WEB-${Date.now()}`,
        name: 'Website',
        isActive: true,
        createdDate: now,
        updatedDate: now,
      }),
    );
    leadSourceId = ls.leadSourceId;

    const statusRepo = dbConfig.getRepository(LeadStatus);
    const st = await statusRepo.save(
      statusRepo.create({
        organizationId: orgId,
        code: `LST-${Date.now()}`,
        name: 'New',
        isDefault: true,
        displayOrder: 1,
        isActive: true,
        createdDate: now,
        updatedDate: now,
      }),
    );
    leadStatusId = st.leadStatusId;

    const unitRepo = dbConfig.getRepository(Unit);
    const unit = await unitRepo.save(
      unitRepo.create({
        organizationId: orgId,
        code: `U-${Date.now()}`,
        name: 'Nos',
        isActive: true,
        createdDate: now,
        updatedDate: now,
      }),
    );
    unitId = unit.unitId;

    const prodRepo = dbConfig.getRepository(Product);
    const p1 = await prodRepo.save(
      prodRepo.create({
        organizationId: orgId,
        code: `PRD-FIX-${Date.now()}`,
        name: 'Fixed Comm RO',
        sku: `SKU-FIX-${Date.now()}`,
        unitId,
        mrp: 15000,
        sellPrice: 12000,
        cost: 8000,
        stock: 10,
        referralCommissionEnabled: true,
        referralRewardType: 'Fixed Amount',
        referralRewardValue: 500,
        isActive: true,
        createdDate: now,
        updatedDate: now,
      }),
    );
    fixedProductId = p1.productId;

    const p2 = await prodRepo.save(
      prodRepo.create({
        organizationId: orgId,
        code: `PRD-PCT-${Date.now()}`,
        name: 'Pct Comm RO',
        sku: `SKU-PCT-${Date.now()}`,
        unitId,
        mrp: 20000,
        sellPrice: 10000,
        cost: 6000,
        stock: 10,
        referralCommissionEnabled: true,
        referralRewardType: 'Percentage',
        referralRewardValue: 10,
        isActive: true,
        createdDate: now,
        updatedDate: now,
      }),
    );
    pctProductId = p2.productId;

    const p3 = await prodRepo.save(
      prodRepo.create({
        organizationId: orgId,
        code: `PRD-OFF-${Date.now()}`,
        name: 'Disabled Comm RO',
        sku: `SKU-OFF-${Date.now()}`,
        unitId,
        mrp: 10000,
        sellPrice: 9000,
        cost: 5000,
        stock: 10,
        referralCommissionEnabled: false,
        referralRewardType: 'Fixed Amount',
        referralRewardValue: 400,
        isActive: true,
        createdDate: now,
        updatedDate: now,
      }),
    );
    disabledProductId = p3.productId;

    const app = express();
    app.use(express.json());
    app.use((_req, res, next) => {
      res.locals.user = { userId, organizationId: orgId, role: 'admin' };
      next();
    });
    app.use('/api/referrals', referralsRouter);
    app.use('/api/invoices', invoicesRouter);

    await new Promise<void>((resolve) => {
      server = app.listen(0, () => {
        const addr = server?.address();
        if (addr && typeof addr === 'object') {
          baseUrl = `http://127.0.0.1:${addr.port}`;
        }
        resolve();
      });
    });
  });

  after(async () => {
    if (server) {
      await new Promise<void>((resolve) => server?.close(() => resolve()));
    }
    await cleanup();
    if (dbConfig.isInitialized) {
      await dbConfig.destroy();
    }
  });

  it('Scenario 1-7: Referral lifecycle, combined lead source attribution, commissions, and cancellation reversal', async (t) => {
    if (!isDbConnected) {
      t.skip('PostgreSQL is not reachable');
      return;
    }

    const leadService = Container.get(LeadService);
    const customerService = Container.get(CustomerService);

    // 1. Create active referral + secondary inactive referral
    const createRefRes = await fetch(`${baseUrl}/api/referrals`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Ramesh Kumar',
        companyName: 'Ramesh Associates',
        phone: '9876543210',
        email: 'ramesh@example.com',
        city: 'Pune',
        state: 'Maharashtra',
        referralCategory: 'Partner',
        remarks: 'Top partner',
      }),
    });
    assert.equal(createRefRes.status, 201);
    const refBody = (await createRefRes.json()) as {
      success: boolean;
      data: { id: string; code: string; status: string };
    };
    const referralId = refBody.data.id;
    assert.ok(referralId);
    assert.ok(refBody.data.code.startsWith('REF'));
    assert.equal(refBody.data.status, 'Active');

    const createInactiveRes = await fetch(`${baseUrl}/api/referrals`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Dormant Agency',
        phone: '9876543211',
        referralCategory: 'Agency',
        status: 'Inactive',
      }),
    });
    assert.equal(createInactiveRes.status, 201);
    const inactiveRefId = ((await createInactiveRes.json()) as { data: { id: string } }).data.id;

    // Options endpoint returns only Active referrals
    const optRes = await fetch(`${baseUrl}/api/referrals/options`);
    assert.equal(optRes.status, 200);
    const optBody = (await optRes.json()) as {
      data: Array<{ id: string; name: string }>;
    };
    assert.ok(optBody.data.some((o) => o.id === referralId));
    assert.ok(!optBody.data.some((o) => o.id === inactiveRefId));

    // 2. Lead creation with Referral vs normal Lead Source
    const refLead = await leadService.create(
      {
        customerName: 'Lead Via Ramesh',
        phone: '9000011111',
        address: 'Baner, Pune',
        sourceType: 'referral',
        referralId,
        leadStatusId,
        products: [{ productId: fixedProductId, quantity: 1 }],
      },
      orgId,
      userId,
    );
    assert.equal(refLead.sourceType, 'referral');
    assert.equal(refLead.source, null);
    assert.equal(refLead.referral?.id, referralId);

    const normalLead = await leadService.create(
      {
        customerName: 'Lead Via Website',
        phone: '9000022222',
        address: 'Wakad, Pune',
        sourceType: 'lead_source',
        leadSourceId,
        leadStatusId,
        products: [{ productId: fixedProductId, quantity: 1 }],
      },
      orgId,
      userId,
    );
    assert.equal(normalLead.sourceType, 'lead_source');
    assert.equal(normalLead.source?.id, leadSourceId);
    assert.equal(normalLead.referral, null);

    // 3. Lead -> Customer Conversion inherits sourceType & referralId automatically
    const convertedCust = await customerService.create(
      {
        name: 'Lead Via Ramesh',
        phone: '9000011111',
        sourceLeadId: refLead.id,
      },
      orgId,
      userId,
    );
    assert.equal(convertedCust.customerSourceType, 'referral');
    assert.equal(convertedCust.referral?.id, referralId);
    assert.equal(convertedCust.customerSource, null);

    // 4. Direct Customer Creation with Website Lead Source
    const directCust = await customerService.create(
      {
        name: 'Direct Website Customer',
        phone: '9000033333',
        customerSourceType: 'lead_source',
        customerSourceId: leadSourceId,
      },
      orgId,
      userId,
    );
    assert.equal(directCust.customerSourceType, 'lead_source');
    assert.equal(directCust.customerSource?.id, leadSourceId);
    assert.equal(directCust.referral, null);

    // 5. Existing Customer Profile -> Add Products attributed to Ramesh Referral
    // Note: directCust originally came from Website (leadSourceId), which MUST NOT be overwritten.
    const invRes = await fetch(`${baseUrl}/api/invoices`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        invoiceNumber: `INV-REF-${Date.now()}`,
        customerId: directCust.id,
        customerName: directCust.name,
        customerPhone: directCust.phone,
        invoiceCategory: 'Product Sale',
        subtotal: 43000,
        taxAmount: 7740,
        grandTotal: 50740,
        salesSourceType: 'referral',
        salesReferralId: referralId,
        salesSourceName: 'Ramesh Kumar',
        commissionItems: [
          {
            productId: fixedProductId,
            productName: 'Fixed Comm RO',
            quantity: 2,
            unitPrice: 12000,
            taxableAmount: 24000,
            gstAmount: 4320,
            totalAmount: 28320,
          },
          {
            productId: pctProductId,
            productName: 'Pct Comm RO',
            quantity: 1,
            unitPrice: 10000,
            taxableAmount: 10000,
            gstAmount: 1800,
            totalAmount: 11800,
          },
          {
            productId: disabledProductId,
            productName: 'Disabled Comm RO',
            quantity: 1,
            unitPrice: 9000,
            taxableAmount: 9000,
            gstAmount: 1620,
            totalAmount: 10620,
          },
        ],
      }),
    });
    assert.equal(invRes.status, 201);
    const invBody = (await invRes.json()) as {
      data: { id: string; salesSourceType: string; salesReferralId: string };
    };
    const invoiceId = invBody.data.id;
    assert.equal(invBody.data.salesSourceType, 'referral');
    assert.equal(invBody.data.salesReferralId, referralId);

    // Verify customer's original acquisition attribution is preserved untouched
    const reloadedDirectCust = await customerService.getById(orgId, directCust.id);
    assert.equal(reloadedDirectCust.customerSourceType, 'lead_source');
    assert.equal(reloadedDirectCust.customerSource?.id, leadSourceId);
    assert.equal(reloadedDirectCust.referral, null);

    // Verify commissions: Fixed (500 * 2 = 1000) + Pct (10% of 10000 = 1000), Disabled skipped
    const perfRes1 = await fetch(`${baseUrl}/api/referrals/${referralId}`);
    assert.equal(perfRes1.status, 200);
    const perf1 = (await perfRes1.json()) as {
      data: {
        overview: {
          totalLeadsGenerated: number;
          directCustomersAcquired: number;
          totalProductSales: number;
          totalBusinessGenerated: number;
          totalCommissionEarned: number;
          pendingCommission: number;
          paidCommission: number;
        };
        productSales: Array<{ referralCommissionId: string; productId: string | null; commissionAmount: number; status: string }>;
        acquiredCustomers: Array<{ customerId: string }>;
        commissionHistory: Array<{ referralCommissionId: string; status: string; reversalReason: string | null }>;
      };
    };
    assert.equal(perf1.data.overview.totalLeadsGenerated, 1);
    assert.equal(perf1.data.overview.directCustomersAcquired, 0);
    assert.equal(perf1.data.acquiredCustomers.length, 1);
    assert.equal(perf1.data.overview.totalProductSales, 3);
    assert.equal(perf1.data.overview.totalBusinessGenerated, 50740);
    assert.equal(perf1.data.overview.totalCommissionEarned, 2000);
    assert.equal(perf1.data.overview.pendingCommission, 2000);
    assert.equal(perf1.data.commissionHistory.length, 3);

    // 6. Commission status workflow: Approve -> Pay, and Cancel Invoice -> Reversed
    const comm1 = perf1.data.commissionHistory[0];
    const comm2 = perf1.data.commissionHistory[1];

    const approveRes = await fetch(`${baseUrl}/api/referrals/commissions/${comm1.referralCommissionId}/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'Approved' }),
    });
    assert.equal(approveRes.status, 200);

    const payRes = await fetch(`${baseUrl}/api/referrals/commissions/${comm1.referralCommissionId}/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        status: 'Paid',
        paymentMode: 'UPI',
        paymentReference: 'UPI-998877',
        paymentNotes: 'Paid via UPI',
      }),
    });
    assert.equal(payRes.status, 200);

    // Paid commission must replicate into Payments Ledger as a Debit ('Referral Payout')
    const paymentsOverview = await PaymentsLedgerService.getOverview(orgId, { tzOffsetMinutes: 330 });
    assert.equal(paymentsOverview.referralPayoutAmount, 1000);
    assert.equal(paymentsOverview.totalDebit, 1000);
    const paymentsTx = await PaymentsLedgerService.listTransactions(orgId, {
      page: 1,
      limit: 20,
      source: 'referral_commission',
      category: 'all',
      paymentMode: 'all',
      status: 'all',
      customerSegment: 'all',
      paymentStatus: 'all',
      direction: 'all',
      sortOrder: 'desc',
      tzOffsetMinutes: 330,
    });
    assert.equal(paymentsTx.data.length, 1);
    assert.equal(paymentsTx.data[0].direction, 'Debit');
    assert.equal(paymentsTx.data[0].category, 'Referral Payout');
    assert.equal(paymentsTx.data[0].channel, 'UPI');
    assert.equal(paymentsTx.data[0].amount, 1000);
    assert.equal(paymentsTx.data[0].status, 'Completed');

    // Edit commission & partial wallet redemption (redeem ₹500 out of remaining ₹1000)
    const editCommRes = await fetch(`${baseUrl}/api/referrals/commissions/${comm2.referralCommissionId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        status: 'Approved',
        paymentNotes: 'Approved for partial wallet payout',
      }),
    });
    assert.equal(editCommRes.status, 200);

    const redeemRes = await fetch(`${baseUrl}/api/referrals/${referralId}/redeem`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        amount: 500,
        paymentMode: 'Cash',
        paymentReference: 'CASH-REF-01',
        notes: 'Partial wallet payout',
      }),
    });
    assert.equal(redeemRes.status, 201);
    const redeemBody = (await redeemRes.json()) as { data: { payoutCode: string; amount: number } };
    assert.ok(redeemBody.data.payoutCode.startsWith('RPAY'));
    assert.equal(redeemBody.data.amount, 500);

    const perfAfterRedeem = await (await fetch(`${baseUrl}/api/referrals/${referralId}`)).json() as {
      data: { overview: { paidCommission: number; redeemableCommission: number }; payoutHistory: Array<{ amount: number }> };
    };
    assert.equal(perfAfterRedeem.data.overview.paidCommission, 1500);
    assert.equal(perfAfterRedeem.data.overview.redeemableCommission, 500);
    assert.equal(perfAfterRedeem.data.payoutHistory.length, 1);

    // Over-redeeming must be rejected
    const overRedeemRes = await fetch(`${baseUrl}/api/referrals/${referralId}/redeem`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ amount: 600, paymentMode: 'Cash' }),
    });
    assert.equal(overRedeemRes.status, 400);

    // Deactivating referral removes from /options but keeps historical performance intact
    const deactivateRes = await fetch(`${baseUrl}/api/referrals/${referralId}/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'Inactive' }),
    });
    assert.equal(deactivateRes.status, 200);
    const optAfterDeactivate = (await (await fetch(`${baseUrl}/api/referrals/options`)).json()) as {
      data: Array<{ id: string }>;
    };
    assert.ok(!optAfterDeactivate.data.some((o) => o.id === referralId));

    // 7. Cancelling invoice reverses all commissions on that invoice
    const cancelInvRes = await fetch(`${baseUrl}/api/invoices/${invoiceId}/cancel`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason: 'Customer returned order' }),
    });
    assert.equal(cancelInvRes.status, 200);

    const perfRes2 = await fetch(`${baseUrl}/api/referrals/${referralId}`);
    const perf2 = (await perfRes2.json()) as {
      data: {
        overview: { totalCommissionEarned: number };
        commissionHistory: Array<{ referralCommissionId: string; status: string; reversalReason: string | null }>;
      };
    };
    assert.equal(perf2.data.overview.totalCommissionEarned, 0);
    assert.ok(perf2.data.commissionHistory.every((c) => c.status === 'Reversed'));
    assert.ok(perf2.data.commissionHistory.some((c) => c.referralCommissionId === comm2.referralCommissionId));

    // Reversed post-paid commission must update in Payments Ledger (isRealized=false, referralPayoutAmount=500 from wallet payout)
    const overviewAfterCancel = await PaymentsLedgerService.getOverview(orgId, { tzOffsetMinutes: 330 });
    assert.equal(overviewAfterCancel.referralPayoutAmount, 500);
    assert.equal(overviewAfterCancel.totalDebit, 500);
    const txAfterCancel = await PaymentsLedgerService.listTransactions(orgId, {
      page: 1,
      limit: 20,
      source: 'referral_commission',
      category: 'all',
      paymentMode: 'all',
      status: 'all',
      customerSegment: 'all',
      paymentStatus: 'all',
      direction: 'all',
      sortOrder: 'desc',
      tzOffsetMinutes: 330,
    });
    assert.equal(txAfterCancel.data.length, 2);
    assert.ok(txAfterCancel.data.some((t) => t.status === 'Reversed'));
    assert.ok(txAfterCancel.data.some((t) => t.status === 'Completed' && t.amount === 500));
  });

  it('enforces transaction rollback, commissionItems validation, idempotency, and concurrent redemption safety', async (t) => {
    if (!isDbConnected) {
      t.skip('PostgreSQL not reachable');
      return;
    }

    // Create an active referral partner
    const createRefRes = await fetch(`${baseUrl}/api/referrals`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Concurrency & Rollback Partner',
        referralCategory: 'Architect',
        phone: '9888877777',
      }),
    });
    assert.equal(createRefRes.status, 201);
    const refJson = (await createRefRes.json()) as { data: { id: string } };
    const referralId = refJson.data.id;

    // 1. Tampered commissionItems (negative quantity) must fail with 400 and roll back invoice creation
    const badInvNumber = `INV-ROLLBACK-${Date.now()}`;
    const badInvRes = await fetch(`${baseUrl}/api/invoices`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        invoiceNumber: badInvNumber,
        customerName: 'Rollback Test Customer',
        invoiceCategory: 'Product Sale',
        grandTotal: 10000,
        amountPaid: 10000,
        salesSourceType: 'referral',
        salesReferralId: referralId,
        commissionItems: [
          { productId: fixedProductId, productName: 'Fixed Prod', quantity: -2, taxableAmount: 10000 },
        ],
      }),
    });
    assert.equal(badInvRes.status, 400);
    const rolledBackInv = await dbConfig.getRepository(Invoice).findOne({
      where: { organizationId: orgId, invoiceNumber: badInvNumber },
    });
    assert.equal(rolledBackInv, null);

    // 2. CommissionItems exceeding invoice total must fail with 400 and roll back
    const inflatedInvNumber = `INV-INFLATED-${Date.now()}`;
    const inflatedInvRes = await fetch(`${baseUrl}/api/invoices`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        invoiceNumber: inflatedInvNumber,
        customerName: 'Inflated Test Customer',
        invoiceCategory: 'Product Sale',
        grandTotal: 5000,
        amountPaid: 5000,
        salesSourceType: 'referral',
        salesReferralId: referralId,
        commissionItems: [
          { productId: pctProductId, productName: 'Pct Prod', quantity: 1, taxableAmount: 25000 },
        ],
      }),
    });
    assert.equal(inflatedInvRes.status, 400);
    const inflatedInv = await dbConfig.getRepository(Invoice).findOne({
      where: { organizationId: orgId, invoiceNumber: inflatedInvNumber },
    });
    assert.equal(inflatedInv, null);

    // 3. Valid invoice + idempotent re-submission must not create duplicate commissions
    const validInvNumber = `INV-IDEMP-${Date.now()}`;
    const validPayload = {
      invoiceNumber: validInvNumber,
      customerName: 'Valid Concurrent Customer',
      invoiceCategory: 'Product Sale',
      grandTotal: 10000,
      amountPaid: 10000,
      salesSourceType: 'referral',
      salesReferralId: referralId,
      commissionItems: [
        { productId: fixedProductId, productName: 'Fixed Prod', quantity: 2, taxableAmount: 10000 },
      ],
    };
    const invRes1 = await fetch(`${baseUrl}/api/invoices`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(validPayload),
    });
    assert.equal(invRes1.status, 201);
    const invJson1 = (await invRes1.json()) as { data: { id: string } };

    const invRes2 = await fetch(`${baseUrl}/api/invoices`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(validPayload),
    });
    assert.equal(invRes2.status, 200);
    const invJson2 = (await invRes2.json()) as { isDuplicate?: boolean };
    assert.equal(invJson2.isDuplicate, true);

    const commsForInv = await dbConfig.getRepository(ReferralCommission).find({
      where: { organizationId: orgId, invoiceId: invJson1.data.id },
    });
    assert.equal(commsForInv.length, 1);

    // 4. Concurrent wallet redemption: two parallel full-balance redemptions (1000 each) -> only 1 succeeds
    const [r1, r2] = await Promise.all([
      fetch(`${baseUrl}/api/referrals/${referralId}/redeem`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ amount: 1000, paymentMode: 'Bank Transfer', paymentReference: 'CONC-1' }),
      }),
      fetch(`${baseUrl}/api/referrals/${referralId}/redeem`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ amount: 1000, paymentMode: 'Bank Transfer', paymentReference: 'CONC-2' }),
      }),
    ]);
    const statuses = [r1.status, r2.status].sort((a, b) => a - b);
    assert.deepEqual(statuses, [201, 400]);

    const perfAfterConc = (await (await fetch(`${baseUrl}/api/referrals/${referralId}`)).json()) as {
      data: { overview: { redeemableCommission: number; paidCommission: number } };
    };
    assert.equal(perfAfterConc.data.overview.redeemableCommission, 0);
    assert.equal(perfAfterConc.data.overview.paidCommission, 1000);
  });
});
