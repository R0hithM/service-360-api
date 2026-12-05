import { Service } from 'typedi';
import { z } from 'zod';
import { PAGINATION } from '../../config/constants';
import { dbConfig } from '../../config/db';
import { ApiError } from '../../models/api-error';
import { MasterService } from './master.service';
import { ProductRecord, SparePartRecord } from './specialized-masters.dto';

export type BarcodeItemType = 'product' | 'spare_part';

export interface BarcodeMasterItem {
  id: string;
  itemType: BarcodeItemType;
  code: string;
  name: string;
  sku: string;
  description: string | null;
  barcode: string | null;
  barcodeOption: 'auto' | 'manual';
  mrp: number;
  sellPrice: number;
  isActive: boolean;
  createdDate: number;
  updatedDate: number;
}

export interface BarcodeMasterListResult {
  totalPages: number;
  totalElements: number;
  pageOffset: number;
  pageSize: number;
  data: BarcodeMasterItem[];
}

export const listBarcodesQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(PAGINATION.DEFAULT_PAGE),
  limit: z.coerce.number().int().min(1).max(100).default(PAGINATION.DEFAULT_LIMIT),
  search: z.string().trim().max(120).optional(),
  itemType: z.enum(['all', 'product', 'spare_part']).default('all'),
  barcodeOption: z.enum(['all', 'auto', 'manual']).default('all'),
  isActive: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
});

export type ListBarcodesQuery = z.infer<typeof listBarcodesQuerySchema>;

export const updateBarcodeParamsSchema = z.object({
  itemType: z.enum(['product', 'spare_part']),
  id: z.string().uuid(),
});

export const updateBarcodeBodySchema = z
  .object({
    barcodeOption: z.enum(['auto', 'manual']).optional(),
    barcode: z.string().trim().max(50).nullable().optional(),
  })
  .refine((data) => data.barcodeOption !== undefined || data.barcode !== undefined, {
    message: 'At least one of barcodeOption or barcode is required',
  });

export type UpdateBarcodeBody = z.infer<typeof updateBarcodeBodySchema>;

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}

@Service()
export class BarcodeMasterService {
  constructor(private readonly masterService: MasterService) {}

  async list(organizationId: string, query: ListBarcodesQuery): Promise<BarcodeMasterListResult> {
    const params: unknown[] = [organizationId];
    const filters: string[] = [];

    if (query.itemType !== 'all') {
      params.push(query.itemType);
      filters.push(`item_type = $${params.length}`);
    }

    if (query.barcodeOption !== 'all') {
      params.push(query.barcodeOption);
      filters.push(`barcode_option = $${params.length}`);
    }

    if (query.isActive !== undefined) {
      params.push(query.isActive);
      filters.push(`is_active = $${params.length}`);
    }

    const search = query.search?.trim();
    if (search) {
      params.push(`%${escapeLike(search)}%`);
      const p = `$${params.length}`;
      filters.push(
        `(code ILIKE ${p} ESCAPE '\\' OR name ILIKE ${p} ESCAPE '\\' OR sku ILIKE ${p} ESCAPE '\\' OR COALESCE(barcode, '') ILIKE ${p} ESCAPE '\\')`,
      );
    }

    const whereClause = filters.length > 0 ? `WHERE ${filters.join(' AND ')}` : '';
    const offset = (query.page - 1) * query.limit;
    params.push(query.limit);
    const limitParam = `$${params.length}`;
    params.push(offset);
    const offsetParam = `$${params.length}`;

    const sql = `
      WITH combined AS (
        SELECT
          product_id AS id,
          'product'::text AS item_type,
          code,
          name,
          sku,
          description,
          barcode,
          barcode_option,
          mrp::float8 AS mrp,
          sell_price::float8 AS sell_price,
          is_active,
          created_date,
          updated_date
        FROM products
        WHERE organization_id = $1
        UNION ALL
        SELECT
          spare_part_id AS id,
          'spare_part'::text AS item_type,
          code,
          name,
          sku,
          description,
          barcode,
          barcode_option,
          mrp::float8 AS mrp,
          sell_price::float8 AS sell_price,
          is_active,
          created_date,
          updated_date
        FROM spare_parts
        WHERE organization_id = $1
      )
      SELECT
        id,
        item_type AS "itemType",
        code,
        name,
        sku,
        description,
        barcode,
        barcode_option AS "barcodeOption",
        mrp,
        sell_price AS "sellPrice",
        is_active AS "isActive",
        created_date AS "createdDate",
        updated_date AS "updatedDate",
        COUNT(*) OVER()::int AS "totalElements"
      FROM combined
      ${whereClause}
      ORDER BY updated_date DESC, name ASC
      LIMIT ${limitParam} OFFSET ${offsetParam}
    `;

    const rows = (await dbConfig.query(sql, params)) as Array<
      BarcodeMasterItem & { totalElements: number }
    >;

    const totalElements = rows.length > 0 ? Number(rows[0].totalElements) : 0;
    const totalPages = totalElements === 0 ? 0 : Math.ceil(totalElements / query.limit);

    const data: BarcodeMasterItem[] = rows.map(({ totalElements: _ignored, ...item }) => ({
      ...item,
      mrp: Number(item.mrp ?? 0),
      sellPrice: Number(item.sellPrice ?? 0),
      createdDate: Number(item.createdDate ?? 0),
      updatedDate: Number(item.updatedDate ?? 0),
    }));

    return {
      totalPages,
      totalElements,
      pageOffset: query.page,
      pageSize: query.limit,
      data,
    };
  }

  async updateBarcode(
    organizationId: string,
    userId: string,
    itemType: BarcodeItemType,
    id: string,
    body: UpdateBarcodeBody,
  ): Promise<BarcodeMasterItem> {
    const resource = itemType === 'product' ? 'products' : 'spare-parts';
    const existing = (await this.masterService.getById(
      resource,
      organizationId,
      id,
    )) as unknown as ProductRecord | SparePartRecord;

    const effectiveOption = body.barcodeOption ?? existing.barcodeOption;
    const trimmedIncoming =
      body.barcode !== undefined ? (body.barcode?.trim() || null) : undefined;
    const effectiveBarcode =
      trimmedIncoming !== undefined ? trimmedIncoming : (existing.barcode?.trim() || null);

    if (effectiveOption === 'manual' && !effectiveBarcode) {
      throw new ApiError(
        'Masters.updateBarcode',
        'Barcode value is required when barcodeOption is manual',
      );
    }

    const updatePayload: { barcodeOption?: 'auto' | 'manual'; barcode?: string | null } = {
      ...(body.barcodeOption !== undefined ? { barcodeOption: body.barcodeOption } : {}),
      ...(trimmedIncoming !== undefined
        ? { barcode: trimmedIncoming }
        : effectiveOption === 'auto' && !effectiveBarcode
          ? { barcode: null }
          : {}),
    };

    const updated = (await this.masterService.update(
      resource,
      organizationId,
      userId,
      id,
      updatePayload,
    )) as unknown as ProductRecord | SparePartRecord;

    return {
      id,
      itemType,
      code: updated.code,
      name: updated.name,
      sku: updated.sku,
      description: updated.description ?? null,
      barcode: updated.barcode ?? null,
      barcodeOption: updated.barcodeOption,
      mrp: Number(updated.mrp ?? 0),
      sellPrice: Number(updated.sellPrice ?? 0),
      isActive: Boolean(updated.isActive),
      createdDate: Number(updated.createdDate ?? 0),
      updatedDate: Number(updated.updatedDate ?? 0),
    };
  }
}
