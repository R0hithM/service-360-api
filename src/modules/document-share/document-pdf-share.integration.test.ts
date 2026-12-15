import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'fs';
import http from 'node:http';
import path from 'path';
import jwt from 'jsonwebtoken';
import app from '../../app';
import { AUTH } from '../../config/constants';
import { dbConfig, initializeDatabase } from '../../config/db';
import { env } from '../../config/env';
import { Organization } from '../../models/entities/organization';
import { Role } from '../../models/entities/role';
import { User } from '../../models/entities/user';
import { DocumentPdfCache } from '../../models/entities/document-pdf-cache';
import { DocumentShareToken } from '../../models/entities/document-share-token';
import { DocumentSnapshot } from '../../models/entities/document-snapshot';
import { unixSeconds } from '../../utils/unix-time';

describe('Invoice Branding, PDF Generation & Document Share - Live HTTP & PostgreSQL Integration Tests', () => {
  const org1Id = randomUUID();
  const org2Id = randomUUID();
  const org1AdminRoleId = randomUUID();
  const org1StaffRoleId = randomUUID();
  const org2AdminRoleId = randomUUID();
  const org1AdminUserId = randomUUID();
  const org1StaffUserId = randomUUID();
  const org2AdminUserId = randomUUID();
  const runTag = org1Id.slice(0, 8);
  const docId = `INV-IT-${runTag}`;
  const cacheDir = path.resolve(process.cwd(), '.cache', 'pdf');

  let isDbConnected = false;
  let server: http.Server | null = null;
  let baseUrl = '';
  let org1AdminToken = '';
  let org1StaffToken = '';
  let org2AdminToken = '';

  async function cleanup() {
    if (!dbConfig.isInitialized) return;
    try {
      const cacheRows = await dbConfig
        .getRepository(DocumentPdfCache)
        .find({ where: [{ organizationId: org1Id }, { organizationId: org2Id }] });
      for (const row of cacheRows) {
        const fp = path.join(cacheDir, row.storageKey);
        if (fs.existsSync(fp)) {
          try {
            fs.unlinkSync(fp);
          } catch {
            // best effort
          }
        }
      }
      for (const oid of [org1Id, org2Id]) {
        await dbConfig.query('DELETE FROM document_share_tokens WHERE organization_id = $1', [oid]);
        await dbConfig.query('DELETE FROM document_pdf_cache WHERE organization_id = $1', [oid]);
        await dbConfig.query('DELETE FROM document_snapshots WHERE organization_id = $1', [oid]);
        await dbConfig.query('DELETE FROM organization_invoice_settings WHERE organization_id = $1', [oid]);
        await dbConfig.query('DELETE FROM users WHERE organization_id = $1', [oid]);
        await dbConfig.query(
          'DELETE FROM security_role_permissions WHERE security_role_id IN (SELECT security_role_id FROM security_roles WHERE organization_id = $1)',
          [oid],
        );
        await dbConfig.query('DELETE FROM security_roles WHERE organization_id = $1', [oid]);
        await dbConfig.query('DELETE FROM roles WHERE organization_id = $1', [oid]);
        await dbConfig.query('DELETE FROM organizations WHERE organization_id = $1', [oid]);
      }
    } catch {
      // ignore cleanup failures
    }
  }

  before(async () => {
    try {
      await initializeDatabase();
      isDbConnected = dbConfig.isInitialized;
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      if (process.env.REQUIRE_DB === 'true') {
        throw new Error(
          `[Document Share Integration Test] Database required (REQUIRE_DB=true) but unavailable: ${msg}`,
        );
      }
      console.warn('[Document Share Integration Test] Database unavailable, skipping:', msg);
      return;
    }

    if (!isDbConnected) return;
    await cleanup();

    const now = unixSeconds();
    const orgRepo = dbConfig.getRepository(Organization);
    await orgRepo.save([
      orgRepo.create({
        organizationId: org1Id,
        name: `Doc Share IT Org 1 ${runTag}`,
        slug: `doc-share-it-1-${runTag}-${Date.now()}`,
        isActive: true,
        createdDate: now,
        updatedDate: now,
      }),
      orgRepo.create({
        organizationId: org2Id,
        name: `Doc Share IT Org 2 ${runTag}`,
        slug: `doc-share-it-2-${runTag}-${Date.now()}`,
        isActive: true,
        createdDate: now,
        updatedDate: now,
      }),
    ]);

    const roleRepo = dbConfig.getRepository(Role);
    await roleRepo.save([
      roleRepo.create({
        roleId: org1AdminRoleId,
        organizationId: org1Id,
        name: AUTH.DEFAULT_ADMIN_ROLE_NAME,
        description: 'Org 1 Admin',
        isSystem: true,
        isActive: true,
        createdDate: now,
        updatedDate: now,
      }),
      roleRepo.create({
        roleId: org1StaffRoleId,
        organizationId: org1Id,
        name: 'Field Technician',
        description: 'Org 1 Non-Admin',
        isSystem: false,
        isActive: true,
        createdDate: now,
        updatedDate: now,
      }),
      roleRepo.create({
        roleId: org2AdminRoleId,
        organizationId: org2Id,
        name: AUTH.DEFAULT_ADMIN_ROLE_NAME,
        description: 'Org 2 Admin',
        isSystem: true,
        isActive: true,
        createdDate: now,
        updatedDate: now,
      }),
    ]);

    await dbConfig.query('CALL sp_seed_organization_security_roles($1)', [org1Id]);
    await dbConfig.query('CALL sp_seed_organization_security_roles($1)', [org2Id]);

    const org1SecRoles = (await dbConfig.query(
      `SELECT security_role_id, code FROM security_roles WHERE organization_id = $1 AND code IN ('ADMINISTRATOR', 'SERVICE_TECHNICIAN')`,
      [org1Id],
    )) as Array<{ security_role_id: string; code: string }>;
    const org2SecRoles = (await dbConfig.query(
      `SELECT security_role_id, code FROM security_roles WHERE organization_id = $1 AND code = 'ADMINISTRATOR'`,
      [org2Id],
    )) as Array<{ security_role_id: string; code: string }>;

    const org1AdminSecRoleId = org1SecRoles.find((r) => r.code === 'ADMINISTRATOR')?.security_role_id ?? null;
    const org1StaffSecRoleId = org1SecRoles.find((r) => r.code === 'SERVICE_TECHNICIAN')?.security_role_id ?? null;
    const org2AdminSecRoleId = org2SecRoles[0]?.security_role_id ?? null;

    assert.ok(org1AdminSecRoleId, 'Expected seeded ADMINISTRATOR security role for org1');
    assert.ok(org1StaffSecRoleId, 'Expected seeded SERVICE_TECHNICIAN security role for org1');
    assert.ok(org2AdminSecRoleId, 'Expected seeded ADMINISTRATOR security role for org2');

    const userRepo = dbConfig.getRepository(User);
    await userRepo.save([
      userRepo.create({
        userId: org1AdminUserId,
        organizationId: org1Id,
        roleId: org1AdminRoleId,
        securityRoleId: org1AdminSecRoleId,
        fullName: 'Doc Share Org1 Admin',
        email: `admin1-${runTag}@test.local`,
        passwordHash: 'hashed',
        isActive: true,
        createdDate: now,
        updatedDate: now,
      }),
      userRepo.create({
        userId: org1StaffUserId,
        organizationId: org1Id,
        roleId: org1StaffRoleId,
        securityRoleId: org1StaffSecRoleId,
        fullName: 'Doc Share Org1 Staff',
        email: `staff1-${runTag}@test.local`,
        passwordHash: 'hashed',
        isActive: true,
        createdDate: now,
        updatedDate: now,
      }),
      userRepo.create({
        userId: org2AdminUserId,
        organizationId: org2Id,
        roleId: org2AdminRoleId,
        securityRoleId: org2AdminSecRoleId,
        fullName: 'Doc Share Org2 Admin',
        email: `admin2-${runTag}@test.local`,
        passwordHash: 'hashed',
        isActive: true,
        createdDate: now,
        updatedDate: now,
      }),
    ]);

    org1AdminToken = jwt.sign(
      {
        userId: org1AdminUserId,
        email: `admin1-${runTag}@test.local`,
        roleId: org1AdminRoleId,
        organizationId: org1Id,
        securityRoleId: org1AdminSecRoleId,
        securityRoleCode: 'ADMINISTRATOR',
      },
      env.JWT_SECRET,
    );
    org1StaffToken = jwt.sign(
      {
        userId: org1StaffUserId,
        email: `staff1-${runTag}@test.local`,
        roleId: org1StaffRoleId,
        organizationId: org1Id,
        securityRoleId: org1StaffSecRoleId,
        securityRoleCode: 'SERVICE_TECHNICIAN',
      },
      env.JWT_SECRET,
    );
    org2AdminToken = jwt.sign(
      {
        userId: org2AdminUserId,
        email: `admin2-${runTag}@test.local`,
        roleId: org2AdminRoleId,
        organizationId: org2Id,
        securityRoleId: org2AdminSecRoleId,
        securityRoleCode: 'ADMINISTRATOR',
      },
      env.JWT_SECRET,
    );

    server = await new Promise<http.Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const addr = server.address();
    assert.ok(addr && typeof addr === 'object');
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    if (server) {
      await new Promise<void>((resolve) => server?.close(() => resolve()));
      server = null;
    }
    await cleanup();
  });

  it('enforces auth & admin role on /api/settings/invoice-branding and isolates org settings', async (t) => {
    if (!isDbConnected) {
      t.skip('PostgreSQL unavailable');
      return;
    }

    const unauthRes = await fetch(`${baseUrl}/api/settings/invoice-branding`);
    assert.equal(unauthRes.status, 401);

    const staffPut = await fetch(`${baseUrl}/api/settings/invoice-branding`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${org1StaffToken}`,
      },
      body: JSON.stringify({ companyName: 'Unauthorized Edit' }),
    });
    assert.equal(staffPut.status, 403);

    const adminPut = await fetch(`${baseUrl}/api/settings/invoice-branding`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${org1AdminToken}`,
      },
      body: JSON.stringify({
        companyName: 'Synergy Test Org',
        salesTemplateName: 'pos-thermal-receipt',
        quotationTemplateName: 'modern-minimal',
        purchaseTemplateName: 'gst-tax-invoice',
        serviceTemplateName: 'service-technical',
        defaultGstRate: '0',
      }),
    });
    assert.equal(adminPut.status, 200);
    const adminPutJson = (await adminPut.json()) as { success: boolean; data: Record<string, unknown> };
    assert.equal(adminPutJson.success, true);
    assert.equal(adminPutJson.data.salesTemplateName, 'pos-thermal-receipt');
    assert.equal(adminPutJson.data.defaultGstRate, '0');

    const org2Get = await fetch(`${baseUrl}/api/settings/invoice-branding`, {
      headers: { Authorization: `Bearer ${org2AdminToken}` },
    });
    assert.equal(org2Get.status, 200);
    const org2Json = (await org2Get.json()) as { data: Record<string, unknown> };
    assert.notEqual(org2Json.data.companyName, 'Synergy Test Org');
  });

  it('generates application/pdf for POST /api/documents/pdf, caches repeat calls, and cleans orphaned cache rows', async (t) => {
    if (!isDbConnected) {
      t.skip('PostgreSQL unavailable');
      return;
    }

    const unauthPdf = await fetch(`${baseUrl}/api/documents/pdf`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(unauthPdf.status, 401);

    const badPayload = await fetch(`${baseUrl}/api/documents/pdf`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${org1AdminToken}`,
      },
      body: JSON.stringify({ documentType: 'invalid', documentId: docId, templateName: 'modern-minimal', html: '' }),
    });
    assert.equal(badPayload.status, 400);

    const htmlPayload = `<!DOCTYPE html><html><head><style>@page{size:A4 portrait;margin:12mm;}</style></head><body><h1>Invoice ${docId}</h1></body></html>`;
    const reqBody = {
      documentType: 'sales_invoice',
      documentId: docId,
      documentVersion: 1,
      templateName: 'professional-corporate',
      templateVersion: '1.0.0',
      filename: `${docId}.pdf`,
      html: htmlPayload,
    };

    const res1 = await fetch(`${baseUrl}/api/documents/pdf`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${org1AdminToken}`,
      },
      body: JSON.stringify(reqBody),
    });
    assert.equal(res1.status, 200);
    assert.equal(res1.headers.get('content-type')?.includes('application/pdf'), true);
    assert.equal(res1.headers.get('x-pdf-cache'), 'MISS');
    const bytes1 = Buffer.from(await res1.arrayBuffer());
    assert.equal(bytes1.subarray(0, 5).toString('utf8'), '%PDF-');

    const res2 = await fetch(`${baseUrl}/api/documents/pdf`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${org1AdminToken}`,
      },
      body: JSON.stringify(reqBody),
    });
    assert.equal(res2.status, 200);
    assert.equal(res2.headers.get('x-pdf-cache'), 'HIT');
    const bytes2 = Buffer.from(await res2.arrayBuffer());
    assert.deepEqual(bytes2, bytes1);

    // Simulate missing file on disk -> orphaned cache row should be purged and cleanly regenerated
    const cacheRepo = dbConfig.getRepository(DocumentPdfCache);
    const cacheRows = await cacheRepo.find({ where: { organizationId: org1Id, documentId: docId } });
    assert.equal(cacheRows.length, 1);
    fs.unlinkSync(path.join(cacheDir, cacheRows[0].storageKey));

    const res3 = await fetch(`${baseUrl}/api/documents/pdf`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${org1AdminToken}`,
      },
      body: JSON.stringify(reqBody),
    });
    assert.equal(res3.status, 200);
    assert.equal(res3.headers.get('x-pdf-cache'), 'MISS');
    const remainingRows = await cacheRepo.find({ where: { organizationId: org1Id, documentId: docId } });
    assert.equal(remainingRows.length, 1);
    assert.notEqual(remainingRows[0].cacheId, cacheRows[0].cacheId);
  });

  it('supports atomic snapshot versions, 58mm POS rendering, public link resolution, cross-org isolation, revocation, and expiry', async (t) => {
    if (!isDbConnected) {
      t.skip('PostgreSQL unavailable');
      return;
    }

    const shareDocId = `SRV-SHARE-${runTag}`;
    const createPayload = (htmlBody: string) => ({
      documentType: 'sales_invoice',
      documentId: shareDocId,
      documentNumber: shareDocId,
      templateName: 'pos-thermal-receipt',
      templateVersion: '1.0.0',
      brandingSnapshot: { companyName: 'Synergy Test Org', posPaperWidth: '58mm' },
      documentData: { grandTotal: 590, kind: 'sales' },
      html: `<!DOCTYPE html><html><head><style>@page{size:58mm auto;margin:2mm;}</style></head><body>${htmlBody}</body></html>`,
      expiresInDays: 7,
    });

    // Two concurrent share creations with distinct content must acquire unique sequential snapshot versions atomically
    const [shareA, shareB] = await Promise.all([
      fetch(`${baseUrl}/api/documents/share`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${org1AdminToken}` },
        body: JSON.stringify(createPayload('<p>POS 58mm Receipt Version A</p>')),
      }),
      fetch(`${baseUrl}/api/documents/share`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${org1AdminToken}` },
        body: JSON.stringify(createPayload('<p>POS 58mm Receipt Version B</p>')),
      }),
    ]);
    assert.equal(shareA.status, 201);
    assert.equal(shareB.status, 201);
    const bodyA = (await shareA.json()) as { data: { tokenId: string; token: string; snapshotVersion: number } };
    const bodyB = (await shareB.json()) as { data: { tokenId: string; token: string; snapshotVersion: number } };
    assert.deepEqual([bodyA.data.snapshotVersion, bodyB.data.snapshotVersion].sort(), [1, 2]);

    const snapshotCount = await dbConfig
      .getRepository(DocumentSnapshot)
      .count({ where: { organizationId: org1Id, documentId: shareDocId } });
    assert.equal(snapshotCount, 2);

    // Public access for active token verifies headers + valid PDF
    const publicRes = await fetch(`${baseUrl}/api/public/documents/${bodyA.data.token}`);
    assert.equal(publicRes.status, 200);
    assert.equal(publicRes.headers.get('content-type')?.includes('application/pdf'), true);
    assert.equal(publicRes.headers.get('cache-control'), 'no-store, no-cache, must-revalidate, private');
    assert.equal(publicRes.headers.get('referrer-policy'), 'no-referrer');
    assert.equal(publicRes.headers.get('x-robots-tag'), 'noindex, nofollow');
    const publicPdfBytes = Buffer.from(await publicRes.arrayBuffer());
    assert.equal(publicPdfBytes.subarray(0, 5).toString('utf8'), '%PDF-');

    // Cross-organization revoke must fail and leave token active
    const crossOrgRevoke = await fetch(`${baseUrl}/api/documents/share/${bodyA.data.tokenId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${org2AdminToken}` },
    });
    assert.equal(crossOrgRevoke.status, 400);

    // Same-org revoke immediately blocks subsequent public PDF downloads
    const revokeRes = await fetch(`${baseUrl}/api/documents/share/${bodyA.data.tokenId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${org1AdminToken}` },
    });
    assert.equal(revokeRes.status, 200);

    const revokedPublicRes = await fetch(`${baseUrl}/api/public/documents/${bodyA.data.token}`);
    assert.equal(revokedPublicRes.status, 400);
    const revokedJson = (await revokedPublicRes.json()) as { errors: { message: string } };
    assert.equal(revokedJson.errors.message, 'This document link has been revoked.');

    // Expire second token and verify public access rejects expired link
    await dbConfig
      .getRepository(DocumentShareToken)
      .update({ tokenId: bodyB.data.tokenId, organizationId: org1Id }, { expiresAt: unixSeconds() - 120 });

    const expiredPublicRes = await fetch(`${baseUrl}/api/public/documents/${bodyB.data.token}`);
    assert.equal(expiredPublicRes.status, 400);
    const expiredJson = (await expiredPublicRes.json()) as { errors: { message: string } };
    assert.equal(expiredJson.errors.message, 'This document link has expired.');

    const listRes = await fetch(`${baseUrl}/api/documents/share/sales_invoice/${shareDocId}`, {
      headers: { Authorization: `Bearer ${org1AdminToken}` },
    });
    assert.equal(listRes.status, 200);
    const listJson = (await listRes.json()) as { data: Array<{ tokenId: string; isActive: boolean }> };
    assert.equal(listJson.data.length, 2);
    assert.equal(listJson.data.every((item) => item.isActive === false), true);
  });
});
