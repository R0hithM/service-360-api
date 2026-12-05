import 'reflect-metadata';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { QueryFailedError } from 'typeorm';
import { generateAutoBarcode, resolveBarcodeValue } from './masters.mapper';
import { BarcodeMasterService } from './barcode-master.service';
import { MasterService } from './master.service';
import { MasterAuditRepository } from './master-audit.repository';
import { MasterRepository } from './master.repository';
import { MediaService } from '../media/media.service';
import { listQuotationsQuerySchema } from '../quotations/quotations.schema';
import { listLeadsQuerySchema } from '../leads/leads.schema';

describe('Barcode Master & PR #73 Fixes', () => {
  const orgId = '11111111-1111-4111-8111-111111111111';
  const userId = '22222222-2222-4222-8222-222222222222';
  const itemId = '33333333-3333-4333-8333-333333333333';

  it('generateAutoBarcode produces 14-char BC+hex values without local collisions across rapid calls', () => {
    const generated = new Set<string>();
    for (let i = 0; i < 100; i++) {
      const code = generateAutoBarcode();
      assert.match(code, /^BC[0-9A-F]{12}$/);
      generated.add(code);
    }
    assert.equal(generated.size, 100);
  });

  it('resolveBarcodeValue handles auto and manual modes consistently', () => {
    assert.match(resolveBarcodeValue('auto', '') ?? '', /^BC[0-9A-F]{12}$/);
    assert.equal(resolveBarcodeValue('auto', '  CUSTOM-123  '), 'CUSTOM-123');
    assert.equal(resolveBarcodeValue('manual', '  890123456789  '), '890123456789');
    assert.equal(resolveBarcodeValue('manual', '   '), null);
  });

  it('updateBarcode preserves existing barcode when switching to manual without sending barcode', async () => {
    let capturedPatch: Record<string, unknown> | undefined;
    const fakeMasterService = {
      getById: async () => ({
        productId: itemId,
        code: 'PRD001',
        name: 'RO Purifier',
        sku: 'RO-100',
        description: null,
        barcode: 'BC1234567890AB',
        barcodeOption: 'auto',
        mrp: 15000,
        sellPrice: 12000,
        isActive: true,
        createdDate: 1700000000,
        updatedDate: 1700000000,
      }),
      update: async (
        _resource: string,
        _orgId: string,
        _userId: string,
        _id: string,
        patch: Record<string, unknown>,
      ) => {
        capturedPatch = patch;
        return {
          productId: itemId,
          code: 'PRD001',
          name: 'RO Purifier',
          sku: 'RO-100',
          description: null,
          barcode: 'BC1234567890AB',
          barcodeOption: 'manual',
          mrp: 15000,
          sellPrice: 12000,
          isActive: true,
          createdDate: 1700000000,
          updatedDate: 1700000005,
        };
      },
    } as unknown as MasterService;

    const service = new BarcodeMasterService(fakeMasterService);
    const updated = await service.updateBarcode(orgId, userId, 'product', itemId, {
      barcodeOption: 'manual',
    });

    assert.equal(capturedPatch?.barcodeOption, 'manual');
    assert.equal('barcode' in (capturedPatch ?? {}), false);
    assert.equal(updated.barcode, 'BC1234567890AB');
    assert.equal(updated.barcodeOption, 'manual');
  });

  it('updateBarcode rejects manual mode when barcode is omitted and existing has no barcode', async () => {
    const fakeMasterService = {
      getById: async () => ({
        productId: itemId,
        barcode: null,
        barcodeOption: 'auto',
      }),
    } as unknown as MasterService;

    const service = new BarcodeMasterService(fakeMasterService);
    await assert.rejects(
      () => service.updateBarcode(orgId, userId, 'product', itemId, { barcodeOption: 'manual' }),
      /Barcode value is required when barcodeOption is manual/,
    );
  });

  it('updateBarcode rejects manual mode when explicit empty barcode is sent', async () => {
    const fakeMasterService = {
      getById: async () => ({
        productId: itemId,
        barcode: 'BC1234567890AB',
        barcodeOption: 'auto',
      }),
    } as unknown as MasterService;

    const service = new BarcodeMasterService(fakeMasterService);
    await assert.rejects(
      () =>
        service.updateBarcode(orgId, userId, 'product', itemId, {
          barcodeOption: 'manual',
          barcode: '   ',
        }),
      /Barcode value is required when barcodeOption is manual/,
    );
  });

  it('listQuotationsQuerySchema validates productId UUID and listLeadsQuerySchema accepts followUpFrom/To', () => {
    const validQuotation = listQuotationsQuerySchema.parse({
      page: 1,
      limit: 10,
      productId: itemId,
    });
    assert.equal(validQuotation.productId, itemId);

    assert.throws(() =>
      listQuotationsQuerySchema.parse({ page: 1, limit: 10, productId: 'not-a-uuid' }),
    );

    const validLeadQuery = listLeadsQuerySchema.parse({
      page: 1,
      limit: 50,
      followUpFrom: 1796409000,
      followUpTo: 1796495400,
    });
    assert.equal(validLeadQuery.followUpFrom, 1796409000);
    assert.equal(validLeadQuery.followUpTo, 1796495400);
  });

  it('MasterService.create retries auto-barcode generation on uq_products_org_barcode 23505 conflict', async () => {
    let attempts = 0;
    const barcodesSeen: Array<string | null | undefined> = [];
    const fakeRepo = {
      createWithAudit: async (
        _config: unknown,
        _orgId: string,
        _userId: string,
        _now: number,
        input: { barcode?: string | null },
      ) => {
        attempts += 1;
        barcodesSeen.push(input.barcode ?? null);
        if (attempts === 1) {
          throw new QueryFailedError('INSERT INTO products ...', [], {
            code: '23505',
            constraint: 'uq_products_org_barcode',
          } as unknown as Error);
        }
        return {
          productId: itemId,
          code: 'PRD001',
          name: 'RO Purifier',
          sku: 'RO-100',
          barcodeOption: 'auto',
          barcode: input.barcode ?? 'BC_RETRY',
        };
      },
    } as unknown as MasterRepository;

    const masterService = new MasterService(
      fakeRepo,
      {} as MasterAuditRepository,
      {} as MediaService,
    );

    const saved = await masterService.create('products', orgId, userId, {
      name: 'RO Purifier',
      sku: 'RO-100',
      unitId: itemId,
      barcodeOption: 'auto',
    });

    assert.equal(attempts, 2);
    assert.equal(barcodesSeen[0], null);
    assert.match(String(barcodesSeen[1] ?? ''), /^BC[0-9A-F]{12}$/);
    assert.equal((saved as { barcode?: string }).barcode, barcodesSeen[1]);
  });

  it('MasterService.create rejects manual duplicate barcode with ApiError without retrying', async () => {
    let attempts = 0;
    const fakeRepo = {
      createWithAudit: async () => {
        attempts += 1;
        throw new QueryFailedError('INSERT INTO products ...', [], {
          code: '23505',
          constraint: 'uq_products_org_barcode',
        } as unknown as Error);
      },
    } as unknown as MasterRepository;

    const masterService = new MasterService(
      fakeRepo,
      {} as MasterAuditRepository,
      {} as MediaService,
    );

    await assert.rejects(
      () =>
        masterService.create('products', orgId, userId, {
          name: 'RO Purifier',
          sku: 'RO-100',
          unitId: itemId,
          barcodeOption: 'manual',
          barcode: '890123456789',
        }),
      /Barcode already exists for this organization/,
    );
    assert.equal(attempts, 1);
  });

  it('MasterService.update retries auto-barcode generation on uq_spare_parts_org_barcode 23505 conflict', async () => {
    let attempts = 0;
    const fakeRepo = {
      findById: async () => ({
        sparePartId: itemId,
        code: 'SPR001',
        name: 'Membrane',
        sku: 'MEM-100',
        barcodeOption: 'manual',
        barcode: '890123456789',
      }),
      updateWithAudit: async (
        _entity: unknown,
        _pk: string,
        _orgId: string,
        _id: string,
        patch: { barcode?: string | null },
      ) => {
        attempts += 1;
        if (attempts === 1) {
          throw new QueryFailedError('UPDATE spare_parts ...', [], {
            code: '23505',
            constraint: 'uq_spare_parts_org_barcode',
          } as unknown as Error);
        }
        return {
          sparePartId: itemId,
          code: 'SPR001',
          name: 'Membrane',
          sku: 'MEM-100',
          barcodeOption: 'auto',
          barcode: patch.barcode,
        };
      },
    } as unknown as MasterRepository;

    const masterService = new MasterService(
      fakeRepo,
      {} as MasterAuditRepository,
      {} as MediaService,
    );

    const updated = await masterService.update('spare-parts', orgId, userId, itemId, {
      barcodeOption: 'auto',
      barcode: null,
    });

    assert.equal(attempts, 2);
    assert.match(String((updated as { barcode?: string }).barcode ?? ''), /^BC[0-9A-F]{12}$/);
  });
});
