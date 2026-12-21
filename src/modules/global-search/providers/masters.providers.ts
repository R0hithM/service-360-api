import { dbConfig } from '../../../config/db';
import {
  ProviderSearchOutput,
  SearchProvider,
  SearchProviderContext,
} from '../search-provider.types';
import { buildOrderByClause, scoreFieldMatch } from '../search-ranking.service';

const MASTER_TABLES: Array<{
  table: string;
  idCol: string;
  tab: string;
  label: string;
  hasHsn?: boolean;
}> = [
  { table: 'product_categories', idCol: 'product_category_id', tab: 'prod-cat', label: 'Product Category', hasHsn: true },
  { table: 'brands', idCol: 'brand_id', tab: 'brand', label: 'Brand' },
  { table: 'taxes', idCol: 'tax_id', tab: 'tax', label: 'Tax / GST' },
  { table: 'warranties', idCol: 'warranty_id', tab: 'warranty', label: 'Warranty' },
  { table: 'warranty_types', idCol: 'warranty_type_id', tab: 'warranty-type', label: 'Warranty Type' },
  { table: 'amc_plans', idCol: 'amc_plan_id', tab: 'amc', label: 'AMC Plan' },
  { table: 'locations', idCol: 'location_id', tab: 'location', label: 'Location' },
  { table: 'units', idCol: 'unit_id', tab: 'uom', label: 'Unit' },
  { table: 'complaint_types', idCol: 'complaint_type_id', tab: 'comp-type', label: 'Complaint Type' },
  { table: 'stock_adjustment_reasons', idCol: 'stock_adjustment_reason_id', tab: 'stk-reason', label: 'Stock Adjustment Reason' },
];

export const mastersProvider: SearchProvider = {
  category: 'masters',
  label: 'Masters',
  requiredPermissions: ['masters:view'],
  vertical: 'shared',
  async search(ctx: SearchProviderContext): Promise<ProviderSearchOutput> {
    const nested = await Promise.all(
      MASTER_TABLES.map(async (m) => {
        const orderBy = buildOrderByClause(
          ctx.sort,
          `CASE
             WHEN LOWER(code) = LOWER($3) OR LOWER(name) = LOWER($3)${m.hasHsn ? ` OR LOWER(COALESCE(hsn,'')) = LOWER($3)` : ''} THEN 0
             WHEN code ILIKE $4 OR name ILIKE $4${m.hasHsn ? ` OR COALESCE(hsn,'') ILIKE $4` : ''} THEN 1
             ELSE 2
           END ASC`,
          `COALESCE(updated_date, created_date, 0) DESC, name ASC`,
        );
        const rows = (await dbConfig.query(
          `SELECT ${m.idCol} AS id, code, name${m.hasHsn ? ', hsn' : ''},
                  COALESCE(updated_date, created_date, 0) AS ts,
                  COUNT(*) OVER()::int AS total_count
           FROM ${m.table}
           WHERE organization_id = $1 AND is_active = TRUE
             AND (name ILIKE $2 OR code ILIKE $2${m.hasHsn ? ` OR COALESCE(hsn,'') ILIKE $2` : ''})
           ${orderBy}
           LIMIT $5`,
          [ctx.organizationId, ctx.pattern, ctx.query, ctx.prefixPattern, ctx.limit],
        )) as Array<{ id: string; code: string; name: string; hsn?: string | null; ts?: number; total_count?: number }>;

        const tableTotal = rows.length > 0 && rows[0].total_count !== undefined ? Number(rows[0].total_count) : rows.length;
        const items = rows.map((r) => {
          const { score, matchType } = scoreFieldMatch(ctx.query, ctx.normalizedDigits, {
            code: r.code,
            skuOrBarcode: r.hsn,
            name: r.name,
          });
          return {
            id: `${m.tab}-${r.id}`,
            category: 'masters' as const,
            title: r.name,
            code: r.code,
            subtitle: [m.label, r.hsn ? `HSN: ${r.hsn}` : null].filter(Boolean).join(' • '),
            badge: m.label,
            actionLabel: 'Open Master',
            route: `/masters?tab=${encodeURIComponent(m.tab)}&search=${encodeURIComponent(r.name)}`,
            score,
            matchType,
            timestamp: Number(r.ts || 0),
          };
        });
        return { items, tableTotal };
      }),
    );

    return {
      items: nested.flatMap((n) => n.items),
      totalCount: nested.reduce((sum, n) => sum + n.tableTotal, 0),
    };
  },
};
