import { dbConfig } from '../../../config/db';
import {
  ProviderSearchOutput,
  SearchProvider,
  SearchProviderContext,
} from '../search-provider.types';
import { buildOrderByClause, formatInr, scoreFieldMatch } from '../search-ranking.service';

function phoneParams(ctx: SearchProviderContext) {
  const digitsPattern = ctx.normalizedDigits.length >= 4 ? `%${ctx.normalizedDigits}%` : null;
  const exactDigits = ctx.normalizedDigits.length >= 6 ? ctx.normalizedDigits : null;
  const suffixDigits = ctx.normalizedDigits.length >= 6 ? `%${ctx.normalizedDigits}` : null;
  return { digitsPattern, exactDigits, suffixDigits };
}

export const customersProvider: SearchProvider = {
  category: 'customers',
  label: 'Customers',
  requiredPermissions: ['customers:view'],
  vertical: 'shared',
  async search(ctx: SearchProviderContext): Promise<ProviderSearchOutput> {
    const { digitsPattern, exactDigits, suffixDigits } = phoneParams(ctx);
    const orderBy = buildOrderByClause(
      ctx.sort,
      `CASE
         WHEN LOWER(c.code) = LOWER($5) OR c.phone = $5
           OR ($7::text IS NOT NULL AND (
             regexp_replace(c.phone, '[^0-9]', '', 'g') = $7
             OR regexp_replace(c.phone, '[^0-9]', '', 'g') LIKE $8
           )) THEN 0
         WHEN LOWER(c.name) = LOWER($5) THEN 1
         WHEN c.code ILIKE $6 OR c.phone ILIKE $6 OR c.name ILIKE $6 THEN 2
         ELSE 3
       END ASC`,
      `COALESCE(c.updated_date, c.created_date, 0) DESC`,
    );

    const rows = (await dbConfig.query(
      `SELECT c.customer_id AS id, c.code, c.name, c.phone, c.city, c.status,
              COALESCE(c.updated_date, c.created_date, 0) AS ts,
              COALESCE(dp.outstanding, 0)::numeric AS outstanding,
              COUNT(*) OVER()::int AS total_count
       FROM customers c
       LEFT JOIN (
         SELECT customer_id, SUM(outstanding_amount) AS outstanding
         FROM due_payments
         WHERE organization_id = $1 AND is_deleted = FALSE
         GROUP BY customer_id
       ) dp ON dp.customer_id = c.customer_id
       WHERE c.organization_id = $1 AND c.is_deleted = FALSE
         AND (
           c.name ILIKE $2 OR c.code ILIKE $2 OR c.phone ILIKE $2 OR COALESCE(c.whatsapp,'') ILIKE $2 OR COALESCE(c.email,'') ILIKE $2 OR COALESCE(c.city,'') ILIKE $2 OR COALESCE(c.gstin,'') ILIKE $2
           OR ($4::text IS NOT NULL AND regexp_replace(c.phone, '[^0-9]', '', 'g') ILIKE $4)
         )
       ${orderBy}
       LIMIT $3`,
      [ctx.organizationId, ctx.pattern, ctx.limit, digitsPattern, ctx.query, ctx.prefixPattern, exactDigits, suffixDigits],
    )) as Array<{
      id: string;
      code: string;
      name: string;
      phone: string;
      city: string | null;
      status: string;
      ts: number;
      outstanding: number;
      total_count?: number;
    }>;

    const totalCount = rows.length > 0 && rows[0].total_count !== undefined ? Number(rows[0].total_count) : rows.length;
    return {
      totalCount,
      items: rows.map((r) => {
        const { score, matchType } = scoreFieldMatch(ctx.query, ctx.normalizedDigits, {
          code: r.code,
          phone: r.phone,
          name: r.name,
          extra: r.city,
        });
        const outstanding = Number(r.outstanding || 0);
        return {
          id: r.id,
          category: 'customers',
          title: r.name,
          code: r.code,
          subtitle: [r.phone, r.city].filter(Boolean).join(' • '),
          badge: r.status,
          badgeTone: r.status === 'Active' ? 'success' : 'muted',
          metaRightLabel: outstanding > 0 ? 'Outstanding' : undefined,
          metaRightValue: outstanding > 0 ? formatInr(outstanding) : undefined,
          actionLabel: 'View Customer',
          route: `/customers/${r.id}`,
          score,
          matchType,
          timestamp: Number(r.ts || 0),
        };
      }),
    };
  },
};

export const suppliersProvider: SearchProvider = {
  category: 'suppliers',
  label: 'Suppliers',
  requiredPermissions: ['purchase:view'],
  vertical: 'shared',
  async search(ctx: SearchProviderContext): Promise<ProviderSearchOutput> {
    const { digitsPattern, exactDigits, suffixDigits } = phoneParams(ctx);
    const orderBy = buildOrderByClause(
      ctx.sort,
      `CASE
         WHEN LOWER(s.code) = LOWER($5) OR COALESCE(s.phone,'') = $5
           OR ($7::text IS NOT NULL AND (
             regexp_replace(COALESCE(s.phone,''), '[^0-9]', '', 'g') = $7
             OR regexp_replace(COALESCE(s.phone,''), '[^0-9]', '', 'g') LIKE $8
           )) THEN 0
         WHEN LOWER(s.name) = LOWER($5) THEN 1
         WHEN s.code ILIKE $6 OR s.name ILIKE $6 THEN 2
         ELSE 3
       END ASC`,
      `COALESCE(s.updated_date, s.created_date, 0) DESC, s.name ASC`,
    );

    const rows = (await dbConfig.query(
      `SELECT s.supplier_id AS id, s.code, s.name, s.phone, s.contact_person, s.gstin,
              COALESCE(s.updated_date, s.created_date, 0) AS ts,
              COALESCE(po_due.outstanding, 0)::numeric AS outstanding,
              COUNT(*) OVER()::int AS total_count
       FROM suppliers s
       LEFT JOIN (
         SELECT supplier_id, SUM(GREATEST(0, COALESCE(balance_due, grand_total - COALESCE(amount_paid, 0)))) AS outstanding
         FROM purchase_orders
         WHERE organization_id = $1 AND is_deleted = FALSE AND status NOT IN ('Draft', 'Cancelled')
         GROUP BY supplier_id
       ) po_due ON po_due.supplier_id = s.supplier_id
       WHERE s.organization_id = $1 AND s.is_active = TRUE
         AND (
           s.name ILIKE $2 OR s.code ILIKE $2 OR COALESCE(s.phone,'') ILIKE $2 OR COALESCE(s.contact_person,'') ILIKE $2 OR COALESCE(s.gstin,'') ILIKE $2
           OR ($4::text IS NOT NULL AND regexp_replace(COALESCE(s.phone,''), '[^0-9]', '', 'g') ILIKE $4)
         )
       ${orderBy}
       LIMIT $3`,
      [ctx.organizationId, ctx.pattern, ctx.limit, digitsPattern, ctx.query, ctx.prefixPattern, exactDigits, suffixDigits],
    )) as Array<{
      id: string;
      code: string;
      name: string;
      phone: string | null;
      contact_person: string | null;
      gstin: string | null;
      ts?: number;
      outstanding: number;
      total_count?: number;
    }>;

    const totalCount = rows.length > 0 && rows[0].total_count !== undefined ? Number(rows[0].total_count) : rows.length;
    return {
      totalCount,
      items: rows.map((r) => {
        const { score, matchType } = scoreFieldMatch(ctx.query, ctx.normalizedDigits, {
          code: r.code,
          phone: r.phone,
          name: r.name,
          extra: `${r.contact_person ?? ''} ${r.gstin ?? ''}`,
        });
        const outstanding = Number(r.outstanding || 0);
        return {
          id: r.id,
          category: 'suppliers',
          title: r.name,
          code: r.code,
          subtitle: [r.phone, r.contact_person, r.gstin ? `GSTIN: ${r.gstin}` : null].filter(Boolean).join(' • '),
          metaRightLabel: outstanding > 0 ? 'Payable' : undefined,
          metaRightValue: outstanding > 0 ? formatInr(outstanding) : undefined,
          actionLabel: 'View Supplier',
          route: `/suppliers/${r.id}`,
          score,
          matchType,
          timestamp: Number(r.ts || 0),
        };
      }),
    };
  },
};

export const leadsProvider: SearchProvider = {
  category: 'leads',
  label: 'Leads',
  requiredPermissions: ['leads:view'],
  vertical: 'shared',
  async search(ctx: SearchProviderContext): Promise<ProviderSearchOutput> {
    const { digitsPattern, exactDigits, suffixDigits } = phoneParams(ctx);
    const orderBy = buildOrderByClause(
      ctx.sort,
      `CASE
         WHEN LOWER(code) = LOWER($5) OR phone = $5
           OR ($7::text IS NOT NULL AND (
             regexp_replace(phone, '[^0-9]', '', 'g') = $7
             OR regexp_replace(phone, '[^0-9]', '', 'g') LIKE $8
           )) THEN 0
         WHEN LOWER(customer_name) = LOWER($5) THEN 1
         WHEN code ILIKE $6 OR phone ILIKE $6 OR customer_name ILIKE $6 THEN 2
         ELSE 3
       END ASC`,
      `COALESCE(updated_date, created_date, 0) DESC`,
    );

    const rows = (await dbConfig.query(
      `SELECT lead_id AS id, code, customer_name AS name, phone, email,
              COALESCE(updated_date, created_date, 0) AS ts,
              COUNT(*) OVER()::int AS total_count
       FROM leads
       WHERE organization_id = $1 AND is_deleted = FALSE
         AND (
           customer_name ILIKE $2 OR code ILIKE $2 OR phone ILIKE $2 OR COALESCE(email,'') ILIKE $2
           OR ($4::text IS NOT NULL AND regexp_replace(phone, '[^0-9]', '', 'g') ILIKE $4)
         )
       ${orderBy}
       LIMIT $3`,
      [ctx.organizationId, ctx.pattern, ctx.limit, digitsPattern, ctx.query, ctx.prefixPattern, exactDigits, suffixDigits],
    )) as Array<{
      id: string;
      code: string;
      name: string;
      phone: string;
      email: string | null;
      ts: number;
      total_count?: number;
    }>;

    const totalCount = rows.length > 0 && rows[0].total_count !== undefined ? Number(rows[0].total_count) : rows.length;
    return {
      totalCount,
      items: rows.map((r) => {
        const { score, matchType } = scoreFieldMatch(ctx.query, ctx.normalizedDigits, {
          code: r.code,
          phone: r.phone,
          name: r.name,
          extra: r.email,
        });
        return {
          id: r.id,
          category: 'leads',
          title: r.name,
          code: r.code,
          subtitle: [r.phone, r.email].filter(Boolean).join(' • '),
          actionLabel: 'View Lead',
          route: `/leads/${r.id}`,
          score,
          matchType,
          timestamp: Number(r.ts || 0),
        };
      }),
    };
  },
};

export const staffProvider: SearchProvider = {
  category: 'staff',
  label: 'Staff',
  requiredPermissions: ['staff:view'],
  vertical: 'shared',
  async search(ctx: SearchProviderContext): Promise<ProviderSearchOutput> {
    const { digitsPattern, exactDigits, suffixDigits } = phoneParams(ctx);
    const orderBy = buildOrderByClause(
      ctx.sort,
      `CASE
         WHEN LOWER(code) = LOWER($5) OR phone = $5
           OR ($7::text IS NOT NULL AND (
             regexp_replace(phone, '[^0-9]', '', 'g') = $7
             OR regexp_replace(phone, '[^0-9]', '', 'g') LIKE $8
           )) THEN 0
         WHEN LOWER(name) = LOWER($5) THEN 1
         WHEN code ILIKE $6 OR name ILIKE $6 THEN 2
         ELSE 3
       END ASC`,
      `COALESCE(updated_date, created_date, 0) DESC, name ASC`,
    );

    const rows = (await dbConfig.query(
      `SELECT staff_member_id AS id, code, name, phone, email,
              COALESCE(updated_date, created_date, 0) AS ts,
              COUNT(*) OVER()::int AS total_count
       FROM staff_members
       WHERE organization_id = $1 AND is_deleted = FALSE
         AND (
           name ILIKE $2 OR code ILIKE $2 OR phone ILIKE $2 OR COALESCE(email,'') ILIKE $2
           OR ($4::text IS NOT NULL AND regexp_replace(phone, '[^0-9]', '', 'g') ILIKE $4)
         )
       ${orderBy}
       LIMIT $3`,
      [ctx.organizationId, ctx.pattern, ctx.limit, digitsPattern, ctx.query, ctx.prefixPattern, exactDigits, suffixDigits],
    )) as Array<{
      id: string;
      code: string;
      name: string;
      phone: string;
      email: string | null;
      ts?: number;
      total_count?: number;
    }>;

    const totalCount = rows.length > 0 && rows[0].total_count !== undefined ? Number(rows[0].total_count) : rows.length;
    return {
      totalCount,
      items: rows.map((r) => {
        const { score, matchType } = scoreFieldMatch(ctx.query, ctx.normalizedDigits, {
          code: r.code,
          phone: r.phone,
          name: r.name,
          extra: r.email,
        });
        return {
          id: r.id,
          category: 'staff',
          title: r.name,
          code: r.code,
          subtitle: [r.phone, r.email].filter(Boolean).join(' • '),
          actionLabel: 'View Staff',
          route: `/staff-list/${r.id}`,
          score,
          matchType,
          timestamp: Number(r.ts || 0),
        };
      }),
    };
  },
};
