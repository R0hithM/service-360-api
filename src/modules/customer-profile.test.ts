import 'reflect-metadata';
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express, { NextFunction, Request, Response } from 'express';
import { dbConfig } from '../config/db';
import customersRouter from './customers/customers.router';
import { CustomerProfileService } from './customers/customer-profile.service';
import { validateFile } from './media/media.service';
import { detectImageMime } from './media/media.utils';

async function requestJson(
  server: http.Server,
  method: string,
  path: string,
  body?: Record<string, unknown>,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('Server not listening');
  const res = await fetch(`http://127.0.0.1:${addr.port}${path}`, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

describe('Customer Profile Overview, Timeline, Notes & Media PDF Validation', () => {
  const orgId = '11111111-1111-4111-8111-111111111111';
  const customerId = '22222222-2222-4222-8222-222222222222';
  const noteId = '33333333-3333-4333-8333-333333333333';
  const userId = '44444444-4444-4444-8444-444444444444';

  let server: http.Server;
  const originalQuery = dbConfig.query.bind(dbConfig);
  const originalGetOverview = CustomerProfileService.prototype.getOverview;
  const originalGetTimeline = CustomerProfileService.prototype.getTimeline;
  const originalListNotes = CustomerProfileService.prototype.listNotes;
  const originalCreateNote = CustomerProfileService.prototype.createNote;
  const originalUpdateNote = CustomerProfileService.prototype.updateNote;
  const originalDeleteNote = CustomerProfileService.prototype.deleteNote;

  before(async () => {
    CustomerProfileService.prototype.getOverview = async (cid, oid) => ({
      customerId: cid,
      lifetimeValue: oid === orgId ? 25000 : 0,
      duePayments: 5000,
      pendingInvoicesCount: 1,
      registeredProductsCount: 2,
      serviceCallsCount: 3,
      totalInvoicesCount: 4,
      operationalZone: 'Central Zone',
      operationalArea: 'Indiranagar',
    });

    CustomerProfileService.prototype.getTimeline = async (cid, _oid, page = 1, limit = 20) => ({
      data: [
        {
          id: 'evt-1',
          category: 'profile',
          title: 'Customer Created',
          description: `Created ${cid}`,
          referenceId: 'CUS00001',
          performedBy: userId,
          performedByName: 'Admin',
          createdDate: 1733390000,
        },
      ],
      page,
      limit,
      totalElements: 1,
      hasMore: false,
    });

    CustomerProfileService.prototype.listNotes = async (cid) => [
      {
        id: noteId,
        customerId: cid,
        title: 'VIP',
        description: 'Call after 5 PM',
        createdBy: userId,
        createdByName: 'Admin',
        updatedBy: userId,
        createdDate: 1733390000,
        updatedDate: 1733390000,
      },
    ];

    CustomerProfileService.prototype.createNote = async (cid, _oid, uid, input) => ({
      id: noteId,
      customerId: cid,
      title: input.title ?? null,
      description: input.description,
      createdBy: uid,
      createdByName: 'Admin',
      updatedBy: uid,
      createdDate: 1733390000,
      updatedDate: 1733390000,
    });

    CustomerProfileService.prototype.updateNote = async (cid, nid, _oid, uid, input) => ({
      id: nid,
      customerId: cid,
      title: input.title ?? 'Updated',
      description: input.description ?? 'Updated description',
      createdBy: uid,
      createdByName: 'Admin',
      updatedBy: uid,
      createdDate: 1733390000,
      updatedDate: 1733390100,
    });

    CustomerProfileService.prototype.deleteNote = async (_cid, nid) => ({
      deleted: true,
      id: nid,
    });

    const app = express();
    app.use(express.json());
    app.use((_req: Request, res: Response, next: NextFunction) => {
      res.locals.user = { organizationId: orgId, userId };
      next();
    });
    app.use('/api/customers', customersRouter);
    app.use((err: Error & { statusCode?: number; status?: number }, _req: Request, res: Response, _next: NextFunction) => {
      res.status(err.statusCode || err.status || 400).json({ success: false, message: err.message });
    });

    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => resolve());
    });
  });

  after(async () => {
    dbConfig.query = originalQuery;
    CustomerProfileService.prototype.getOverview = originalGetOverview;
    CustomerProfileService.prototype.getTimeline = originalGetTimeline;
    CustomerProfileService.prototype.listNotes = originalListNotes;
    CustomerProfileService.prototype.createNote = originalCreateNote;
    CustomerProfileService.prototype.updateNote = originalUpdateNote;
    CustomerProfileService.prototype.deleteNote = originalDeleteNote;
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  it('allows PDF magic bytes for customer_document but rejects PDF for product images', () => {
    const pdfBuffer = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF');
    assert.equal(detectImageMime(pdfBuffer), 'application/pdf');

    const detected = validateFile('customer_document', {
      buffer: pdfBuffer,
      size: pdfBuffer.length,
      mimetype: 'application/pdf',
      originalname: 'pan-card.pdf',
    });
    assert.equal(detected, 'application/pdf');

    assert.throws(
      () =>
        validateFile('product', {
          buffer: pdfBuffer,
          size: pdfBuffer.length,
          mimetype: 'application/pdf',
          originalname: 'brochure.pdf',
        }),
      /not a supported file/i,
    );
  });

  it('GET /api/customers/:id/overview returns 4-card metrics', async () => {
    const res = await requestJson(server, 'GET', `/api/customers/${customerId}/overview`);
    assert.equal(res.status, 200);
    assert.equal(res.body.success, true);
    const data = res.body.data as Record<string, unknown>;
    assert.equal(data.lifetimeValue, 25000);
    assert.equal(data.duePayments, 5000);
    assert.equal(data.registeredProductsCount, 2);
    assert.equal(data.operationalZone, 'Central Zone');
  });

  it('GET /api/customers/:id/timeline returns paginated timeline items', async () => {
    const res = await requestJson(server, 'GET', `/api/customers/${customerId}/timeline?page=1&limit=20`);
    assert.equal(res.status, 200);
    assert.equal(res.body.success, true);
    assert.equal((res.body.data as unknown[]).length, 1);
    assert.equal(res.body.hasMore, false);
  });

  it('GET, POST, PUT, and DELETE /api/customers/:id/notes handle customer notes CRUD and UUID validation', async () => {
    const listRes = await requestJson(server, 'GET', `/api/customers/${customerId}/notes`);
    assert.equal(listRes.status, 200);
    assert.equal((listRes.body.data as unknown[]).length, 1);

    const createRes = await requestJson(server, 'POST', `/api/customers/${customerId}/notes`, {
      title: 'Follow-up',
      description: 'Customer prefers morning visit',
    });
    assert.equal(createRes.status, 201);
    assert.equal(createRes.body.success, true);

    const updateRes = await requestJson(server, 'PUT', `/api/customers/${customerId}/notes/${noteId}`, {
      title: 'Updated title',
      description: 'Updated notes body',
    });
    assert.equal(updateRes.status, 200);
    assert.equal(updateRes.body.success, true);

    const deleteRes = await requestJson(server, 'DELETE', `/api/customers/${customerId}/notes/${noteId}`);
    assert.equal(deleteRes.status, 200);
    assert.equal((deleteRes.body.data as Record<string, unknown>).deleted, true);

    const badUuidRes = await requestJson(server, 'GET', '/api/customers/not-a-uuid/notes');
    assert.equal(badUuidRes.status, 400);
  });
});
