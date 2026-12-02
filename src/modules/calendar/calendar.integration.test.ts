import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import { dbConfig, initializeDatabase } from '../../config/db';
import { AmcPlan } from '../../models/entities/amc-plan';
import { AmcServiceVisit } from '../../models/entities/amc-service-visit';
import { CalendarEvent } from '../../models/entities/calendar-event';
import { Complaint } from '../../models/entities/complaint';
import { Customer } from '../../models/entities/customer';
import { CustomerAmcContract } from '../../models/entities/customer-amc-contract';
import { CustomerProduct } from '../../models/entities/customer-product';
import { CustomerServiceRequest } from '../../models/entities/customer-service-request';
import { Organization } from '../../models/entities/organization';
import { unixSeconds } from '../../utils/unix-time';
import calendarRouter from './calendar.router';

describe('Calendar Module - Live PostgreSQL Integration Tests', () => {
  const orgId = '99990000-2222-4222-8222-222200009999';
  let isDbConnected = false;
  let customerId = '';
  let customerProductId = '';
  let amcContractId = '';

  async function cleanup() {
    if (!isDbConnected) return;
    await dbConfig.getRepository(CalendarEvent).delete({ organizationId: orgId });
    await dbConfig.getRepository(CustomerServiceRequest).delete({ organizationId: orgId });
    await dbConfig.getRepository(AmcServiceVisit).delete({ organizationId: orgId });
    await dbConfig.getRepository(Complaint).delete({ organizationId: orgId });
    await dbConfig.getRepository(CustomerAmcContract).delete({ organizationId: orgId });
    await dbConfig.getRepository(AmcPlan).delete({ organizationId: orgId });
    await dbConfig.getRepository(CustomerProduct).delete({ organizationId: orgId });
    await dbConfig.getRepository(Customer).delete({ organizationId: orgId });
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
          name: 'Calendar Test Org',
          slug: `cal-test-${Date.now()}`,
          isActive: true,
          createdDate: now,
          updatedDate: now,
        }),
      );
    }

    await cleanup();

    const custRepo = dbConfig.getRepository(Customer);
    const customer = await custRepo.save(
      custRepo.create({
        organizationId: orgId,
        code: `CUS-CAL-${Date.now()}`,
        name: 'Calendar Test Customer',
        phone: '9876511111',
        isDeleted: false,
        createdDate: now,
        updatedDate: now,
      }),
    );
    customerId = customer.customerId;

    const cpRepo = dbConfig.getRepository(CustomerProduct);
    const customerProduct = await cpRepo.save(
      cpRepo.create({
        organizationId: orgId,
        customerId,
        productType: 'existing',
        productName: 'Calendar Test RO',
        quantity: 1,
        price: 12000,
        isDeleted: false,
        createdDate: now,
        updatedDate: now,
      }),
    );
    customerProductId = customerProduct.customerProductId;

    const planRepo = dbConfig.getRepository(AmcPlan);
    const amcPlan = await planRepo.save(
      planRepo.create({
        organizationId: orgId,
        code: `AMC-CAL-PLAN-${Date.now()}`,
        name: `Calendar Test AMC Plan ${Date.now()}`,
        visits: 4,
        price: 2000,
        validityMonths: 12,
        includeUnderWarranty: true,
        isActive: true,
        createdDate: now,
        updatedDate: now,
      }),
    );

    const contractRepo = dbConfig.getRepository(CustomerAmcContract);
    const contract = await contractRepo.save(
      contractRepo.create({
        organizationId: orgId,
        contractNumber: `AMC-CAL-${Date.now()}`,
        customerId,
        customerProductId,
        amcPlanId: amcPlan.amcPlanId,
        startDate: '2026-01-01',
        endDate: '2026-12-31',
        basePrice: 2000,
        taxAmount: 0,
        discountAmount: 0,
        grandTotal: 2000,
        amountPaid: 2000,
        balanceDue: 0,
        totalVisits: 4,
        completedVisits: 0,
        status: 'Active',
        isDeleted: false,
        createdDate: now,
        updatedDate: now,
      }),
    );
    amcContractId = contract.amcContractId;
  });

  after(async () => {
    await cleanup();
    if (isDbConnected && dbConfig.isInitialized) {
      await dbConfig.destroy();
    }
  });

  function startTestApp(withOrgContext = true) {
    const app = express();
    app.use(express.json());
    app.use((req, res, next) => {
      if (withOrgContext) {
        (
          req as express.Request & {
            organizationId?: string;
            user?: { organizationId?: string; userId: string };
          }
        ).organizationId = orgId;
        (
          req as express.Request & {
            user?: { organizationId?: string; userId: string };
          }
        ).user = {
          organizationId: orgId,
          userId: '11111111-1111-4111-8111-111111111111',
        };
        res.locals.user = {
          organizationId: orgId,
          userId: '11111111-1111-4111-8111-111111111111',
        };
      }
      next();
    });
    app.use('/api/calendar', calendarRouter);
    const server = http.createServer(app);
    return new Promise<{ server: http.Server; baseUrl: string }>((resolve) => {
      server.listen(0, () => {
        const addr = server.address();
        const port = typeof addr === 'object' && addr ? addr.port : 0;
        resolve({ server, baseUrl: `http://127.0.0.1:${port}` });
      });
    });
  }

  it('returns 401 when organization context is missing', async () => {
    if (!isDbConnected) return;
    const { server, baseUrl } = await startTestApp(false);
    try {
      const res = await fetch(`${baseUrl}/api/calendar/events`);
      assert.equal(res.status, 401);
    } finally {
      server.close();
    }
  });

  it('creates, aggregates all 4 sources, reschedules, completes, and soft-deletes calendar events', async () => {
    if (!isDbConnected) return;
    const { server, baseUrl } = await startTestApp(true);
    const now = unixSeconds();

    try {
      // Seed 1 Service Request, 1 AMC Visit, and 1 Complaint in range 2026-12-01..2026-12-07
      const srRepo = dbConfig.getRepository(CustomerServiceRequest);
      const sr = await srRepo.save(
        srRepo.create({
          organizationId: orgId,
          requestNumber: `SR-CAL-${Date.now()}`,
          customerId,
          serviceCategory: 'Installation',
          serviceType: 'Paid Service',
          serviceLocation: '123 Test Street',
          scheduledDate: '2026-12-02',
          timeSlot: '10:00 AM - 12:00 PM',
          priority: 'Medium',
          technicianName: 'Arjun',
          status: 'Scheduled',
          isDeleted: false,
          createdDate: now,
          updatedDate: now,
        }),
      );

      const visitRepo = dbConfig.getRepository(AmcServiceVisit);
      const visit = await visitRepo.save(
        visitRepo.create({
          organizationId: orgId,
          amcContractId,
          customerId,
          customerProductId,
          visitNumber: `VIS-CAL-${Date.now()}`,
          sequenceNumber: 1,
          serviceType: 'AMC Routine Service',
          coverage: 'Under AMC',
          scheduledDate: '2026-12-03',
          technicianName: 'Vikram',
          status: 'Upcoming',
          isDeleted: false,
          createdDate: now,
          updatedDate: now,
        }),
      );

      const compRepo = dbConfig.getRepository(Complaint);
      const complaint = await compRepo.save(
        compRepo.create({
          organizationId: orgId,
          complaintNumber: `CMP-CAL-${Date.now()}`,
          customerType: 'Existing',
          customerId,
          customerName: 'Calendar Test Customer',
          customerPhone: '9876511111',
          subject: 'Low water pressure',
          priority: 'High',
          status: 'Assigned',
          assignedAgentName: 'Karthik',
          scheduledDate: '2026-12-04',
          timeSlot: '02:00 PM - 04:00 PM',
          remarks: 'Initial complaint remarks',
          isDeleted: false,
          createdDate: now,
          updatedDate: now,
        }),
      );

      // 1. Create custom calendar_event
      const createRes = await fetch(`${baseUrl}/api/calendar/events`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: 'Commercial RO Site Survey',
          category: 'Inspection',
          dateStr: '2026-12-05',
          start: 11,
          dur: 2,
          tech: 'Arjun',
          remarks: 'Bring TDS meter',
        }),
      });
      assert.equal(createRes.status, 201);
      const createdJson = (await createRes.json()) as {
        success: boolean;
        data: {
          id: string;
          code: string;
          sourceType: string;
          sourceId: string;
          status: string;
          dateStr: string;
          start: number;
          dur: number;
        };
      };
      assert.equal(createdJson.success, true);
      assert.equal(createdJson.data.sourceType, 'calendar_event');
      assert.ok(createdJson.data.code.startsWith('EVT'));
      assert.equal(createdJson.data.status, 'Scheduled');
      const customEventId = createdJson.data.sourceId;

      // 2. Unified GET across all 4 sources
      const listRes = await fetch(
        `${baseUrl}/api/calendar/events?fromDate=2026-12-01&toDate=2026-12-07`,
      );
      assert.equal(listRes.status, 200);
      const listJson = (await listRes.json()) as {
        success: boolean;
        data: Array<{ sourceType: string; sourceId: string; title: string }>;
      };
      assert.equal(listJson.success, true);
      const sourceTypes = new Set(listJson.data.map((e) => e.sourceType));
      assert.ok(sourceTypes.has('calendar_event'));
      assert.ok(sourceTypes.has('service_request'));
      assert.ok(sourceTypes.has('amc_visit'));
      assert.ok(sourceTypes.has('complaint'));

      // 3. Reschedule + Complete custom calendar_event
      const patchCustomRes = await fetch(
        `${baseUrl}/api/calendar/events/calendar_event/${customEventId}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            dateStr: '2026-12-06',
            start: 15,
            dur: 3,
            status: 'Completed',
            rescheduleReason: 'Customer requested afternoon slot',
            remarks: 'Site survey completed',
          }),
        },
      );
      assert.equal(patchCustomRes.status, 200);
      const patchCustomJson = (await patchCustomRes.json()) as {
        data: {
          dateStr: string;
          start: number;
          dur: number;
          status: string;
          completedAt: number | null;
          rescheduleReason: string | null;
        };
      };
      assert.equal(patchCustomJson.data.dateStr, '2026-12-06');
      assert.equal(patchCustomJson.data.start, 15);
      assert.equal(patchCustomJson.data.dur, 3);
      assert.equal(patchCustomJson.data.status, 'Completed');
      assert.ok(patchCustomJson.data.completedAt !== null);
      assert.equal(patchCustomJson.data.rescheduleReason, 'Customer requested afternoon slot');

      // 4. Reschedule + Complete service_request
      const patchSrRes = await fetch(
        `${baseUrl}/api/calendar/events/service_request/${sr.serviceRequestId}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            dateStr: '2026-12-07',
            start: 14,
            dur: 2,
            status: 'Completed',
            remarks: 'Installed cleanly',
          }),
        },
      );
      assert.equal(patchSrRes.status, 200);
      const updatedSr = await srRepo.findOneByOrFail({ serviceRequestId: sr.serviceRequestId });
      assert.equal(updatedSr.scheduledDate, '2026-12-07');
      assert.equal(updatedSr.status, 'Completed');

      // 5. Reschedule + Complete amc_visit
      const patchVisitRes = await fetch(
        `${baseUrl}/api/calendar/events/amc_visit/${visit.amcServiceVisitId}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            dateStr: '2026-12-06',
            status: 'Completed',
            remarks: 'Filters replaced',
          }),
        },
      );
      assert.equal(patchVisitRes.status, 200);
      const updatedVisit = await visitRepo.findOneByOrFail({
        amcServiceVisitId: visit.amcServiceVisitId,
      });
      assert.equal(updatedVisit.scheduledDate, '2026-12-06');
      assert.equal(updatedVisit.status, 'Completed');
      const updatedContract = await dbConfig
        .getRepository(CustomerAmcContract)
        .findOneByOrFail({ amcContractId });
      assert.equal(updatedContract.completedVisits, 1);

      // Repeated Completed transition must be idempotent (never double-increment completedVisits)
      const repeatVisitRes = await fetch(
        `${baseUrl}/api/calendar/events/amc_visit/${visit.amcServiceVisitId}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: 'Completed' }),
        },
      );
      assert.equal(repeatVisitRes.status, 200);
      const contractAfterRepeat = await dbConfig
        .getRepository(CustomerAmcContract)
        .findOneByOrFail({ amcContractId });
      assert.equal(contractAfterRepeat.completedVisits, 1);

      // Invalid status for sourceType must fail with 400
      const invalidStatusRes = await fetch(
        `${baseUrl}/api/calendar/events/service_request/${sr.serviceRequestId}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: 'Resolved' }),
        },
      );
      assert.equal(invalidStatusRes.status, 400);

      // 6. Reschedule + Resolve complaint
      const patchCompRes = await fetch(
        `${baseUrl}/api/calendar/events/complaint/${complaint.complaintId}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            dateStr: '2026-12-06',
            start: 16,
            dur: 2,
            status: 'Resolved',
            remarks: 'Pressure valve adjusted',
          }),
        },
      );
      assert.equal(patchCompRes.status, 200);
      const updatedComp = await compRepo.findOneByOrFail({ complaintId: complaint.complaintId });
      assert.equal(updatedComp.scheduledDate, '2026-12-06');
      assert.equal(updatedComp.status, 'Resolved');

      // 7. Soft-delete custom calendar_event
      const delRes = await fetch(
        `${baseUrl}/api/calendar/events/calendar_event/${customEventId}`,
        { method: 'DELETE' },
      );
      assert.equal(delRes.status, 200);

      const listAfterDelRes = await fetch(
        `${baseUrl}/api/calendar/events?fromDate=2026-12-01&toDate=2026-12-07`,
      );
      assert.equal(listAfterDelRes.status, 200);
      const listAfterDelJson = (await listAfterDelRes.json()) as {
        data: Array<{ sourceId: string }>;
      };
      assert.ok(!listAfterDelJson.data.some((e) => e.sourceId === customEventId));

      // 8. Reversed date range (fromDate > toDate) must fail with 400
      const reversedRangeRes = await fetch(
        `${baseUrl}/api/calendar/events?fromDate=2026-12-10&toDate=2026-12-01`,
      );
      assert.equal(reversedRangeRes.status, 400);

      // 9. Deleting/cancelling a Completed AMC visit must decrement CustomerAmcContract.completedVisits
      const delVisitRes = await fetch(
        `${baseUrl}/api/calendar/events/amc_visit/${visit.amcServiceVisitId}`,
        { method: 'DELETE' },
      );
      assert.equal(delVisitRes.status, 200);
      const cancelledVisit = await visitRepo.findOneByOrFail({
        amcServiceVisitId: visit.amcServiceVisitId,
      });
      assert.equal(cancelledVisit.status, 'Cancelled');
      const contractAfterVisitDelete = await dbConfig
        .getRepository(CustomerAmcContract)
        .findOneByOrFail({ amcContractId });
      assert.equal(contractAfterVisitDelete.completedVisits, 0);
    } finally {
      server.close();
    }
  });
});
