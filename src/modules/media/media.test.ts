import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ApiError } from '../../models/api-error';
import { MediaAsset } from '../../models/entities/media-asset';
import { MEDIA_ENTITY_TYPES, MEDIA_MAX_FILES_PER_REQUEST } from './media.config';
import { mediaSchemas } from './media.schema';
import { MediaService, validateFile } from './media.service';
import { buildStorageKey, detectImageMime, sanitizeOriginalName } from './media.utils';

const ORG = '11111111-1111-4111-8111-111111111111';
const PRODUCT = '22222222-2222-4222-8222-222222222222';
const OTHER_PRODUCT = '33333333-3333-4333-8333-333333333333';

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.from([0x24, 0, 0, 0]), Buffer.from('WEBPVP8 ')]);
const TEXT = Buffer.from('hello, this is not an image');

function file(buffer: Buffer, originalname = 'photo.jpg', mimetype = 'image/jpeg') {
  return { buffer, size: buffer.length, mimetype, originalname };
}

/** In-memory stand-ins for the repository and storage, enough to exercise service rules. */
function createHarness() {
  const rows: MediaAsset[] = [];
  const objects = new Set<string>();
  const deleted: string[] = [];
  let seq = 0;

  const active = (r: MediaAsset) => !r.isDeleted;
  const repo = {
    transaction: <T>(work: (m: unknown) => Promise<T>) => work({}),
    ownerExists: async (_t: string, id: string) => id === PRODUCT || id === OTHER_PRODUCT,
    insert: async (row: Partial<MediaAsset>) => {
      seq += 1;
      const saved = { ...row, mediaId: `00000000-0000-4000-8000-${String(seq).padStart(12, '0')}` } as MediaAsset;
      rows.push(saved);
      return saved;
    },
    findActiveById: async (_o: string, id: string) => rows.find((r) => r.mediaId === id && active(r)) ?? null,
    findActiveByIds: async (_o: string, _t: string, ids: string[]) =>
      rows.filter((r) => ids.includes(r.mediaId) && active(r)),
    findByEntity: async (_o: string, _t: string, entityId: string) =>
      rows.filter((r) => r.entityId === entityId && active(r)).sort((a, b) => a.sortOrder - b.sortOrder),
    findByEntities: async (_o: string, _t: string, ids: string[]) =>
      rows.filter((r) => r.entityId && ids.includes(r.entityId) && active(r)),
    countByEntity: async (_o: string, _t: string, entityId: string) =>
      rows.filter((r) => r.entityId === entityId && active(r)).length,
    update: async (id: string, patch: Partial<MediaAsset>) => {
      Object.assign(rows.find((r) => r.mediaId === id)!, patch);
    },
    softDelete: async (ids: string[]) => {
      rows.filter((r) => ids.includes(r.mediaId)).forEach((r) => Object.assign(r, { isDeleted: true, isPrimary: false }));
    },
    findOrphans: async (before: number) => rows.filter((r) => r.entityId === null && active(r) && r.createdDate < before),
  };
  const storage = {
    putObject: async ({ key }: { key: string }) => void objects.add(key),
    deleteObject: async (key: string) => {
      objects.delete(key);
      deleted.push(key);
    },
    getPublicUrl: (key: string) => `https://cdn.example.com/${key}`,
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const service = new MediaService(repo as any, storage as any);
  return { service, rows, objects, deleted };
}

describe('Media Module - Unit Tests', () => {
  describe('detectImageMime', () => {
    it('detects JPEG, PNG and WEBP from magic bytes', () => {
      assert.equal(detectImageMime(JPEG), 'image/jpeg');
      assert.equal(detectImageMime(PNG), 'image/png');
      assert.equal(detectImageMime(WEBP), 'image/webp');
    });
    it('rejects non-images and truncated buffers', () => {
      assert.equal(detectImageMime(TEXT), null);
      assert.equal(detectImageMime(Buffer.from([0xff, 0xd8])), null);
      assert.equal(detectImageMime(Buffer.alloc(0)), null);
    });
  });

  describe('buildStorageKey', () => {
    it('is tenant-scoped, dated, and never contains the user filename', () => {
      const key = buildStorageKey({
        organizationId: ORG,
        entityType: 'product',
        mime: 'image/png',
        now: new Date(Date.UTC(2026, 0, 5)),
        id: 'abc',
      });
      assert.equal(key, `${ORG}/product/2026/01/abc.png`);
    });
    it('generates unique keys by default', () => {
      const a = buildStorageKey({ organizationId: ORG, entityType: 'product', mime: 'image/jpeg' });
      const b = buildStorageKey({ organizationId: ORG, entityType: 'product', mime: 'image/jpeg' });
      assert.notEqual(a, b);
      assert.match(a, /\.jpg$/);
    });
  });

  describe('sanitizeOriginalName', () => {
    it('strips path components and control characters', () => {
      assert.equal(sanitizeOriginalName('../../etc/passwd'), 'passwd');
      assert.equal(sanitizeOriginalName('C:\\Users\\me\\pic\u0000.jpg'), 'pic.jpg');
      assert.equal(sanitizeOriginalName(''), null);
    });
  });

  describe('validateFile', () => {
    it('accepts a real image regardless of the claimed MIME type', () => {
      assert.equal(validateFile('product', file(PNG, 'x.jpg', 'image/jpeg')), 'image/png');
    });
    it('rejects a text file renamed to .jpg', () => {
      assert.throws(() => validateFile('product', file(TEXT, 'fake.jpg')), (e: unknown) => {
        return e instanceof ApiError && e.type === 'Media.unsupportedType';
      });
    });
    it('rejects empty and oversized files', () => {
      assert.throws(() => validateFile('product', file(Buffer.alloc(0))), ApiError);
      const big = { ...file(JPEG), size: 50 * 1024 * 1024 };
      assert.throws(() => validateFile('product', big), (e: unknown) => {
        return e instanceof ApiError && e.type === 'Media.fileTooLarge';
      });
    });
  });

  describe('schemas and config', () => {
    it('only accepts registered entity types', () => {
      assert.equal(mediaSchemas.upload.safeParse({ entityType: 'product' }).success, true);
      assert.equal(mediaSchemas.upload.safeParse({ entityType: 'nope' }).success, false);
      assert.equal(mediaSchemas.upload.safeParse({ entityType: 'product', entityId: '' }).success, true);
    });
    it('rejects duplicate mediaIds on attach', () => {
      const id = '44444444-4444-4444-8444-444444444444';
      const res = mediaSchemas.attach.safeParse({ entityType: 'product', entityId: PRODUCT, mediaIds: [id, id] });
      assert.equal(res.success, false);
    });
    it('per-request file cap covers every entity type', () => {
      for (const cfg of Object.values(MEDIA_ENTITY_TYPES)) {
        assert.ok(cfg.maxFiles <= MEDIA_MAX_FILES_PER_REQUEST);
      }
    });
  });

  describe('MediaService', () => {
    it('uploads as pending, then attach orders, sets primary and removes dropped images', async () => {
      const { service, rows, objects, deleted } = createHarness();
      const uploaded = await service.upload({
        organizationId: ORG,
        userId: '',
        entityType: 'product',
        files: [file(JPEG, 'a.jpg'), file(PNG, 'b.png'), file(WEBP, 'c.webp')],
      });
      assert.equal(uploaded.length, 3);
      assert.ok(uploaded.every((m) => m.entityId === null && m.url.startsWith('https://cdn.example.com/')));
      assert.equal(objects.size, 3);

      const [a, b, c] = uploaded.map((m) => m.mediaId);
      const attached = await service.attach(ORG, { entityType: 'product', entityId: PRODUCT, mediaIds: [b, a, c] });
      assert.deepEqual(attached.map((m) => m.mediaId), [b, a, c]);
      assert.deepEqual(attached.map((m) => m.isPrimary), [true, false, false]);

      // Re-attach without `a`: it is soft-deleted and its object removed.
      const after = await service.attach(ORG, { entityType: 'product', entityId: PRODUCT, mediaIds: [c, b] });
      assert.deepEqual(after.map((m) => m.mediaId), [c, b]);
      assert.equal(rows.find((r) => r.mediaId === a)!.isDeleted, true);
      assert.equal(deleted.length, 1);
      assert.equal(objects.size, 2);

      const refs = await service.findRefsByEntities(ORG, 'product', [PRODUCT, OTHER_PRODUCT]);
      assert.equal(refs.get(PRODUCT)!.length, 2);
      assert.equal(refs.has(OTHER_PRODUCT), false);
    });

    it('refuses to attach images owned by another record', async () => {
      const { service } = createHarness();
      const [m] = await service.upload({ organizationId: ORG, userId: '', entityType: 'product', files: [file(JPEG)] });
      await service.attach(ORG, { entityType: 'product', entityId: PRODUCT, mediaIds: [m.mediaId] });
      await assert.rejects(
        service.attach(ORG, { entityType: 'product', entityId: OTHER_PRODUCT, mediaIds: [m.mediaId] }),
        ApiError,
      );
    });

    it('rejects a batch containing any invalid file before storing anything', async () => {
      const { service, objects } = createHarness();
      await assert.rejects(
        service.upload({ organizationId: ORG, userId: '', entityType: 'product', files: [file(JPEG), file(TEXT)] }),
        ApiError,
      );
      assert.equal(objects.size, 0);
    });

    it('enforces the per-entity file limit', async () => {
      const { service } = createHarness();
      const max = MEDIA_ENTITY_TYPES.product.maxFiles;
      await assert.rejects(
        service.upload({
          organizationId: ORG,
          userId: '',
          entityType: 'product',
          files: Array.from({ length: max + 1 }, () => file(JPEG)),
        }),
        ApiError,
      );
    });

    it('promotes the next image when the primary is deleted', async () => {
      const { service } = createHarness();
      const ups = await service.upload({
        organizationId: ORG,
        userId: '',
        entityType: 'product',
        entityId: PRODUCT,
        files: [file(JPEG), file(PNG)],
      });
      assert.equal(ups[0].isPrimary, true);
      await service.remove(ORG, ups[0].mediaId);
      const list = await service.list(ORG, 'product', PRODUCT);
      assert.equal(list.length, 1);
      assert.equal(list[0].isPrimary, true);
    });

    it('purges pending uploads older than the TTL', async () => {
      const { service, rows, objects } = createHarness();
      await service.upload({ organizationId: ORG, userId: '', entityType: 'product', files: [file(JPEG)] });
      rows[0].createdDate -= 25 * 3600;
      assert.equal(await service.purgeOrphans(), 1);
      assert.equal(objects.size, 0);
    });
  });
});
