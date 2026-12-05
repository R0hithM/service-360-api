import 'reflect-metadata';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { generateAutoBarcode, resolveBarcodeValue } from './masters.mapper';
import { BarcodeMasterService } from './barcode-master.service';
import { MasterService } from './master.service';
import { listQuotationsQuerySchema } from '../quotations/quotations.schema';
import { listLeadsQuerySchema } from '../leads/leads.schema';

describe('Barcode Master & PR #73 Fixes', () => {
  const orgId = '11111111-1111-4111-8111-111111111111';
  const userId = '22222222-2222-4222-8222-222222222222';
  const itemId = '33333333-3333-4333-8333-333333333333';

  it('generateAutoBarcode produces unique 14-char BC+hex values across rapid calls', () => {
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
});
