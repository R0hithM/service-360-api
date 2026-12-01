import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import { dbConfig, initializeDatabase } from '../../config/db';
import { Customer } from '../../models/entities/customer';
import { FollowUp } from '../../models/entities/follow-up';
import { Lead } from '../../models/entities/lead';
import { LeadFollowup } from '../../models/entities/lead-followup';
import { LeadLog } from '../../models/entities/lead-log';
import { LeadSource } from '../../models/entities/lead-source';
import { Organization } from '../../models/entities/organization';
import { LeadStatus } from '../../models/entities/simple-masters';
import { unixSeconds } from '../../utils/unix-time';
import followUpsRouter from './follow-ups.router';

describe('Follow-Ups Module - Live PostgreSQL Integration Tests', () => {
  const orgId = '99990000-1111-4111-8111-111100009999';
  let isDbConnected = false;
  let leadStatusId = '';
  let leadSourceId = '';
  let leadId = '';
  let customerId = '';

  async function cleanup() {
    if (!isDbConnected) return;
    await dbConfig.getRepository(FollowUp).delete({ organizationId: orgId });
    await dbConfig.getRepository(LeadLog).delete({ organizationId: orgId });
    await dbConfig.getRepository(LeadFollowup).delete({ organizationId: orgId });
    await dbConfig.getRepository(Lead).delete({ organizationId: orgId });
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
          name: 'FollowUp Test Org',
          slug: `fu-test-${Date.now()}`,
          isActive: true,
          createdDate: now,
          updatedDate: now,
        }),
      );
    }

    const statusRepo = dbConfig.getRepository(LeadStatus);
    let status = await statusRepo.findOne({ where: { organizationId: orgId } });
    if (!status) {
      status = await statusRepo.save(
        statusRepo.create({
          organizationId: orgId,
          code: 'NEW',
          name: 'New',
          isDefault: true,
          isActive: true,
          createdDate: now,
          updatedDate: now,
        }),
      );
    }
    leadStatusId = status.leadStatusId;

    const sourceRepo = dbConfig.getRepository(LeadSource);
    let source = await sourceRepo.findOne({ where: { organizationId: orgId } });
    if (!source) {
      source = await sourceRepo.save(
        sourceRepo.create({
          organizationId: orgId,
          code: 'DIRECT',
          name: 'Direct Call',
          isActive: true,
          createdDate: now,
          updatedDate: now,
        }),
      );
    }
    leadSourceId = source.leadSourceId;

    await cleanup();

    const lead = await dbConfig.getRepository(Lead).save(
      dbConfig.getRepository(Lead).create({
        organizationId: orgId,
        code: 'LD-FU-1',
        customerName: 'Lead Sync Target',
        phone: '9876500001',
        address: 'Bengaluru',
        leadSourceId,
        leadStatusId,
        catalogMrp: 0,
        estimatedValue: 0,
        origin: 'manual',
        isDeleted: false,
        createdDate: now,
        updatedDate: now,
      }),
    );
    leadId = lead.leadId;

    const cust = await dbConfig.getRepository(Customer).save(
      dbConfig.getRepository(Customer).create({
        organizationId: orgId,
        code: 'CUS-FU-1',
        name: 'Onboarded Customer Target',
        phone: '9876500002',
        isDeleted: false,
        createdDate: now,
        updatedDate: now,
      }),
    );
    customerId = cust.customerId;
  });

  after(async () => {
    await cleanup();
    if (isDbConnected && dbConfig.isInitialized) {
      await dbConfig.destroy();
    }
  });

  it('syncs lead follow-ups to lead_followups/leads, isolates customer & manual follow-ups, and converts manual follow-ups to leads', async () => {
    if (!isDbConnected) return;

    const app = express();
    app.use(express.json());
    app.use((_req, res, next) => {
      res.locals.user = { organizationId: orgId, userId: null };
      next();
    });
    app.use('/api/follow-ups', followUpsRouter);

    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address();
    assert.ok(addr && typeof addr === 'object');
    const base = `http://127.0.0.1:${addr.port}/api/follow-ups`;

    try {
      const scheduledAt = unixSeconds() + 3600;

      // 1. Lead follow-up -> must sync to lead_followups + leads.next_follow_up_at + lead_logs
      const leadRes = await fetch(base, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sourceType: 'lead',
          sourceId: leadId,
          contactName: 'Lead Sync Target',
          phone: '9876500001',
          productInterest: 'RO 50 LPH',
          channel: 'Call',
          scheduledAt,
          notes: 'Discuss quote',
        }),
      });
      const leadResText = await leadRes.text();
      assert.equal(leadRes.status, 201, `Expected 201 but got ${leadRes.status}: ${leadResText}`);
      const leadFuJson = JSON.parse(leadResText) as {
        data: { id: string; leadId: string; leadFollowupId: string | null };
      };
      assert.equal(leadFuJson.data.leadId, leadId);
      assert.ok(leadFuJson.data.leadFollowupId);

      const syncedLead = await dbConfig.getRepository(Lead).findOneByOrFail({ leadId });
      assert.equal(syncedLead.nextFollowUpAt, scheduledAt);
      const syncedLf = await dbConfig
        .getRepository(LeadFollowup)
        .findOneByOrFail({ leadFollowupId: leadFuJson.data.leadFollowupId! });
      assert.equal(syncedLf.status, 'Scheduled');

      // 2. Log Completed outcome -> must update both follow_ups and lead_followups/leads
      const outcomeRes = await fetch(`${base}/${leadFuJson.data.id}/outcome`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          outcomeType: 'Completed',
          outcomeRemarks: 'Customer confirmed',
        }),
      });
      assert.equal(outcomeRes.status, 200);
      const completedLead = await dbConfig.getRepository(Lead).findOneByOrFail({ leadId });
      assert.equal(completedLead.nextFollowUpAt, null);
      const completedLf = await dbConfig
        .getRepository(LeadFollowup)
        .findOneByOrFail({ leadFollowupId: leadFuJson.data.leadFollowupId! });
      assert.equal(completedLf.status, 'Completed');

      // 3. Customer follow-up -> must NOT create lead_followups or leads
      const leadsBeforeCust = await dbConfig.getRepository(Lead).count({ where: { organizationId: orgId } });
      const custRes = await fetch(base, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sourceType: 'customer',
          sourceId: customerId,
          contactName: 'Onboarded Customer Target',
          phone: '9876500002',
          productInterest: 'AMC Renewal',
          channel: 'WhatsApp',
          scheduledAt,
        }),
      });
      assert.equal(custRes.status, 201);
      const leadsAfterCust = await dbConfig.getRepository(Lead).count({ where: { organizationId: orgId } });
      assert.equal(leadsAfterCust, leadsBeforeCust);

      // 4. Manual follow-up -> must NOT create a lead automatically, then convert-to-lead creates Lead
      const manualRes = await fetch(base, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sourceType: 'manual',
          contactName: 'Manual Walkin Prospect',
          phone: '9876500003',
          productInterest: 'Commercial RO',
          channel: 'Call',
          scheduledAt,
        }),
      });
      assert.equal(manualRes.status, 201);
      const manualJson = (await manualRes.json()) as {
        data: { id: string; sourceType: string; convertedLeadId: string | null };
      };
      assert.equal(manualJson.data.sourceType, 'manual');
      assert.equal(manualJson.data.convertedLeadId, null);
      const leadsAfterManual = await dbConfig.getRepository(Lead).count({ where: { organizationId: orgId } });
      assert.equal(leadsAfterManual, leadsBeforeCust);

      const convertRes = await fetch(`${base}/${manualJson.data.id}/convert-to-lead`, {
        method: 'POST',
      });
      assert.equal(convertRes.status, 200);
      const convertJson = (await convertRes.json()) as {
        data: { leadId: string; leadCode: string; followUp: { sourceType: string; convertedLeadId: string } };
      };
      assert.ok(convertJson.data.leadId);
      assert.equal(convertJson.data.followUp.sourceType, 'lead');
      assert.equal(convertJson.data.followUp.convertedLeadId, convertJson.data.leadId);

      // 5. Creating a Completed lead follow-up directly syncs Completed outcome to lead_followups
      const directCompletedRes = await fetch(base, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sourceType: 'lead',
          sourceId: leadId,
          contactName: 'Lead Sync Target',
          phone: '9876500001',
          productInterest: 'RO 50 LPH',
          channel: 'Call',
          scheduledAt: unixSeconds(),
          status: 'Completed',
          outcome: 'Spoke on call, shared brochure',
        }),
      });
      assert.equal(directCompletedRes.status, 201);
      const directJson = (await directCompletedRes.json()) as {
        data: { status: string; outcome: string | null; leadFollowupId: string | null };
      };
      assert.equal(directJson.data.status, 'Completed');
      assert.equal(directJson.data.outcome, 'Spoke on call, shared brochure');
      assert.ok(directJson.data.leadFollowupId);
      const directLf = await dbConfig
        .getRepository(LeadFollowup)
        .findOneByOrFail({ leadFollowupId: directJson.data.leadFollowupId! });
      assert.equal(directLf.status, 'Completed');
      assert.equal(directLf.outcomeNotes, 'Spoke on call, shared brochure');

      // 6. Soft-deleting a scheduled lead follow-up cancels lead_followups and clears leads.next_follow_up_at
      const schedDelRes = await fetch(base, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sourceType: 'lead',
          sourceId: leadId,
          contactName: 'Lead Sync Target',
          phone: '9876500001',
          channel: 'Call',
          scheduledAt: scheduledAt + 7200,
        }),
      });
      assert.equal(schedDelRes.status, 201);
      const schedDelJson = (await schedDelRes.json()) as {
        data: { id: string; leadFollowupId: string | null };
      };
      assert.ok(schedDelJson.data.leadFollowupId);

      const delRes = await fetch(`${base}/${schedDelJson.data.id}`, { method: 'DELETE' });
      assert.equal(delRes.status, 200);

      const leadAfterDel = await dbConfig.getRepository(Lead).findOneByOrFail({ leadId });
      assert.equal(leadAfterDel.nextFollowUpAt, null);
      const lfAfterDel = await dbConfig
        .getRepository(LeadFollowup)
        .findOneByOrFail({ leadFollowupId: schedDelJson.data.leadFollowupId! });
      assert.equal(lfAfterDel.status, 'Cancelled');

      // 7. Missing organization context must return 401 instead of falling back to a hardcoded orgId
      const noOrgApp = express();
      noOrgApp.use(express.json());
      noOrgApp.use('/api/follow-ups', followUpsRouter);
      const noOrgServer = http.createServer(noOrgApp);
      await new Promise<void>((resolve) => noOrgServer.listen(0, '127.0.0.1', () => resolve()));
      try {
        const noOrgAddr = noOrgServer.address();
        assert.ok(noOrgAddr && typeof noOrgAddr === 'object');
        const unauthRes = await fetch(`http://127.0.0.1:${noOrgAddr.port}/api/follow-ups`);
        assert.equal(unauthRes.status, 401);
      } finally {
        await new Promise<void>((resolve) => noOrgServer.close(() => resolve()));
      }
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
