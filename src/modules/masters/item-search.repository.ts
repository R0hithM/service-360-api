import { Service } from 'typedi';
import { ObjectLiteral, SelectQueryBuilder } from 'typeorm';
import { dbConfig } from '../../config/db';
import { Product } from '../../models/entities/product';
import { ProductCategory, Unit } from '../../models/entities/simple-masters';
import { SparePart } from '../../models/entities/spare-part';
import { Tax } from '../../models/entities/tax';
import { Warranty } from '../../models/entities/warranty';
import { ItemSearchFilter } from './item-search.schema';

/**
 * Flat row for a matched product / spare part, fetched via a raw select so no
 * full entities are hydrated. Numeric columns come back as strings from pg.
 */
export interface StockItemSearchRow {
  id: string;
  code: string;
  name: string;
  sku: string;
  barcode: string | null;
  hsn: string | null;
  categoryId: string | null;
  categoryName: string | null;
  mrp: string;
  sellPrice: string;
  cost: string;
  stock: number;
  negativeStockAllowed: boolean;
  unitId: string | null;
  unitName: string | null;
  taxId: string | null;
  taxName: string | null;
  taxRate: string | null;
  total: string;
}

export interface ProductSearchRow extends StockItemSearchRow {
  warrantyMonths: string | number | null;
  warrantyName: string | null;
  warrantyDuration: string | null;
  installationRequired: boolean | null;
  serviceRequired: boolean | null;
}

export interface ItemSearchPage<T> {
  rows: T[];
  total: number;
}

/** Escapes LIKE wildcards so user input such as "50%" is matched literally. */
function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}

/** Bound parameters shared by every search query. */
function searchParams(filter: ItemSearchFilter) {
  const escaped = escapeLike(filter.q);
  return {
    organizationId: filter.organizationId,
    exact: filter.q.toLowerCase(),
    contains: `%${escaped}%`,
    prefix: `${escaped}%`,
  };
}

/**
 * Runs a ranked search query. Exact code / sku / barcode matches rank first
 * (so a scanned barcode is always on top), then name-prefix matches, then the
 * rest, ties broken by name. COUNT(*) OVER() carries the total match count
 * alongside the limited rows.
 */
async function runRanked<T extends { total: string }>(
  qb: SelectQueryBuilder<ObjectLiteral>,
  alias: string,
  rankSql: string,
  limit: number,
): Promise<ItemSearchPage<T>> {
  const rows = (await qb
    .addSelect('COUNT(*) OVER()', 'total')
    .addSelect(rankSql, 'rank')
    .orderBy('rank', 'ASC')
    .addOrderBy(`${alias}.name`, 'ASC')
    .limit(limit)
    .getRawMany()) as T[];

  return { rows, total: rows.length > 0 ? Number(rows[0].total) : 0 };
}

@Service()
export class ItemSearchRepository {
  async searchProducts(filter: ItemSearchFilter): Promise<ItemSearchPage<ProductSearchRow>> {
    const a = 'p';
    const qb = dbConfig
      .getRepository(Product)
      .createQueryBuilder(a)
      .leftJoin(Unit, 'u', `u.unitId = ${a}.unitId AND u.organizationId = ${a}.organizationId`)
      .leftJoin(Tax, 't', `t.taxId = ${a}.taxId AND t.organizationId = ${a}.organizationId`)
      .leftJoin(
        ProductCategory,
        'pc',
        `pc.productCategoryId = ${a}.categoryId AND pc.organizationId = ${a}.organizationId`,
      )
      .leftJoin(Warranty, 'w', `w.warrantyId = ${a}.warrantyId AND w.organizationId = ${a}.organizationId`)
      .select(`${a}.productId`, 'id')
      .addSelect(`${a}.code`, 'code')
      .addSelect(`${a}.name`, 'name')
      .addSelect(`${a}.sku`, 'sku')
      .addSelect(`${a}.barcode`, 'barcode')
      .addSelect(`${a}.hsn`, 'hsn')
      .addSelect('pc.productCategoryId', 'categoryId')
      .addSelect('pc.name', 'categoryName')
      .addSelect(`${a}.mrp`, 'mrp')
      .addSelect(`${a}.sellPrice`, 'sellPrice')
      .addSelect(`${a}.cost`, 'cost')
      .addSelect(`${a}.stock`, 'stock')
      .addSelect(`${a}.negativeStockAllowed`, 'negativeStockAllowed')
      .addSelect('u.unitId', 'unitId')
      .addSelect('u.name', 'unitName')
      .addSelect('t.taxId', 'taxId')
      .addSelect('t.name', 'taxName')
      .addSelect('t.rate', 'taxRate')
      .addSelect(`${a}.warrantyMonths`, 'warrantyMonths')
      .addSelect(`${a}.installationRequired`, 'installationRequired')
      .addSelect(`${a}.serviceRequired`, 'serviceRequired')
      .addSelect('w.name', 'warrantyName')
      .addSelect('w.duration', 'warrantyDuration')
      .where(`${a}.organizationId = :organizationId`)
      .andWhere(`${a}.isActive = true`);

    const q = (filter.q || '').trim();
    if (q) {
      qb.andWhere(
        `(
          ${a}.name ILIKE :contains
          OR ${a}.code ILIKE :contains
          OR ${a}.sku ILIKE :contains
          OR ${a}.barcode ILIKE :contains
        )`,
      ).setParameters(searchParams(filter));

      const rankSql = `CASE
          WHEN LOWER(${a}.code) = :exact
            OR LOWER(${a}.sku) = :exact
            OR LOWER(${a}.barcode) = :exact THEN 0
          WHEN ${a}.name ILIKE :prefix THEN 1
          ELSE 2
        END`;

      return runRanked<ProductSearchRow>(
        qb as SelectQueryBuilder<ObjectLiteral>,
        a,
        rankSql,
        filter.limit,
      );
    }

    qb.setParameters({ organizationId: filter.organizationId });
    return runRanked<ProductSearchRow>(
      qb as SelectQueryBuilder<ObjectLiteral>,
      a,
      '0',
      filter.limit,
    );
  }

  searchSpareParts(filter: ItemSearchFilter): Promise<ItemSearchPage<StockItemSearchRow>> {
    return this.searchStockItems(SparePart, 'sp', 'sparePartId', filter);
  }

  /** Products and spare parts share the searchable / returned columns. */
  private async searchStockItems(
    entity: typeof Product | typeof SparePart,
    alias: string,
    pk: 'productId' | 'sparePartId',
    filter: ItemSearchFilter,
  ): Promise<ItemSearchPage<StockItemSearchRow>> {
    const a = alias;
    const qb = dbConfig
      .getRepository<Product | SparePart>(entity)
      .createQueryBuilder(a)
      .leftJoin(Unit, 'u', `u.unitId = ${a}.unitId AND u.organizationId = ${a}.organizationId`)
      .leftJoin(Tax, 't', `t.taxId = ${a}.taxId AND t.organizationId = ${a}.organizationId`)
      .leftJoin(
        ProductCategory,
        'pc',
        `pc.productCategoryId = ${a}.categoryId AND pc.organizationId = ${a}.organizationId`,
      )
      .select(`${a}.${pk}`, 'id')
      .addSelect(`${a}.code`, 'code')
      .addSelect(`${a}.name`, 'name')
      .addSelect(`${a}.sku`, 'sku')
      .addSelect(`${a}.barcode`, 'barcode')
      .addSelect(`${a}.hsn`, 'hsn')
      .addSelect('pc.productCategoryId', 'categoryId')
      .addSelect('pc.name', 'categoryName')
      .addSelect(`${a}.mrp`, 'mrp')
      .addSelect(`${a}.sellPrice`, 'sellPrice')
      .addSelect(`${a}.cost`, 'cost')
      .addSelect(`${a}.stock`, 'stock')
      .addSelect(`${a}.negativeStockAllowed`, 'negativeStockAllowed')
      .addSelect('u.unitId', 'unitId')
      .addSelect('u.name', 'unitName')
      .addSelect('t.taxId', 'taxId')
      .addSelect('t.name', 'taxName')
      .addSelect('t.rate', 'taxRate')
      .where(`${a}.organizationId = :organizationId`)
      .andWhere(`${a}.isActive = true`);

    const q = (filter.q || '').trim();
    if (q) {
      qb.andWhere(
        `(
          ${a}.name ILIKE :contains
          OR ${a}.code ILIKE :contains
          OR ${a}.sku ILIKE :contains
          OR ${a}.barcode ILIKE :contains
        )`,
      ).setParameters(searchParams(filter));

      const rankSql = `CASE
          WHEN LOWER(${a}.code) = :exact
            OR LOWER(${a}.sku) = :exact
            OR LOWER(${a}.barcode) = :exact THEN 0
          WHEN ${a}.name ILIKE :prefix THEN 1
          ELSE 2
        END`;

      return runRanked<StockItemSearchRow>(
        qb as SelectQueryBuilder<ObjectLiteral>,
        a,
        rankSql,
        filter.limit,
      );
    }

    qb.setParameters({ organizationId: filter.organizationId });
    return runRanked<StockItemSearchRow>(
      qb as SelectQueryBuilder<ObjectLiteral>,
      a,
      '0',
      filter.limit,
    );
  }
}
