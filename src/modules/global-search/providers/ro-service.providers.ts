import { dbConfig } from '../../../config/db';
import {
  ProviderSearchOutput,
  SearchProvider,
  SearchProviderContext,
} from '../search-provider.types';
import { buildOrderByClause, scoreFieldMatch } from '../search-ranking.service';

export const serviceCallsProvider: SearchProvider = {
  category: 'services',
  label: 'Service Calls',
  requiredPermissions: ['services:view'],
  vertical: 'ro',
  async search(ctx: SearchProviderContext): Promise<ProviderSearchOutput> {
    const orderBy = buildOrderByClause(
      ctx.sort,
      `CASE
         WHEN LOWER(sr.request_number) = LOWER($4) THEN 0
         WHEN COALESCE(c.phone,'') = $4 THEN 1
         WHEN sr.request_number ILIKE $5 OR COALESCE(c.name,'') ILIKE $5 THEN 2
         ELSE 3
       END ASC`,
      `COALESCE(sr.created_date, 0) DESC`,
    );

    const rows = (await dbConfig.query(
      `SELECT sr.service_request_id AS id, sr.request_number AS code, sr.service_category, sr.status,
              sr.scheduled_date, c.name AS customer_name, c.phone AS customer_phone,
              sm.name AS technician_name,
              COALESCE(sr.created_date, 0) AS ts,
              COUNT(*) OVER()::int AS total_count
       FROM customer_service_requests sr
       LEFT JOIN customers c ON c.customer_id = sr.customer_id AND c.organization_id = sr.organization_id
       LEFT JOIN staff_members sm ON sm.staff_member_id = sr.technician_id AND sm.organization_id = sr.organization_id
       WHERE sr.organization_id = $1 AND sr.is_deleted = FALSE
         AND (sr.request_number ILIKE $2 OR sr.service_category ILIKE $2 OR COALESCE(c.name,'') ILIKE $2 OR COALESCE(c.phone,'') ILIKE $2 OR COALESCE(sm.name,'') ILIKE $2)
       ${orderBy}
       LIMIT $3`,
      [ctx.organizationId, ctx.pattern, ctx.limit, ctx.query, ctx.prefixPattern],
    )) as Array<{
      id: string;
      code: string;
      service_category: string;
      status: string;
      scheduled_date: string;
      customer_name: string | null;
      customer_phone: string | null;
      technician_name: string | null;
      ts: number;
      total_count?: number;
    }>;

    const totalCount = rows.length > 0 && rows[0].total_count !== undefined ? Number(rows[0].total_count) : rows.length;
    return {
      totalCount,
      items: rows.map((r) => {
        const { score, matchType } = scoreFieldMatch(ctx.query, ctx.normalizedDigits, {
          code: r.code,
          phone: r.customer_phone,
          extra: `${r.service_category} ${r.technician_name ?? ''}`,
          relatedCustomer: r.customer_name,
        });
        return {
          id: r.id,
          category: 'services',
          title: r.code,
          code: r.service_category,
          subtitle: [r.customer_name, r.customer_phone, r.technician_name ? `Tech: ${r.technician_name}` : null]
            .filter(Boolean)
            .join(' • '),
          badge: r.status,
          badgeTone: r.status === 'Completed' || r.status === 'Closed' ? 'success' : r.status === 'Cancelled' ? 'destructive' : 'info',
          metaRightLabel: r.scheduled_date,
          actionLabel: 'View Service',
          route: `/services?search=${encodeURIComponent(r.code)}`,
          score,
          matchType,
          timestamp: Number(r.ts || 0),
        };
      }),
    };
  },
};

export const complaintsProvider: SearchProvider = {
  category: 'complaints',
  label: 'Complaints',
  requiredPermissions: ['complaints:view'],
  vertical: 'ro',
  async search(ctx: SearchProviderContext): Promise<ProviderSearchOutput> {
    const orderBy = buildOrderByClause(
      ctx.sort,
      `CASE
         WHEN LOWER(complaint_number) = LOWER($4) THEN 0
         WHEN customer_phone = $4 THEN 1
         WHEN complaint_number ILIKE $5 OR customer_name ILIKE $5 THEN 2
         ELSE 3
       END ASC`,
      `COALESCE(created_date, 0) DESC`,
    );

    const rows = (await dbConfig.query(
      `SELECT complaint_id AS id, complaint_number AS code, customer_name, customer_phone, subject, status,
              COALESCE(created_date, 0) AS ts,
              COUNT(*) OVER()::int AS total_count
       FROM complaints
       WHERE organization_id = $1 AND is_deleted = FALSE
         AND (complaint_number ILIKE $2 OR customer_name ILIKE $2 OR customer_phone ILIKE $2 OR subject ILIKE $2)
       ${orderBy}
       LIMIT $3`,
      [ctx.organizationId, ctx.pattern, ctx.limit, ctx.query, ctx.prefixPattern],
    )) as Array<{
      id: string;
      code: string;
      customer_name: string;
      customer_phone: string;
      subject: string;
      status: string;
      ts: number;
      total_count?: number;
    }>;

    const totalCount = rows.length > 0 && rows[0].total_count !== undefined ? Number(rows[0].total_count) : rows.length;
    return {
      totalCount,
      items: rows.map((r) => {
        const { score, matchType } = scoreFieldMatch(ctx.query, ctx.normalizedDigits, {
          code: r.code,
          phone: r.customer_phone,
          extra: r.subject,
          relatedCustomer: r.customer_name,
        });
        return {
          id: r.id,
          category: 'complaints',
          title: `${r.code} — ${r.subject}`,
          code: r.code,
          subtitle: `${r.customer_name} • ${r.customer_phone}`,
          badge: r.status,
          badgeTone: r.status === 'Resolved' ? 'success' : r.status === 'Cancelled' ? 'destructive' : 'warning',
          actionLabel: 'View Complaint',
          route: `/complaints?search=${encodeURIComponent(r.code)}`,
          score,
          matchType,
          timestamp: Number(r.ts || 0),
        };
      }),
    };
  },
};

export const amcContractsProvider: SearchProvider = {
  category: 'amc',
  label: 'AMC Contracts',
  requiredPermissions: ['amc:view'],
  vertical: 'ro',
  async search(ctx: SearchProviderContext): Promise<ProviderSearchOutput> {
    const orderBy = buildOrderByClause(
      ctx.sort,
      `CASE
         WHEN LOWER(a.contract_number) = LOWER($4) THEN 0
         WHEN COALESCE(c.phone,'') = $4 THEN 1
         WHEN a.contract_number ILIKE $5 OR COALESCE(c.name,'') ILIKE $5 THEN 2
         ELSE 3
       END ASC`,
      `COALESCE(a.created_date, 0) DESC`,
    );

    const rows = (await dbConfig.query(
      `SELECT a.amc_contract_id AS id, a.contract_number AS code, a.status, a.end_date,
              c.name AS customer_name, c.phone AS customer_phone,
              COALESCE(a.created_date, 0) AS ts,
              COUNT(*) OVER()::int AS total_count
       FROM customer_amc_contracts a
       LEFT JOIN customers c ON c.customer_id = a.customer_id AND c.organization_id = a.organization_id
       WHERE a.organization_id = $1 AND a.is_deleted = FALSE
         AND (a.contract_number ILIKE $2 OR COALESCE(c.name,'') ILIKE $2 OR COALESCE(c.phone,'') ILIKE $2)
       ${orderBy}
       LIMIT $3`,
      [ctx.organizationId, ctx.pattern, ctx.limit, ctx.query, ctx.prefixPattern],
    )) as Array<{
      id: string;
      code: string;
      status: string;
      end_date: string;
      customer_name: string | null;
      customer_phone: string | null;
      ts: number;
      total_count?: number;
    }>;

    const totalCount = rows.length > 0 && rows[0].total_count !== undefined ? Number(rows[0].total_count) : rows.length;
    return {
      totalCount,
      items: rows.map((r) => {
        const { score, matchType } = scoreFieldMatch(ctx.query, ctx.normalizedDigits, {
          code: r.code,
          phone: r.customer_phone,
          relatedCustomer: r.customer_name,
        });
        return {
          id: r.id,
          category: 'amc',
          title: r.code,
          subtitle: [r.customer_name, r.customer_phone].filter(Boolean).join(' • '),
          badge: r.status,
          badgeTone: r.status === 'Active' ? 'success' : 'muted',
          metaRightLabel: `Ends ${r.end_date}`,
          actionLabel: 'View AMC',
          route: `/amc?search=${encodeURIComponent(r.code)}`,
          score,
          matchType,
          timestamp: Number(r.ts || 0),
        };
      }),
    };
  },
};
