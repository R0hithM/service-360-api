import { dbConfig } from '../../../config/db';
import {
  GlobalSearchItem,
  ProviderSearchOutput,
  SearchProvider,
  SearchProviderContext,
} from '../search-provider.types';
import { buildOrderByClause, formatInr, scoreFieldMatch } from '../search-ranking.service';

export const inventoryProvider: SearchProvider = {
  category: 'inventory',
  label: 'Products & Spares',
  requiredPermissions: ['inventory:view'],
  vertical: 'shared',
  async search(ctx: SearchProviderContext): Promise<ProviderSearchOutput> {
    const productOrderBy = buildOrderByClause(
      ctx.sort,
      `CASE
         WHEN LOWER(p.code) = LOWER($4) OR LOWER(p.sku) = LOWER($4) OR LOWER(COALESCE(p.barcode,'')) = LOWER($4) OR LOWER(COALESCE(p.hsn,'')) = LOWER($4) THEN 0
         WHEN LOWER(p.name) = LOWER($4) THEN 1
         WHEN p.code ILIKE $5 OR p.sku ILIKE $5 OR COALESCE(p.hsn,'') ILIKE $5 OR p.name ILIKE $5 THEN 2
         ELSE 3
       END ASC`,
      `COALESCE(p.updated_date, p.created_date, 0) DESC, p.name ASC`,
    );
    const spareOrderBy = buildOrderByClause(
      ctx.sort,
      `CASE
         WHEN LOWER(s.code) = LOWER($4) OR LOWER(s.sku) = LOWER($4) OR LOWER(COALESCE(s.barcode,'')) = LOWER($4) OR LOWER(COALESCE(s.hsn,'')) = LOWER($4) THEN 0
         WHEN LOWER(s.name) = LOWER($4) THEN 1
         WHEN s.code ILIKE $5 OR s.sku ILIKE $5 OR COALESCE(s.hsn,'') ILIKE $5 OR s.name ILIKE $5 THEN 2
         ELSE 3
       END ASC`,
      `COALESCE(s.updated_date, s.created_date, 0) DESC, s.name ASC`,
    );

    const [products, spares] = await Promise.all([
      dbConfig.query(
        `SELECT p.product_id AS id, p.code, p.name, p.sku, p.barcode, p.hsn, p.stock, p.sell_price::numeric AS sell_price,
                pc.name AS category_name, b.name AS brand_name,
                COALESCE(p.updated_date, p.created_date, 0) AS ts,
                COUNT(*) OVER()::int AS total_count
         FROM products p
         LEFT JOIN product_categories pc ON pc.product_category_id = p.category_id AND pc.organization_id = p.organization_id
         LEFT JOIN brands b ON b.brand_id = p.brand_id AND b.organization_id = p.organization_id
         WHERE p.organization_id = $1 AND p.is_active = TRUE
           AND (p.name ILIKE $2 OR p.code ILIKE $2 OR p.sku ILIKE $2 OR COALESCE(b.name,'') ILIKE $2 OR COALESCE(p.hsn,'') ILIKE $2 OR COALESCE(p.barcode,'') ILIKE $2)
         ${productOrderBy}
         LIMIT $3`,
        [ctx.organizationId, ctx.pattern, ctx.limit, ctx.query, ctx.prefixPattern],
      ) as Promise<
        Array<{
          id: string;
          code: string;
          name: string;
          sku: string;
          barcode?: string | null;
          hsn: string | null;
          stock: number;
          sell_price: number;
          category_name: string | null;
          brand_name: string | null;
          ts?: number;
          total_count?: number;
        }>
      >,
      dbConfig.query(
        `SELECT s.spare_part_id AS id, s.code, s.name, s.sku, s.barcode, s.hsn, s.stock, s.sell_price::numeric AS sell_price,
                b.name AS brand_name,
                COALESCE(s.updated_date, s.created_date, 0) AS ts,
                COUNT(*) OVER()::int AS total_count
         FROM spare_parts s
         LEFT JOIN brands b ON b.brand_id = s.brand_id AND b.organization_id = s.organization_id
         WHERE s.organization_id = $1 AND s.is_active = TRUE
           AND (s.name ILIKE $2 OR s.code ILIKE $2 OR s.sku ILIKE $2 OR COALESCE(b.name,'') ILIKE $2 OR COALESCE(s.hsn,'') ILIKE $2 OR COALESCE(s.barcode,'') ILIKE $2)
         ${spareOrderBy}
         LIMIT $3`,
        [ctx.organizationId, ctx.pattern, ctx.limit, ctx.query, ctx.prefixPattern],
      ) as Promise<
        Array<{
          id: string;
          code: string;
          name: string;
          sku: string;
          barcode?: string | null;
          hsn: string | null;
          stock: number;
          sell_price: number;
          brand_name: string | null;
          ts?: number;
          total_count?: number;
        }>
      >,
    ]);

    const productItems: GlobalSearchItem[] = products.map((p) => {
      const { score, matchType } = scoreFieldMatch(ctx.query, ctx.normalizedDigits, {
        code: p.code,
        skuOrBarcode: p.sku,
        barcode: p.barcode,
        hsn: p.hsn,
        name: p.name,
        extra: `${p.brand_name ?? ''} ${p.category_name ?? ''}`,
      });
      return {
        id: `prd-${p.id}`,
        category: 'inventory',
        title: p.name,
        code: p.code,
        subtitle: [p.brand_name, p.category_name, `SKU: ${p.sku}`, p.hsn ? `HSN: ${p.hsn}` : null].filter(Boolean).join(' • '),
        badge: `Stock: ${p.stock}`,
        badgeTone: p.stock > 0 ? 'success' : 'destructive',
        metaRightValue: formatInr(p.sell_price),
        actionLabel: 'View Product',
        route: `/inventory?tab=products&search=${encodeURIComponent(p.code)}`,
        score,
        matchType,
        timestamp: Number(p.ts || 0),
      };
    });

    const spareItems: GlobalSearchItem[] = spares.map((s) => {
      const { score, matchType } = scoreFieldMatch(ctx.query, ctx.normalizedDigits, {
        code: s.code,
        skuOrBarcode: s.sku,
        barcode: s.barcode,
        hsn: s.hsn,
        name: s.name,
        extra: `${s.brand_name ?? ''}`,
      });
      return {
        id: `spr-${s.id}`,
        category: 'inventory',
        title: s.name,
        code: s.code,
        subtitle: ['Spare Part', s.brand_name, `SKU: ${s.sku}`, s.hsn ? `HSN: ${s.hsn}` : null].filter(Boolean).join(' • '),
        badge: `Stock: ${s.stock}`,
        badgeTone: s.stock > 0 ? 'success' : 'destructive',
        metaRightValue: formatInr(s.sell_price),
        actionLabel: 'View Spare',
        route: `/inventory?tab=spares&search=${encodeURIComponent(s.code)}`,
        score,
        matchType,
        timestamp: Number(s.ts || 0),
      };
    });

    const productsTotal = products.length > 0 && products[0].total_count !== undefined ? Number(products[0].total_count) : products.length;
    const sparesTotal = spares.length > 0 && spares[0].total_count !== undefined ? Number(spares[0].total_count) : spares.length;

    return {
      items: [...productItems, ...spareItems],
      totalCount: productsTotal + sparesTotal,
    };
  },
};
