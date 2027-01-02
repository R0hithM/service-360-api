import { dbConfig } from '../../config/db';
import { unixSeconds } from '../../utils/unix-time';
import type { SummaryQueryParams, SummaryTabKey } from './summary.schema';

export interface SummaryOverviewCardDto {
  tabKey: SummaryTabKey;
  label: string;
  metric: string;
  subMetric: string;
}

export interface SummaryKpiDto {
  label: string;
  value: string | number;
  format: 'number' | 'currency' | 'percent' | 'text';
  hint?: string;
}

export interface SummaryTableColumnDto {
  key: string;
  label: string;
  align?: 'left' | 'right';
  format?: 'text' | 'currency' | 'number' | 'status' | 'date';
}

export type SummaryCellValue = string | number | boolean | null;

export type SummaryChildRow = Record<string, SummaryCellValue>;

export type SummaryRow = Record<string, SummaryCellValue | SummaryChildRow[] | undefined> & {
  children?: SummaryChildRow[];
};

export interface SummaryTableSectionDto {
  id: string;
  title: string;
  description?: string;
  reportKey?: string;
  columns: SummaryTableColumnDto[];
  childColumns?: SummaryTableColumnDto[];
  rows: SummaryRow[];
}

export interface SummaryTabResponseDto {
  tabKey: SummaryTabKey;
  title: string;
  subtitle: string;
  kpis: SummaryKpiDto[];
  sections: SummaryTableSectionDto[];
}

function toIstIsoDate(unixSec: number): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(unixSec * 1000));
}

function resolveRange(query: SummaryQueryParams) {
  const nowSec = unixSeconds();
  const toDate = query.toDate && query.toDate > 0 ? query.toDate : nowSec;
  const fromDate = query.fromDate !== undefined && query.fromDate >= 0 ? query.fromDate : 0;
  const search = query.search?.trim() ? `%${query.search.trim()}%` : null;
  return {
    nowSec,
    fromDate,
    toDate,
    fromIso: toIstIsoDate(fromDate),
    toIso: toIstIsoDate(toDate),
    todayIso: toIstIsoDate(nowSec),
    plus90Iso: toIstIsoDate(nowSec + 90 * 86400),
    search,
  };
}

export class SummaryService {
  static async getOverview(
    organizationId: string,
    query: SummaryQueryParams,
  ): Promise<SummaryOverviewCardDto[]> {
    const r = resolveRange(query);

    const [
      custRows,
      amcRows,
      warrantyRows,
      salesRows,
      serviceRows,
      invRows,
      crmRows,
    ] = await Promise.all([
      dbConfig.query(
        `SELECT COUNT(*)::int AS total,
                COUNT(*) FILTER (WHERE COALESCE(NULLIF(TRIM(status), ''), 'Active') = 'Active')::int AS active
         FROM customers
         WHERE organization_id = $1 AND is_deleted = FALSE AND is_guest = FALSE
           AND created_date >= $2 AND created_date <= $3`,
        [organizationId, r.fromDate, r.toDate],
      ) as Promise<Array<{ total: number; active: number }>>,
      dbConfig.query(
        `WITH amc_enriched AS (
           SELECT amc.amc_contract_id,
                  amc.status,
                  amc.end_date,
                  EXISTS (
                    SELECT 1 FROM customer_amc_contracts newer
                    WHERE newer.organization_id = amc.organization_id
                      AND newer.customer_id = amc.customer_id
                      AND newer.amc_contract_id <> amc.amc_contract_id
                      AND newer.is_deleted = FALSE
                      AND (newer.start_date >= amc.end_date OR newer.created_date > amc.created_date)
                  ) AS is_renewed
           FROM customer_amc_contracts amc
           INNER JOIN customers c ON c.customer_id = amc.customer_id AND c.is_deleted = FALSE
           WHERE amc.organization_id = $1 AND amc.is_deleted = FALSE
         )
         SELECT COUNT(*) FILTER (WHERE status = 'Active' AND end_date >= $2::text)::int AS active,
                COUNT(*) FILTER (WHERE status = 'Active' AND end_date >= $2::text AND end_date <= $3::text)::int AS expiring,
                COUNT(*) FILTER (WHERE (status = 'Expired' OR (status = 'Active' AND end_date < $2::text)) AND NOT is_renewed)::int AS not_renewed,
                COUNT(*) FILTER (WHERE is_renewed)::int AS renewed
         FROM amc_enriched`,
        [organizationId, r.todayIso, r.plus90Iso],
      ) as Promise<Array<{ active: number; expiring: number; not_renewed: number; renewed: number }>>,
      dbConfig.query(
        `WITH war_enriched AS (
           SELECT cp.customer_product_id::text AS row_id,
                  cp.warranty_end_date,
                  COALESCE(cp.service_required, TRUE) AS service_required,
                  EXISTS (
                    SELECT 1 FROM customer_amc_contracts a
                    WHERE a.organization_id = cp.organization_id
                      AND a.is_deleted = FALSE
                      AND (a.customer_product_id = cp.customer_product_id OR a.customer_id = cp.customer_id)
                  ) AS has_amc
           FROM customer_products cp
           INNER JOIN customers c ON c.customer_id = cp.customer_id AND c.is_deleted = FALSE AND c.is_guest = FALSE
           WHERE cp.organization_id = $1 AND cp.is_deleted = FALSE
             AND COALESCE(NULLIF(TRIM(cp.warranty_end_date), ''), '') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
           UNION ALL
           SELECT soi.sales_order_item_id::text AS row_id,
                  TO_CHAR(
                    (TO_TIMESTAMP(so.order_date) AT TIME ZONE 'Asia/Kolkata')::date +
                    make_interval(
                      months => COALESCE(
                        NULLIF(p.warranty_months, 0),
                        CASE
                          WHEN LOWER(COALESCE(w.duration, w.name, '')) ~ '([0-9]+)\\s*(year|yr)'
                            THEN (SUBSTRING(LOWER(COALESCE(w.duration, w.name, '')) FROM '([0-9]+)')::int * 12)
                          WHEN LOWER(COALESCE(w.duration, w.name, '')) ~ '([0-9]+)\\s*(month|mo)'
                            THEN SUBSTRING(LOWER(COALESCE(w.duration, w.name, '')) FROM '([0-9]+)')::int
                          ELSE 12
                        END
                      )
                    ),
                    'YYYY-MM-DD'
                  ) AS warranty_end_date,
                  COALESCE(p.service_required, TRUE) AS service_required,
                  FALSE AS has_amc
           FROM sales_order_items soi
           INNER JOIN sales_orders so
             ON so.sales_order_id = soi.sales_order_id
            AND so.organization_id = soi.organization_id
           INNER JOIN products p
             ON p.product_id = soi.product_id
            AND p.organization_id = soi.organization_id
           LEFT JOIN warranties w
             ON w.warranty_id = p.warranty_id
            AND w.organization_id = p.organization_id
           WHERE soi.organization_id = $1
             AND so.is_deleted = FALSE
             AND so.status = 'Completed'
             AND soi.item_type = 'product'
             AND COALESCE(so.customer_segment, 'B2C') = 'B2C'
             AND COALESCE(TRIM(so.customer_gstin), '') = ''
             AND (p.warranty_id IS NOT NULL OR COALESCE(p.warranty_months, 0) > 0)
             AND NOT EXISTS (
               SELECT 1 FROM customer_products cp
               WHERE cp.organization_id = soi.organization_id
                 AND cp.sales_order_item_id = soi.sales_order_item_id
                 AND cp.is_deleted = FALSE
             )
         )
         SELECT COUNT(*) FILTER (WHERE warranty_end_date >= $2::text)::int AS active,
                COUNT(*) FILTER (WHERE warranty_end_date < $2::text AND has_amc)::int AS converted,
                COUNT(*) FILTER (WHERE warranty_end_date < $2::text AND NOT has_amc AND COALESCE(service_required, TRUE) = TRUE)::int AS not_converted
         FROM war_enriched`,
        [organizationId, r.todayIso],
      ) as Promise<Array<{ active: number; converted: number; not_converted: number }>>,
      dbConfig.query(
        `SELECT (
           (SELECT COUNT(*)::int FROM sales_orders
            WHERE organization_id = $1 AND is_deleted = FALSE AND status NOT IN ('Draft', 'Cancelled')
              AND order_date >= $2 AND order_date <= $3)
           +
           (SELECT COUNT(*)::int FROM invoices
            WHERE organization_id = $1 AND is_deleted = FALSE AND source_type = 'legacy_import'
              AND invoice_date >= $2 AND invoice_date <= $3)
         )::int AS total,
         (
           (SELECT COALESCE(SUM(grand_total), 0) FROM sales_orders
            WHERE organization_id = $1 AND is_deleted = FALSE AND status NOT IN ('Draft', 'Cancelled')
              AND order_date >= $2 AND order_date <= $3)
           +
           (SELECT COALESCE(SUM(grand_total), 0) FROM invoices
            WHERE organization_id = $1 AND is_deleted = FALSE AND source_type = 'legacy_import'
              AND invoice_date >= $2 AND invoice_date <= $3)
         )::numeric AS invoiced,
         (
           (SELECT COALESCE(SUM(tax_amount), 0) FROM sales_orders
            WHERE organization_id = $1 AND is_deleted = FALSE AND status NOT IN ('Draft', 'Cancelled')
              AND order_date >= $2 AND order_date <= $3)
           +
           (SELECT COALESCE(SUM(tax_amount), 0) FROM invoices
            WHERE organization_id = $1 AND is_deleted = FALSE AND source_type = 'legacy_import'
              AND invoice_date >= $2 AND invoice_date <= $3)
         )::numeric AS gst`,
        [organizationId, r.fromDate, r.toDate],
      ) as Promise<Array<{ total: number; invoiced: string; gst: string }>>,
      dbConfig.query(
        `SELECT COUNT(*)::int AS total,
                COUNT(*) FILTER (WHERE csr.status = 'Completed')::int AS completed,
                COUNT(*) FILTER (WHERE c.is_guest = TRUE OR csr.customer_type = 'Guest')::int AS guest_calls
         FROM customer_service_requests csr
         LEFT JOIN customers c ON c.customer_id = csr.customer_id
         WHERE csr.organization_id = $1 AND csr.is_deleted = FALSE
           AND csr.scheduled_date >= $2 AND csr.scheduled_date <= $3`,
        [organizationId, r.fromIso, r.toIso],
      ) as Promise<Array<{ total: number; completed: number; guest_calls: number }>>,
      dbConfig.query(
        `SELECT (
           (SELECT COALESCE(SUM(stock * cost), 0) FROM products WHERE organization_id = $1 AND is_active = TRUE) +
           (SELECT COALESCE(SUM(stock * cost), 0) FROM spare_parts WHERE organization_id = $1 AND is_active = TRUE)
         )::numeric AS stock_value,
         (
           (SELECT COUNT(*) FROM products WHERE organization_id = $1 AND is_active = TRUE AND stock <= reorder_level) +
           (SELECT COUNT(*) FROM spare_parts WHERE organization_id = $1 AND is_active = TRUE AND stock <= reorder_level)
         )::int AS low_stock`,
        [organizationId],
      ) as Promise<Array<{ stock_value: string; low_stock: number }>>,
      dbConfig.query(
        `SELECT COUNT(*)::int AS leads,
                COUNT(*) FILTER (WHERE LOWER(COALESCE(ls.name, '')) ~ 'convert|won|complet')::int AS converted
         FROM leads l
         LEFT JOIN lead_statuses ls ON ls.lead_status_id = l.lead_status_id
         WHERE l.organization_id = $1 AND l.is_deleted = FALSE
           AND l.created_date >= $2 AND l.created_date <= $3`,
        [organizationId, r.fromDate, r.toDate],
      ) as Promise<Array<{ leads: number; converted: number }>>,
    ]);

    const c = custRows[0] ?? { total: 0, active: 0 };
    const a = amcRows[0] ?? { active: 0, expiring: 0, not_renewed: 0, renewed: 0 };
    const w = warrantyRows[0] ?? { active: 0, converted: 0, not_converted: 0 };
    const s = salesRows[0] ?? { total: 0, invoiced: '0', gst: '0' };
    const sr = serviceRows[0] ?? { total: 0, completed: 0, guest_calls: 0 };
    const inv = invRows[0] ?? { stock_value: '0', low_stock: 0 };
    const cr = crmRows[0] ?? { leads: 0, converted: 0 };

    return [
      {
        tabKey: 'customers',
        label: 'Customers',
        metric: `${Number(c.total || 0).toLocaleString('en-IN')} Profiles`,
        subMetric: `${Number(c.active || 0)} Active`,
      },
      {
        tabKey: 'amc',
        label: 'AMC & Renewals',
        metric: `${Number(a.active || 0)} Active`,
        subMetric: `${Number(a.expiring || 0)} Expiring • ${Number(a.not_renewed || 0)} Expired`,
      },
      {
        tabKey: 'warranty',
        label: 'Warranty & Conversion',
        metric: `${Number(w.not_converted || 0)} Unconverted`,
        subMetric: `${Number(w.converted || 0)} Converted • ${Number(w.active || 0)} Active`,
      },
      {
        tabKey: 'sales',
        label: 'Sales, Billing & GST',
        metric: `${Number(s.total || 0)} Invoices`,
        subMetric: `₹${Math.round(Number(s.invoiced || 0)).toLocaleString('en-IN')}`,
      },
      {
        tabKey: 'service',
        label: 'Service & Technicians',
        metric: `${Number(sr.total || 0)} Calls`,
        subMetric: `${Number(sr.completed || 0)} Completed • ${Number(sr.guest_calls || 0)} Guest`,
      },
      {
        tabKey: 'inventory',
        label: 'Inventory & Expenses',
        metric: `₹${Math.round(Number(inv.stock_value || 0)).toLocaleString('en-IN')}`,
        subMetric: `${Number(inv.low_stock || 0)} Low Stock`,
      },
      {
        tabKey: 'crm',
        label: 'Leads & Referrals',
        metric: `${Number(cr.leads || 0)} Leads`,
        subMetric: `${Number(cr.converted || 0)} Converted`,
      },
    ];
  }

  static async getTabDetail(
    organizationId: string,
    tabKey: SummaryTabKey,
    query: SummaryQueryParams,
  ): Promise<SummaryTabResponseDto> {
    const r = resolveRange(query);

    switch (tabKey) {
      case 'customers': {
        const nowSec = unixSeconds();
        const todayIso = toIstIsoDate(nowSec);
        const in90Iso = toIstIsoDate(nowSec + 90 * 86400);
        const oneYearAgoSec = nowSec - 365 * 86400;
        const oneYearAgoIso = toIstIsoDate(oneYearAgoSec);
        const sixMonthsAgoIso = toIstIsoDate(nowSec - 180 * 86400);

        interface EnrichedCustomerRow {
          customerId: string;
          customerNumber: string;
          customerName: string;
          phone: string;
          area: string;
          category: string;
          customerType: string;
          segment: string;
          status: string;
          source: string;
          month: string;
          amcStatus: string;
          warrantyStatus: string;
          lastServiceDate: string | null;
          outOfServiceBucket: string | null;
        }

        interface ProductCustomerRow {
          productName: string;
          hasExisting: boolean;
          hasCatalog: boolean;
          customerId: string;
          customerNumber: string;
          customerName: string;
          phone: string;
          area: string;
          category: string;
          segment: string;
          amcStatus: string;
          warrantyStatus: string;
          lastServiceDate: string | null;
        }

        interface ProductCategoryCustomerRow {
          productCategory: string;
          customerId: string;
          customerNumber: string;
          customerName: string;
          phone: string;
          area: string;
          category: string;
          segment: string;
          amcStatus: string;
          warrantyStatus: string;
          lastServiceDate: string | null;
          productCount: number;
        }

        interface GuestCustomerRow {
          customerId: string;
          customerNumber: string;
          customerName: string;
          phone: string;
          visitsCount: number;
          productCategories: string;
          nextServiceDate: string | null;
        }

        const [customerRows, productCustomerRows, prodCatCustomerRows, guestCustomerRows] = await Promise.all([
          dbConfig.query(
            `WITH latest_amc AS (
               SELECT DISTINCT ON (amc.customer_id)
                 amc.customer_id,
                 amc.status AS raw_status,
                 CASE WHEN amc.end_date ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN amc.end_date ELSE NULL END AS end_date
               FROM customer_amc_contracts amc
               WHERE amc.organization_id = $1 AND amc.is_deleted = FALSE
               ORDER BY amc.customer_id,
                 CASE WHEN COALESCE(amc.status, '') = 'Active' THEN 0 ELSE 1 END,
                 amc.end_date DESC NULLS LAST,
                 amc.created_date DESC
             ),
             latest_warranty AS (
               SELECT
                 cp.customer_id,
                 MAX(CASE WHEN cp.warranty_end_date ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN cp.warranty_end_date ELSE NULL END) AS max_warranty_end,
                 COUNT(*)::int AS product_count,
                 BOOL_OR(COALESCE(cp.service_required, TRUE)) AS has_serviceable_product
               FROM customer_products cp
               WHERE cp.organization_id = $1 AND cp.is_deleted = FALSE
               GROUP BY cp.customer_id
             ),
             latest_service AS (
               SELECT
                 csr.customer_id,
                 MAX(CASE WHEN csr.scheduled_date ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN csr.scheduled_date ELSE NULL END) AS last_service_date,
                 MAX(csr.created_date)::bigint AS last_service_ts
               FROM customer_service_requests csr
               WHERE csr.organization_id = $1 AND csr.is_deleted = FALSE
               GROUP BY csr.customer_id
             )
             SELECT
               c.customer_id AS "customerId",
               COALESCE(NULLIF(TRIM(c.code), ''), '—') AS "customerNumber",
               COALESCE(NULLIF(TRIM(c.name), ''), 'Unnamed Customer') AS "customerName",
               COALESCE(NULLIF(TRIM(c.phone), ''), '—') AS phone,
               COALESCE(NULLIF(TRIM(c.main_area), ''), NULLIF(TRIM(z.name), ''), NULLIF(TRIM(c.city), ''), 'Unassigned') AS area,
               COALESCE(NULLIF(TRIM(cc.name), ''), 'Uncategorized') AS category,
               COALESCE(NULLIF(TRIM(ct.name), ''), 'Unspecified') AS "customerType",
               CASE WHEN COALESCE(c.customer_segment, '') = 'B2B' OR COALESCE(TRIM(c.gstin), '') <> '' THEN 'B2B' ELSE 'B2C' END AS segment,
               COALESCE(NULLIF(TRIM(c.status), ''), 'Active') AS status,
               CASE
                 WHEN c.customer_source_type = 'referral' OR ref.referral_id IS NOT NULL
                   THEN COALESCE('Referral — ' || NULLIF(TRIM(ref.name), ''), 'Referral')
                 ELSE COALESCE(NULLIF(TRIM(src.name), ''), 'Direct')
               END AS source,
               TO_CHAR(TO_TIMESTAMP(c.created_date) AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM') AS month,
               CASE
                 WHEN la.customer_id IS NULL THEN 'No AMC'
                 WHEN la.end_date IS NOT NULL AND la.end_date < $5::text THEN 'Expired AMC'
                 WHEN COALESCE(la.raw_status, '') = 'Expired' THEN 'Expired AMC'
                 WHEN la.end_date IS NOT NULL AND la.end_date >= $5::text AND la.end_date <= $6::text THEN 'Expiring Soon'
                 ELSE 'Active AMC'
               END AS "amcStatus",
               CASE
                 WHEN lw.customer_id IS NULL OR lw.max_warranty_end IS NULL THEN 'No Warranty'
                 WHEN lw.max_warranty_end < $5::text THEN 'Expired Warranty'
                 WHEN lw.max_warranty_end >= $5::text AND lw.max_warranty_end <= $6::text THEN 'Expiring Soon'
                 ELSE 'Active Warranty'
               END AS "warrantyStatus",
               ls.last_service_date AS "lastServiceDate",
               CASE
                 WHEN lw.product_count > 0 AND COALESCE(lw.has_serviceable_product, FALSE) = FALSE THEN NULL
                 WHEN ls.last_service_date IS NOT NULL AND ls.last_service_date < $8::text THEN 'No Service in 1+ Year'
                 WHEN ls.last_service_date IS NULL AND c.created_date < $7 THEN 'Never Serviced (1+ Yr Old)'
                 WHEN ls.last_service_date IS NOT NULL AND ls.last_service_date >= $8::text AND ls.last_service_date < $9::text THEN 'Due Follow-up (6-12 Mo)'
                 ELSE NULL
               END AS "outOfServiceBucket"
             FROM customers c
             LEFT JOIN locations z ON z.location_id = c.zone_id
             LEFT JOIN customer_categories cc ON cc.customer_category_id = c.customer_category_id
             LEFT JOIN customer_types ct ON ct.customer_type_id = c.customer_type_id
             LEFT JOIN lead_sources src ON src.lead_source_id = c.customer_source_id
             LEFT JOIN referrals ref ON ref.referral_id = c.referral_id
             LEFT JOIN latest_amc la ON la.customer_id = c.customer_id
             LEFT JOIN latest_warranty lw ON lw.customer_id = c.customer_id
             LEFT JOIN latest_service ls ON ls.customer_id = c.customer_id
             WHERE c.organization_id = $1 AND c.is_deleted = FALSE AND c.is_guest = FALSE
               AND c.created_date >= $2 AND c.created_date <= $3
               AND (
                 $4::text IS NULL
                 OR COALESCE(c.name, '') ILIKE $4
                 OR COALESCE(c.code, '') ILIKE $4
                 OR COALESCE(c.phone, '') ILIKE $4
                 OR COALESCE(c.main_area, '') ILIKE $4
                 OR COALESCE(z.name, '') ILIKE $4
                 OR COALESCE(c.city, '') ILIKE $4
                 OR COALESCE(cc.name, '') ILIKE $4
                 OR COALESCE(ct.name, '') ILIKE $4
               )
             ORDER BY c.created_date DESC`,
            [organizationId, r.fromDate, r.toDate, r.search, todayIso, in90Iso, oneYearAgoSec, oneYearAgoIso, sixMonthsAgoIso],
          ) as Promise<EnrichedCustomerRow[]>,
          dbConfig.query(
            `WITH latest_amc AS (
               SELECT DISTINCT ON (amc.customer_id)
                 amc.customer_id,
                 amc.status AS raw_status,
                 CASE WHEN amc.end_date ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN amc.end_date ELSE NULL END AS end_date
               FROM customer_amc_contracts amc
               WHERE amc.organization_id = $1 AND amc.is_deleted = FALSE
               ORDER BY amc.customer_id,
                 CASE WHEN COALESCE(amc.status, '') = 'Active' THEN 0 ELSE 1 END,
                 amc.end_date DESC NULLS LAST,
                 amc.created_date DESC
             ),
             latest_warranty AS (
               SELECT
                 cp.customer_id,
                 MAX(CASE WHEN cp.warranty_end_date ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN cp.warranty_end_date ELSE NULL END) AS max_warranty_end
               FROM customer_products cp
               WHERE cp.organization_id = $1 AND cp.is_deleted = FALSE
               GROUP BY cp.customer_id
             ),
             latest_service AS (
               SELECT
                 csr.customer_id,
                 MAX(CASE WHEN csr.scheduled_date ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN csr.scheduled_date ELSE NULL END) AS last_service_date
               FROM customer_service_requests csr
               WHERE csr.organization_id = $1 AND csr.is_deleted = FALSE
               GROUP BY csr.customer_id
             ),
             prod_cust_raw AS (
               SELECT
                 cp.product_name AS prod,
                 cp.customer_id,
                 CASE WHEN COALESCE(cp.product_type, 'catalog') = 'existing' THEN TRUE ELSE FALSE END AS is_existing,
                 CASE WHEN COALESCE(cp.product_type, 'catalog') <> 'existing' THEN TRUE ELSE FALSE END AS is_catalog
               FROM customer_products cp
               WHERE cp.organization_id = $1 AND cp.is_deleted = FALSE AND COALESCE(TRIM(cp.product_name), '') <> ''
               UNION ALL
               SELECT
                 soi.item_name AS prod,
                 so.customer_id,
                 FALSE AS is_existing,
                 TRUE AS is_catalog
               FROM sales_order_items soi
               INNER JOIN sales_orders so ON so.sales_order_id = soi.sales_order_id
               WHERE soi.organization_id = $1 AND so.is_deleted = FALSE AND so.status NOT IN ('Draft', 'Cancelled')
                 AND so.customer_id IS NOT NULL AND soi.item_type = 'product'
                 AND COALESCE(TRIM(soi.item_name), '') <> ''
             ),
             prod_cust AS (
               SELECT
                 prod,
                 customer_id,
                 BOOL_OR(is_existing) AS has_existing,
                 BOOL_OR(is_catalog) AS has_catalog
               FROM prod_cust_raw
               GROUP BY prod, customer_id
             )
             SELECT
               pc.prod AS "productName",
               pc.has_existing AS "hasExisting",
               pc.has_catalog AS "hasCatalog",
               c.customer_id AS "customerId",
               COALESCE(NULLIF(TRIM(c.code), ''), '—') AS "customerNumber",
               COALESCE(NULLIF(TRIM(c.name), ''), 'Unnamed Customer') AS "customerName",
               COALESCE(NULLIF(TRIM(c.phone), ''), '—') AS phone,
               COALESCE(NULLIF(TRIM(c.main_area), ''), NULLIF(TRIM(z.name), ''), NULLIF(TRIM(c.city), ''), 'Unassigned') AS area,
               COALESCE(NULLIF(TRIM(cc.name), ''), 'Uncategorized') AS category,
               CASE WHEN COALESCE(c.customer_segment, '') = 'B2B' OR COALESCE(TRIM(c.gstin), '') <> '' THEN 'B2B' ELSE 'B2C' END AS segment,
               CASE
                 WHEN la.customer_id IS NULL THEN 'No AMC'
                 WHEN la.end_date IS NOT NULL AND la.end_date < $3::text THEN 'Expired AMC'
                 WHEN COALESCE(la.raw_status, '') = 'Expired' THEN 'Expired AMC'
                 WHEN la.end_date IS NOT NULL AND la.end_date >= $3::text AND la.end_date <= $4::text THEN 'Expiring Soon'
                 ELSE 'Active AMC'
               END AS "amcStatus",
               CASE
                 WHEN lw.customer_id IS NULL OR lw.max_warranty_end IS NULL THEN 'No Warranty'
                 WHEN lw.max_warranty_end < $3::text THEN 'Expired Warranty'
                 WHEN lw.max_warranty_end >= $3::text AND lw.max_warranty_end <= $4::text THEN 'Expiring Soon'
                 ELSE 'Active Warranty'
               END AS "warrantyStatus",
               ls.last_service_date AS "lastServiceDate"
             FROM prod_cust pc
             INNER JOIN customers c ON c.customer_id = pc.customer_id AND c.is_deleted = FALSE AND c.is_guest = FALSE
             LEFT JOIN locations z ON z.location_id = c.zone_id
             LEFT JOIN customer_categories cc ON cc.customer_category_id = c.customer_category_id
             LEFT JOIN latest_amc la ON la.customer_id = c.customer_id
             LEFT JOIN latest_warranty lw ON lw.customer_id = c.customer_id
             LEFT JOIN latest_service ls ON ls.customer_id = c.customer_id
             WHERE ($2::text IS NULL OR pc.prod ILIKE $2)
             ORDER BY pc.prod ASC, c.name ASC`,
            [organizationId, r.search, todayIso, in90Iso],
          ) as Promise<ProductCustomerRow[]>,
          dbConfig.query(
            `WITH latest_amc AS (
               SELECT DISTINCT ON (amc.customer_id)
                 amc.customer_id,
                 amc.status AS raw_status,
                 CASE WHEN amc.end_date ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN amc.end_date ELSE NULL END AS end_date
               FROM customer_amc_contracts amc
               WHERE amc.organization_id = $1 AND amc.is_deleted = FALSE
               ORDER BY amc.customer_id,
                 CASE WHEN COALESCE(amc.status, '') = 'Active' THEN 0 ELSE 1 END,
                 amc.end_date DESC NULLS LAST,
                 amc.created_date DESC
             ),
             latest_warranty AS (
               SELECT
                 cp.customer_id,
                 MAX(CASE WHEN cp.warranty_end_date ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN cp.warranty_end_date ELSE NULL END) AS max_warranty_end
               FROM customer_products cp
               WHERE cp.organization_id = $1 AND cp.is_deleted = FALSE
               GROUP BY cp.customer_id
             ),
             latest_service AS (
               SELECT
                 csr.customer_id,
                 MAX(CASE WHEN csr.scheduled_date ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN csr.scheduled_date ELSE NULL END) AS last_service_date
               FROM customer_service_requests csr
               WHERE csr.organization_id = $1 AND csr.is_deleted = FALSE
               GROUP BY csr.customer_id
             )
             SELECT
               COALESCE(NULLIF(TRIM(pc.name), ''), 'Uncategorized') AS "productCategory",
               c.customer_id AS "customerId",
               COALESCE(NULLIF(TRIM(c.code), ''), '—') AS "customerNumber",
               COALESCE(NULLIF(TRIM(c.name), ''), 'Unnamed Customer') AS "customerName",
               COALESCE(NULLIF(TRIM(c.phone), ''), '—') AS phone,
               COALESCE(NULLIF(TRIM(c.main_area), ''), NULLIF(TRIM(z.name), ''), NULLIF(TRIM(c.city), ''), 'Unassigned') AS area,
               COALESCE(NULLIF(TRIM(cc.name), ''), 'Uncategorized') AS category,
               CASE WHEN COALESCE(c.customer_segment, '') = 'B2B' OR COALESCE(TRIM(c.gstin), '') <> '' THEN 'B2B' ELSE 'B2C' END AS segment,
               CASE
                 WHEN la.customer_id IS NULL THEN 'No AMC'
                 WHEN la.end_date IS NOT NULL AND la.end_date < $3::text THEN 'Expired AMC'
                 WHEN COALESCE(la.raw_status, '') = 'Expired' THEN 'Expired AMC'
                 WHEN la.end_date IS NOT NULL AND la.end_date >= $3::text AND la.end_date <= $4::text THEN 'Expiring Soon'
                 ELSE 'Active AMC'
               END AS "amcStatus",
               CASE
                 WHEN lw.customer_id IS NULL OR lw.max_warranty_end IS NULL THEN 'No Warranty'
                 WHEN lw.max_warranty_end < $3::text THEN 'Expired Warranty'
                 WHEN lw.max_warranty_end >= $3::text AND lw.max_warranty_end <= $4::text THEN 'Expiring Soon'
                 ELSE 'Active Warranty'
               END AS "warrantyStatus",
               ls.last_service_date AS "lastServiceDate",
               COUNT(cp.customer_product_id)::int AS "productCount"
             FROM customer_products cp
             INNER JOIN customers c ON c.customer_id = cp.customer_id AND c.is_deleted = FALSE AND c.is_guest = FALSE
             LEFT JOIN products p ON p.product_id = cp.product_id
             LEFT JOIN product_categories pc ON pc.product_category_id = COALESCE(cp.category_id, p.category_id)
             LEFT JOIN locations z ON z.location_id = c.zone_id
             LEFT JOIN customer_categories cc ON cc.customer_category_id = c.customer_category_id
             LEFT JOIN latest_amc la ON la.customer_id = c.customer_id
             LEFT JOIN latest_warranty lw ON lw.customer_id = c.customer_id
             LEFT JOIN latest_service ls ON ls.customer_id = c.customer_id
             WHERE cp.organization_id = $1 AND cp.is_deleted = FALSE
               AND ($2::text IS NULL OR COALESCE(pc.name, 'Uncategorized') ILIKE $2 OR c.name ILIKE $2 OR c.phone ILIKE $2)
             GROUP BY COALESCE(NULLIF(TRIM(pc.name), ''), 'Uncategorized'),
                      c.customer_id, c.code, c.name, c.phone, c.main_area, z.name, c.city, cc.name,
                      c.customer_segment, c.gstin,
                      la.customer_id, la.end_date, la.raw_status, lw.customer_id, lw.max_warranty_end, ls.last_service_date
             ORDER BY "productCategory" ASC, c.name ASC`,
            [organizationId, r.search, todayIso, in90Iso],
          ) as Promise<ProductCategoryCustomerRow[]>,
          dbConfig.query(
            `SELECT
               c.customer_id AS "customerId",
               COALESCE(NULLIF(TRIM(c.code), ''), '—') AS "customerNumber",
               COALESCE(NULLIF(TRIM(c.name), ''), 'Guest Customer') AS "customerName",
               COALESCE(NULLIF(TRIM(c.phone), ''), '—') AS phone,
               COUNT(DISTINCT csr.service_request_id) FILTER (WHERE csr.status = 'Completed')::int AS "visitsCount",
               COALESCE(
                 STRING_AGG(DISTINCT NULLIF(TRIM(COALESCE(
                   pc.name,
                   SUBSTRING(csr.complaint_remarks FROM 'Product Category:\\s*([^\\n\\r|]+)')
                 )), ''), ', '),
                 '—'
               ) AS "productCategories",
               MAX(NULLIF(TRIM(csr.next_service_date), '')) AS "nextServiceDate"
             FROM customers c
             INNER JOIN customer_service_requests csr
               ON csr.organization_id = c.organization_id
              AND csr.customer_id = c.customer_id
              AND csr.is_deleted = FALSE
              AND csr.status = 'Completed'
             LEFT JOIN customer_products cp ON cp.customer_product_id = csr.customer_product_id
             LEFT JOIN products p ON p.product_id = cp.product_id
             LEFT JOIN product_categories pc ON pc.product_category_id = COALESCE(csr.product_category_id, cp.category_id, p.category_id)
             WHERE c.organization_id = $1 AND c.is_deleted = FALSE AND c.is_guest = TRUE
               AND ($2::text IS NULL OR c.name ILIKE $2 OR c.phone ILIKE $2)
             GROUP BY c.customer_id, c.code, c.name, c.phone
             ORDER BY "visitsCount" DESC, c.name ASC
             LIMIT 100`,
            [organizationId, r.search],
          ) as Promise<GuestCustomerRow[]>,
        ]);

        const customerChildColumns: SummaryTableColumnDto[] = [
          { key: 'customerNumber', label: 'Customer #', format: 'text' },
          { key: 'customerName', label: 'Customer Name', format: 'text' },
          { key: 'segment', label: 'B2B / B2C', format: 'status' },
          { key: 'phone', label: 'Phone', format: 'text' },
          { key: 'area', label: 'Area / City', format: 'text' },
          { key: 'category', label: 'Category', format: 'text' },
          { key: 'amcStatus', label: 'AMC', format: 'status' },
          { key: 'warrantyStatus', label: 'Warranty', format: 'status' },
          { key: 'lastServiceDate', label: 'Last Service', format: 'date' },
        ];

        const toChildRow = (c: EnrichedCustomerRow): SummaryChildRow => ({
          customerNumber: c.customerNumber,
          customerName: c.customerName,
          segment: c.segment,
          phone: c.phone,
          area: c.area,
          category: c.category,
          amcStatus: c.amcStatus,
          warrantyStatus: c.warrantyStatus,
          lastServiceDate: c.lastServiceDate,
        });

        const buildGroupedRows = (
          keyField: string,
          getKey: (c: EnrichedCustomerRow) => string | null,
          options?: { fixedOrder?: string[]; sortDescByMonth?: boolean; includeSegments?: boolean },
        ): SummaryRow[] => {
          const map = new Map<string, EnrichedCustomerRow[]>();
          if (options?.fixedOrder) {
            for (const label of options.fixedOrder) {
              map.set(label, []);
            }
          }
          for (const c of customerRows) {
            const key = getKey(c);
            if (!key) continue;
            const list = map.get(key) ?? [];
            list.push(c);
            map.set(key, list);
          }
          const entries = Array.from(map.entries());
          if (!options?.fixedOrder) {
            if (options?.sortDescByMonth) {
              entries.sort((a, b) => b[0].localeCompare(a[0]));
            } else {
              entries.sort((a, b) => b[1].length - a[1].length);
            }
          }
          return entries
            .filter(([, list]) => list.length > 0 || Boolean(options?.fixedOrder))
            .slice(0, 25)
            .map(([label, list]) => {
              const row: SummaryRow = {
                [keyField]: label,
                count: list.length,
                active: list.filter((x) => x.status === 'Active').length,
                children: list.slice(0, 100).map(toChildRow),
              };
              if (options?.includeSegments) {
                row.b2b = list.filter((x) => x.segment === 'B2B').length;
                row.b2c = list.filter((x) => x.segment === 'B2C').length;
              }
              return row;
            });
        };

        const productMap = new Map<string, ProductCustomerRow[]>();
        for (const row of productCustomerRows) {
          const list = productMap.get(row.productName) ?? [];
          list.push(row);
          productMap.set(row.productName, list);
        }
        const resolveProductTag = (hasExisting: boolean, hasCatalog: boolean): string => {
          if (hasExisting && hasCatalog) return 'Catalog & Existing Product';
          if (hasExisting) return 'Customer Existing Product';
          return 'Catalog / Billed';
        };
        const productRows: SummaryRow[] = Array.from(productMap.entries())
          .sort((a, b) => b[1].length - a[1].length)
          .slice(0, 25)
          .map(([productName, list]) => {
            const hasExisting = list.some((item) => item.hasExisting);
            const hasCatalog = list.some((item) => item.hasCatalog);
            return {
              productName,
              productTag: resolveProductTag(hasExisting, hasCatalog),
              customers: list.length,
              b2b: list.filter((item) => item.segment === 'B2B').length,
              b2c: list.filter((item) => item.segment === 'B2C').length,
              children: list.slice(0, 100).map((item) => ({
                customerNumber: item.customerNumber,
                customerName: item.customerName,
                segment: item.segment,
                phone: item.phone,
                area: item.area,
                category: item.category,
                amcStatus: item.amcStatus,
                warrantyStatus: item.warrantyStatus,
                lastServiceDate: item.lastServiceDate,
              })),
            };
          });

        const prodCatMap = new Map<string, ProductCategoryCustomerRow[]>();
        for (const row of prodCatCustomerRows) {
          const list = prodCatMap.get(row.productCategory) ?? [];
          list.push(row);
          prodCatMap.set(row.productCategory, list);
        }
        const toProdCatChild = (item: ProductCategoryCustomerRow): SummaryChildRow => ({
          customerNumber: item.customerNumber,
          customerName: item.customerName,
          segment: item.segment,
          phone: item.phone,
          area: item.area,
          category: item.category,
          amcStatus: item.amcStatus,
          warrantyStatus: item.warrantyStatus,
          lastServiceDate: item.lastServiceDate,
        });
        const productCategoryRows: SummaryRow[] = Array.from(prodCatMap.entries())
          .sort((a, b) => b[1].length - a[1].length)
          .slice(0, 25)
          .map(([productCategory, list]) => ({
            productCategory,
            customers: list.length,
            b2b: list.filter((x) => x.segment === 'B2B').length,
            b2c: list.filter((x) => x.segment === 'B2C').length,
            products: list.reduce((sum, item) => sum + Number(item.productCount || 0), 0),
            children: list.slice(0, 100).map(toProdCatChild),
          }));

        const totalGuestServices = guestCustomerRows.reduce(
          (sum, g) => sum + Number(g.visitsCount || 0),
          0,
        );
        const guestSummaryRows: SummaryRow[] = [
          {
            label: 'Guest Customers',
            guestCount: guestCustomerRows.length,
            servicesTaken: totalGuestServices,
            children: guestCustomerRows.slice(0, 100).map((g) => ({
              customerNumber: g.customerNumber,
              customerName: g.customerName,
              phone: g.phone,
              productCategories: g.productCategories || '—',
              visitsCount: Number(g.visitsCount || 0),
              nextServiceDate: g.nextServiceDate || '—',
            })),
          },
        ];

        const totalCustomers = customerRows.length;
        const activeCustomers = customerRows.filter((c) => c.status === 'Active').length;
        const b2bCustomers = customerRows.filter((c) => c.segment === 'B2B').length;
        const b2cCustomers = customerRows.filter((c) => c.segment === 'B2C').length;
        const outOfServiceCount = customerRows.filter((c) => c.outOfServiceBucket !== null).length;

        const categoryRows = buildGroupedRows('category', (c) => c.category, { includeSegments: true });
        const typeRows = buildGroupedRows('customerType', (c) => c.customerType, { includeSegments: true });
        const amcGroupedRows = buildGroupedRows('amcStatus', (c) => c.amcStatus, {
          fixedOrder: ['Active AMC', 'Expiring Soon', 'Expired AMC', 'No AMC'],
        });
        const warrantyGroupedRows = buildGroupedRows('warrantyStatus', (c) => c.warrantyStatus, {
          fixedOrder: ['Active Warranty', 'Expiring Soon', 'Expired Warranty', 'No Warranty'],
        });
        const outOfServiceRows = buildGroupedRows('bucket', (c) => c.outOfServiceBucket, {
          fixedOrder: ['No Service in 1+ Year', 'Never Serviced (1+ Yr Old)', 'Due Follow-up (6-12 Mo)'],
        });
        const areaRows = buildGroupedRows('area', (c) => c.area);
        const sourceRows = buildGroupedRows('source', (c) => c.source);
        const monthRows = buildGroupedRows('month', (c) => c.month, {
          sortDescByMonth: true,
          includeSegments: true,
        }).map((row) => ({
          month: row.month,
          added: row.count,
          b2b: row.b2b,
          b2c: row.b2c,
          children: row.children,
        }));

        return {
          tabKey: 'customers',
          title: 'Customers Summary',
          subtitle: 'Click any row to expand and inspect the matching customer list across categories, types, AMC, warranty, and service follow-ups.',
          kpis: [
            {
              label: 'Total Customers',
              value: totalCustomers,
              format: 'number',
              hint: guestCustomerRows.length > 0 ? `+ ${guestCustomerRows.length} Guest Customer${guestCustomerRows.length > 1 ? 's' : ''}` : undefined,
            },
            { label: 'Active Customers', value: activeCustomers, format: 'number' },
            { label: 'B2B / B2C Split', value: `${b2bCustomers} / ${b2cCustomers}`, format: 'text' },
            { label: 'Out-of-Service Follow-up', value: outOfServiceCount, format: 'number', hint: '6+ months or 1+ year without service' },
          ],
          sections: [
            {
              id: 'product-category-customers',
              title: 'Product Category-wise Customers',
              description: 'Registered customers grouped by product category. Customers owning products in multiple categories appear under each category.',
              reportKey: 'customer-master-directory',
              columns: [
                { key: 'productCategory', label: 'Product Category', format: 'text' },
                { key: 'customers', label: 'Total Customers', align: 'right', format: 'number' },
                { key: 'b2b', label: 'B2B', align: 'right', format: 'number' },
                { key: 'b2c', label: 'B2C', align: 'right', format: 'number' },
                { key: 'products', label: 'Products', align: 'right', format: 'number' },
              ],
              childColumns: customerChildColumns,
              rows: productCategoryRows,
            },
            {
              id: 'guest-customers',
              title: 'Guest Customers',
              description: 'Click to expand and view guest customers with completed services.',
              reportKey: 'customer-master-directory',
              columns: [
                { key: 'label', label: 'Group', format: 'text' },
                { key: 'guestCount', label: 'Total Guests', align: 'right', format: 'number' },
                { key: 'servicesTaken', label: 'Services Taken', align: 'right', format: 'number' },
              ],
              childColumns: [
                { key: 'customerNumber', label: 'Customer #', format: 'text' },
                { key: 'customerName', label: 'Guest Name', format: 'text' },
                { key: 'phone', label: 'Phone', format: 'text' },
                { key: 'productCategories', label: 'Product Categories', format: 'text' },
                { key: 'visitsCount', label: 'Completed Visits', align: 'right', format: 'number' },
                { key: 'nextServiceDate', label: 'Next Service Date', format: 'date' },
              ],
              rows: guestSummaryRows,
            },
            {
              id: 'category-customers',
              title: 'Category-wise Customers',
              description: 'Click a category row to view customers in that category.',
              reportKey: 'customer-master-directory',
              columns: [
                { key: 'category', label: 'Customer Category', format: 'text' },
                { key: 'count', label: 'Customers', align: 'right', format: 'number' },
                { key: 'b2b', label: 'B2B', align: 'right', format: 'number' },
                { key: 'b2c', label: 'B2C', align: 'right', format: 'number' },
              ],
              childColumns: customerChildColumns,
              rows: categoryRows,
            },
            {
              id: 'type-customers',
              title: 'Customer Type-wise',
              description: 'Click a customer type row to inspect matching customers.',
              reportKey: 'customer-master-directory',
              columns: [
                { key: 'customerType', label: 'Customer Type', format: 'text' },
                { key: 'count', label: 'Customers', align: 'right', format: 'number' },
                { key: 'b2b', label: 'B2B', align: 'right', format: 'number' },
                { key: 'b2c', label: 'B2C', align: 'right', format: 'number' },
              ],
              childColumns: customerChildColumns,
              rows: typeRows,
            },
            {
              id: 'amc-wise-customers',
              title: 'AMC-wise Customers',
              description: 'Active, expiring soon (90d), expired, and non-AMC customers.',
              reportKey: 'amc-contracts',
              columns: [
                { key: 'amcStatus', label: 'AMC Status', format: 'status' },
                { key: 'count', label: 'Customers', align: 'right', format: 'number' },
                { key: 'active', label: 'Active Accounts', align: 'right', format: 'number' },
              ],
              childColumns: customerChildColumns,
              rows: amcGroupedRows,
            },
            {
              id: 'warranty-wise-customers',
              title: 'Warranty-wise Customers',
              description: 'Active, expiring soon (90d), expired, and non-warranty customers.',
              reportKey: 'warranty-conversion-summary',
              columns: [
                { key: 'warrantyStatus', label: 'Warranty Status', format: 'status' },
                { key: 'count', label: 'Customers', align: 'right', format: 'number' },
                { key: 'active', label: 'Active Accounts', align: 'right', format: 'number' },
              ],
              childColumns: customerChildColumns,
              rows: warrantyGroupedRows,
            },
            {
              id: 'out-of-service-customers',
              title: 'Out-of-Service & Dormant Customers',
              description: 'Customers who crossed their service timeline (1+ year or 6-12 months without service).',
              reportKey: 'customer-master-directory',
              columns: [
                { key: 'bucket', label: 'Service Follow-up Bucket', format: 'status' },
                { key: 'count', label: 'Customers', align: 'right', format: 'number' },
                { key: 'active', label: 'Active Accounts', align: 'right', format: 'number' },
              ],
              childColumns: customerChildColumns,
              rows: outOfServiceRows,
            },
            {
              id: 'area-customers',
              title: 'Area / Zone-wise Customers',
              reportKey: 'customer-master-directory',
              columns: [
                { key: 'area', label: 'Area / Zone', format: 'text' },
                { key: 'count', label: 'Customers', align: 'right', format: 'number' },
              ],
              childColumns: customerChildColumns,
              rows: areaRows,
            },
            {
              id: 'product-customers',
              title: 'Product-wise Customers',
              reportKey: 'product-customer-list',
              columns: [
                { key: 'productName', label: 'Product', format: 'text' },
                { key: 'productTag', label: 'Product Tag', format: 'status' },
                { key: 'customers', label: 'Customers', align: 'right', format: 'number' },
                { key: 'b2b', label: 'B2B', align: 'right', format: 'number' },
                { key: 'b2c', label: 'B2C', align: 'right', format: 'number' },
              ],
              childColumns: customerChildColumns,
              rows: productRows,
            },
            {
              id: 'source-customers',
              title: 'Source & Referral Breakdown',
              reportKey: 'referral-source-customers',
              columns: [
                { key: 'source', label: 'Source / Referral', format: 'text' },
                { key: 'count', label: 'Customers Added', align: 'right', format: 'number' },
              ],
              childColumns: customerChildColumns,
              rows: sourceRows,
            },
            {
              id: 'monthly-onboarding',
              title: 'Monthly Customer Onboarding',
              reportKey: 'customer-master-directory',
              columns: [
                { key: 'month', label: 'Month', format: 'text' },
                { key: 'added', label: 'Added', align: 'right', format: 'number' },
                { key: 'b2b', label: 'B2B', align: 'right', format: 'number' },
                { key: 'b2c', label: 'B2C', align: 'right', format: 'number' },
              ],
              childColumns: customerChildColumns,
              rows: monthRows,
            },
          ],
        };
      }

      case 'amc': {
        const rows = (await dbConfig.query(
          `SELECT amc.amc_contract_id AS "amcContractId",
                  amc.contract_number AS "contractNumber",
                  COALESCE(c.name, 'Customer') AS "customerName",
                  COALESCE(NULLIF(c.phone, ''), '—') AS "customerPhone",
                  COALESCE(ap.name, 'AMC Plan') AS "planName",
                  COALESCE(cp.product_name, '—') AS "productName",
                  amc.start_date AS "startDate",
                  amc.end_date AS "endDate",
                  amc.grand_total::numeric AS "grandTotal",
                  amc.status,
                  EXISTS (
                    SELECT 1 FROM customer_amc_contracts newer
                    WHERE newer.organization_id = amc.organization_id
                      AND newer.customer_id = amc.customer_id
                      AND newer.amc_contract_id <> amc.amc_contract_id
                      AND newer.is_deleted = FALSE
                      AND (newer.start_date >= amc.end_date OR newer.created_date > amc.created_date)
                  ) AS "isRenewed"
           FROM customer_amc_contracts amc
           INNER JOIN customers c ON c.customer_id = amc.customer_id AND c.is_deleted = FALSE
           LEFT JOIN amc_plans ap ON ap.amc_plan_id = amc.amc_plan_id
           LEFT JOIN customer_products cp ON cp.customer_product_id = amc.customer_product_id
           WHERE amc.organization_id = $1
             AND amc.is_deleted = FALSE
             AND ($2::text IS NULL OR amc.contract_number ILIKE $2 OR COALESCE(c.name, '') ILIKE $2 OR COALESCE(c.phone, '') ILIKE $2 OR COALESCE(ap.name, '') ILIKE $2)
           ORDER BY amc.end_date DESC`,
          [organizationId, r.search],
        )) as Array<Record<string, unknown>>;

        const activeContracts: Array<Record<string, SummaryCellValue>> = [];
        const upcoming: Array<Record<string, SummaryCellValue>> = [];
        const expiredNotRenewed: Array<Record<string, SummaryCellValue>> = [];
        const renewed: Array<Record<string, SummaryCellValue>> = [];
        let activeCount = 0;
        let activeValue = 0;
        let lostValue = 0;

        for (const row of rows) {
          const endDate = String(row.endDate || '');
          const status = String(row.status || 'Active');
          const isRenewed = Boolean(row.isRenewed);
          const total = Number(row.grandTotal || 0);
          const item: Record<string, SummaryCellValue> = {
            contractNumber: String(row.contractNumber || '—'),
            customerName: String(row.customerName || 'Customer'),
            customerPhone: String(row.customerPhone || '—'),
            planName: String(row.planName || 'AMC Plan'),
            productName: String(row.productName || '—'),
            endDate,
            grandTotal: total,
            renewalStatus: isRenewed
              ? 'Renewed'
              : status === 'Expired' || (status === 'Active' && endDate < r.todayIso)
                ? 'Expired (Not Renewed)'
                : endDate <= r.plus90Iso
                  ? 'Expiring Soon'
                  : 'Active',
          };

          if (status === 'Active' && endDate >= r.todayIso) {
            activeCount += 1;
            activeValue += total;
            activeContracts.push(item);
            if (endDate <= r.plus90Iso) {
              upcoming.push(item);
            }
          }
          if (isRenewed) {
            renewed.push(item);
          } else if (status === 'Expired' || (status === 'Active' && endDate < r.todayIso)) {
            lostValue += total;
            expiredNotRenewed.push(item);
          }
        }

        const totalExpiredPool = renewed.length + expiredNotRenewed.length;
        const renewalRate =
          totalExpiredPool > 0 ? Math.round((renewed.length / totalExpiredPool) * 1000) / 10 : 0;

        return {
          tabKey: 'amc',
          title: 'AMC & Renewal Lifecycle Summary',
          subtitle: 'Track Active AMCs, Upcoming Expiring (90d), Renewed customers, and Expired unrenewed contracts.',
          kpis: [
            {
              label: 'Active AMCs',
              value: activeCount,
              format: 'number',
              hint: `Value: ₹${Math.round(activeValue).toLocaleString('en-IN')}`,
            },
            { label: 'Upcoming Expiring (90d)', value: upcoming.length, format: 'number' },
            { label: 'Renewed Contracts', value: renewed.length, format: 'number', hint: `Rate: ${renewalRate}%` },
            {
              label: 'Expired (Not Renewed)',
              value: expiredNotRenewed.length,
              format: 'number',
              hint: `At-risk: ₹${Math.round(lostValue).toLocaleString('en-IN')}`,
            },
          ],
          sections: [
            {
              id: 'amc-active',
              title: 'Active AMC Contracts',
              reportKey: 'amc-contracts',
              columns: [
                { key: 'contractNumber', label: 'Contract #', format: 'text' },
                { key: 'customerName', label: 'Customer', format: 'text' },
                { key: 'customerPhone', label: 'Phone', format: 'text' },
                { key: 'planName', label: 'Plan', format: 'text' },
                { key: 'productName', label: 'Product', format: 'text' },
                { key: 'endDate', label: 'Expiry Date', format: 'text' },
                { key: 'grandTotal', label: 'Value', align: 'right', format: 'currency' },
                { key: 'renewalStatus', label: 'Status', format: 'status' },
              ],
              rows: activeContracts.slice(0, 50),
            },
            {
              id: 'amc-upcoming',
              title: 'Upcoming Expiring AMCs (Next 90 Days)',
              reportKey: 'amc-renewal-pipeline',
              columns: [
                { key: 'contractNumber', label: 'Contract #', format: 'text' },
                { key: 'customerName', label: 'Customer', format: 'text' },
                { key: 'customerPhone', label: 'Phone', format: 'text' },
                { key: 'planName', label: 'Plan', format: 'text' },
                { key: 'endDate', label: 'Expiry Date', format: 'text' },
                { key: 'grandTotal', label: 'Value', align: 'right', format: 'currency' },
                { key: 'renewalStatus', label: 'Status', format: 'status' },
              ],
              rows: upcoming.slice(0, 50),
            },
            {
              id: 'amc-expired-unrenewed',
              title: 'Expired AMC Customers (Not Renewed Yet)',
              reportKey: 'amc-renewal-pipeline',
              columns: [
                { key: 'contractNumber', label: 'Contract #', format: 'text' },
                { key: 'customerName', label: 'Customer', format: 'text' },
                { key: 'customerPhone', label: 'Phone', format: 'text' },
                { key: 'planName', label: 'Last Plan', format: 'text' },
                { key: 'endDate', label: 'Expired On', format: 'text' },
                { key: 'grandTotal', label: 'Last Value', align: 'right', format: 'currency' },
                { key: 'renewalStatus', label: 'Status', format: 'status' },
              ],
              rows: expiredNotRenewed.slice(0, 50),
            },
            {
              id: 'amc-renewed',
              title: 'Renewed AMC Customers',
              reportKey: 'amc-renewal-pipeline',
              columns: [
                { key: 'contractNumber', label: 'Previous Contract #', format: 'text' },
                { key: 'customerName', label: 'Customer', format: 'text' },
                { key: 'customerPhone', label: 'Phone', format: 'text' },
                { key: 'planName', label: 'Plan', format: 'text' },
                { key: 'endDate', label: 'Ended On', format: 'text' },
                { key: 'grandTotal', label: 'Value', align: 'right', format: 'currency' },
                { key: 'renewalStatus', label: 'Status', format: 'status' },
              ],
              rows: renewed.slice(0, 50),
            },
          ],
        };
      }

      case 'warranty': {
        const rows = (await dbConfig.query(
          `SELECT * FROM (
             SELECT cp.customer_product_id::text AS "customerProductId",
                    COALESCE(c.name, 'Customer') AS "customerName",
                    COALESCE(NULLIF(c.phone, ''), '—') AS "customerPhone",
                    cp.product_name AS "productName",
                    COALESCE(NULLIF(cp.serial_number, ''), '—') AS "serialNumber",
                    cp.warranty_end_date AS "warrantyEndDate",
                    COALESCE(cp.service_required, TRUE) AS "serviceRequired",
                    EXISTS (
                      SELECT 1 FROM customer_amc_contracts a
                      WHERE a.organization_id = cp.organization_id
                        AND a.is_deleted = FALSE
                        AND (a.customer_product_id = cp.customer_product_id OR a.customer_id = cp.customer_id)
                    ) AS "hasAmc",
                    EXISTS (
                      SELECT 1 FROM customer_service_requests csr
                      WHERE csr.organization_id = cp.organization_id
                        AND csr.is_deleted = FALSE
                        AND csr.customer_id = cp.customer_id
                        AND csr.service_type IN ('Paid Service', 'Out-of-Warranty')
                        AND csr.scheduled_date >= cp.warranty_end_date
                    ) AS "hasPaidService"
             FROM customer_products cp
             INNER JOIN customers c ON c.customer_id = cp.customer_id AND c.is_deleted = FALSE AND c.is_guest = FALSE
             WHERE cp.organization_id = $1 AND cp.is_deleted = FALSE
               AND COALESCE(NULLIF(TRIM(cp.warranty_end_date), ''), '') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
             UNION ALL
             SELECT soi.sales_order_item_id::text AS "customerProductId",
                    COALESCE(NULLIF(TRIM(so.customer_name), ''), 'Guest Customer') AS "customerName",
                    COALESCE(NULLIF(TRIM(so.customer_phone), ''), '—') AS "customerPhone",
                    soi.item_name AS "productName",
                    '—' AS "serialNumber",
                    TO_CHAR(
                      (TO_TIMESTAMP(so.order_date) AT TIME ZONE 'Asia/Kolkata')::date +
                      make_interval(
                        months => COALESCE(
                          NULLIF(p.warranty_months, 0),
                          CASE
                            WHEN LOWER(COALESCE(w.duration, w.name, '')) ~ '([0-9]+)\\s*(year|yr)'
                              THEN (SUBSTRING(LOWER(COALESCE(w.duration, w.name, '')) FROM '([0-9]+)')::int * 12)
                            WHEN LOWER(COALESCE(w.duration, w.name, '')) ~ '([0-9]+)\\s*(month|mo)'
                              THEN SUBSTRING(LOWER(COALESCE(w.duration, w.name, '')) FROM '([0-9]+)')::int
                            ELSE 12
                          END
                        )
                      ),
                      'YYYY-MM-DD'
                    ) AS "warrantyEndDate",
                    COALESCE(p.service_required, TRUE) AS "serviceRequired",
                    FALSE AS "hasAmc",
                    FALSE AS "hasPaidService"
             FROM sales_order_items soi
             INNER JOIN sales_orders so
               ON so.sales_order_id = soi.sales_order_id
              AND so.organization_id = soi.organization_id
             INNER JOIN products p
               ON p.product_id = soi.product_id
              AND p.organization_id = soi.organization_id
             LEFT JOIN warranties w
               ON w.warranty_id = p.warranty_id
              AND w.organization_id = p.organization_id
             WHERE soi.organization_id = $1
               AND so.is_deleted = FALSE
               AND so.status = 'Completed'
               AND soi.item_type = 'product'
               AND COALESCE(so.customer_segment, 'B2C') = 'B2C'
               AND COALESCE(TRIM(so.customer_gstin), '') = ''
               AND (p.warranty_id IS NOT NULL OR COALESCE(p.warranty_months, 0) > 0)
               AND NOT EXISTS (
                 SELECT 1 FROM customer_products cp
                 WHERE cp.organization_id = soi.organization_id
                   AND cp.sales_order_item_id = soi.sales_order_item_id
                   AND cp.is_deleted = FALSE
               )
           ) w_all
           WHERE ($2::text IS NULL OR w_all."customerName" ILIKE $2 OR w_all."customerPhone" ILIKE $2 OR w_all."productName" ILIKE $2 OR w_all."serialNumber" ILIKE $2)
           ORDER BY w_all."warrantyEndDate" DESC`,
          [organizationId, r.search],
        )) as Array<Record<string, unknown>>;

        const activeWarranties: Array<Record<string, SummaryCellValue>> = [];
        const notConverted: Array<Record<string, SummaryCellValue>> = [];
        const converted: Array<Record<string, SummaryCellValue>> = [];
        const expiringSoon: Array<Record<string, SummaryCellValue>> = [];
        let activeCount = 0;

        for (const row of rows) {
          const endDate = String(row.warrantyEndDate || '');
          const hasAmc = Boolean(row.hasAmc);
          const hasPaidService = Boolean(row.hasPaidService);
          const serviceRequired = row.serviceRequired !== false;
          const convStatus =
            endDate >= r.todayIso
              ? endDate <= r.plus90Iso
                ? 'Expiring Soon'
                : 'Active'
              : hasAmc
                ? 'Converted to AMC'
                : hasPaidService
                  ? 'Paid Service'
                  : !serviceRequired
                    ? 'Warranty Ended (No Service Plan)'
                    : 'Not Converted';

          const item: Record<string, SummaryCellValue> = {
            customerName: String(row.customerName || 'Customer'),
            customerPhone: String(row.customerPhone || '—'),
            productName: String(row.productName || 'Product'),
            serialNumber: String(row.serialNumber || '—'),
            warrantyEndDate: endDate,
            conversionStatus: convStatus,
          };

          if (endDate >= r.todayIso) {
            activeCount += 1;
            activeWarranties.push(item);
            if (endDate <= r.plus90Iso) {
              expiringSoon.push(item);
            }
          } else if (hasAmc || hasPaidService) {
            converted.push(item);
          } else if (serviceRequired) {
            notConverted.push(item);
          }
        }

        const expiredTotal = converted.length + notConverted.length;
        const convRate =
          expiredTotal > 0 ? Math.round((converted.length / expiredTotal) * 1000) / 10 : 0;

        return {
          tabKey: 'warranty',
          title: 'Warranty Expiry & Conversion Summary',
          subtitle: 'Expired warranties segmented into Converted (AMC / Paid Service) vs Still Not Converted.',
          kpis: [
            { label: 'Active Warranties', value: activeCount, format: 'number' },
            { label: 'Expiring Soon (90d)', value: expiringSoon.length, format: 'number' },
            {
              label: 'Expired — Converted',
              value: converted.length,
              format: 'number',
              hint: `Conversion: ${convRate}%`,
            },
            { label: 'Expired — Not Converted', value: notConverted.length, format: 'number' },
          ],
          sections: [
            {
              id: 'warranty-active',
              title: 'Active Warranties',
              reportKey: 'warranty-conversion',
              columns: [
                { key: 'customerName', label: 'Customer', format: 'text' },
                { key: 'customerPhone', label: 'Phone', format: 'text' },
                { key: 'productName', label: 'Product', format: 'text' },
                { key: 'serialNumber', label: 'Serial #', format: 'text' },
                { key: 'warrantyEndDate', label: 'Expiry Date', format: 'text' },
                { key: 'conversionStatus', label: 'Status', format: 'status' },
              ],
              rows: activeWarranties.slice(0, 50),
            },
            {
              id: 'warranty-not-converted',
              title: 'Expired Warranties — Still Not Converted (Follow-up Priority)',
              reportKey: 'warranty-conversion',
              columns: [
                { key: 'customerName', label: 'Customer', format: 'text' },
                { key: 'customerPhone', label: 'Phone', format: 'text' },
                { key: 'productName', label: 'Product', format: 'text' },
                { key: 'serialNumber', label: 'Serial #', format: 'text' },
                { key: 'warrantyEndDate', label: 'Warranty Ended', format: 'text' },
                { key: 'conversionStatus', label: 'Status', format: 'status' },
              ],
              rows: notConverted.slice(0, 50),
            },
            {
              id: 'warranty-converted',
              title: 'Expired Warranties — Converted to AMC / Paid Service',
              reportKey: 'warranty-conversion',
              columns: [
                { key: 'customerName', label: 'Customer', format: 'text' },
                { key: 'customerPhone', label: 'Phone', format: 'text' },
                { key: 'productName', label: 'Product', format: 'text' },
                { key: 'serialNumber', label: 'Serial #', format: 'text' },
                { key: 'warrantyEndDate', label: 'Warranty Ended', format: 'text' },
                { key: 'conversionStatus', label: 'Converted To', format: 'status' },
              ],
              rows: converted.slice(0, 50),
            },
            {
              id: 'warranty-expiring',
              title: 'Warranties Expiring Soon (Next 90 Days)',
              reportKey: 'warranty-conversion',
              columns: [
                { key: 'customerName', label: 'Customer', format: 'text' },
                { key: 'customerPhone', label: 'Phone', format: 'text' },
                { key: 'productName', label: 'Product', format: 'text' },
                { key: 'serialNumber', label: 'Serial #', format: 'text' },
                { key: 'warrantyEndDate', label: 'Expiry Date', format: 'text' },
                { key: 'conversionStatus', label: 'Status', format: 'status' },
              ],
              rows: expiringSoon.slice(0, 50),
            },
          ],
        };
      }

      case 'sales': {
        const invJoin = `LEFT JOIN LATERAL (
          SELECT inv.amount_paid
          FROM invoices inv
          WHERE inv.organization_id = so.organization_id AND inv.is_deleted = FALSE
            AND ((inv.source_type = 'sales_order' AND inv.source_id = so.sales_order_id::text) OR inv.invoice_number = so.code)
          ORDER BY (inv.source_type = 'sales_order' AND inv.source_id = so.sales_order_id::text) DESC, inv.updated_date DESC
          LIMIT 1
        ) inv ON TRUE`;
        const paidExpr = `GREATEST(so.amount_paid, COALESCE(inv.amount_paid, 0))`;
        const dueExpr = `GREATEST(0, so.grand_total - ${paidExpr})`;

        const [kpiRows, gstRows, itemRows, invCatRows] = await Promise.all([
          dbConfig.query(
            `SELECT COUNT(*)::int AS invoices,
                    COALESCE(SUM(so.grand_total), 0)::numeric AS invoiced,
                    COALESCE(SUM(${paidExpr}), 0)::numeric AS collected,
                    COALESCE(SUM(${dueExpr}), 0)::numeric AS due,
                    COALESCE(SUM(so.tax_amount), 0)::numeric AS gst
             FROM sales_orders so
             ${invJoin}
             WHERE so.organization_id = $1 AND so.is_deleted = FALSE AND so.status NOT IN ('Draft', 'Cancelled')
               AND so.order_date >= $2 AND so.order_date <= $3`,
            [organizationId, r.fromDate, r.toDate],
          ) as Promise<Array<Record<string, string | number>>>,
          dbConfig.query(
            `SELECT CASE WHEN COALESCE(TRIM(customer_gstin), '') <> '' THEN 'B2B' ELSE 'B2C' END AS segment,
                    COUNT(*)::int AS invoices,
                    COALESCE(SUM(taxable_amount), 0)::numeric AS taxable,
                    COALESCE(SUM(tax_amount), 0)::numeric AS gst,
                    COALESCE(SUM(grand_total), 0)::numeric AS total
             FROM sales_orders
             WHERE organization_id = $1 AND is_deleted = FALSE AND status NOT IN ('Draft', 'Cancelled')
               AND tax_amount > 0
               AND order_date >= $2 AND order_date <= $3
             GROUP BY segment`,
            [organizationId, r.fromDate, r.toDate],
          ) as Promise<Array<Record<string, SummaryCellValue>>>,
          dbConfig.query(
            `SELECT soi.item_name AS "itemName",
                    CASE soi.item_type WHEN 'spare_part' THEN 'Spare Part' WHEN 'service' THEN 'Service' ELSE 'Product' END AS "itemType",
                    COALESCE(SUM(soi.quantity), 0)::numeric AS quantity,
                    COALESCE(SUM(soi.line_total), 0)::numeric AS revenue
             FROM sales_order_items soi
             INNER JOIN sales_orders so ON so.sales_order_id = soi.sales_order_id
             WHERE soi.organization_id = $1 AND so.is_deleted = FALSE AND so.status NOT IN ('Draft', 'Cancelled')
               AND so.order_date >= $2 AND so.order_date <= $3
               AND ($4::text IS NULL OR soi.item_name ILIKE $4)
             GROUP BY soi.item_name, soi.item_type
             ORDER BY revenue DESC
             LIMIT 25`,
            [organizationId, r.fromDate, r.toDate, r.search],
          ) as Promise<Array<Record<string, SummaryCellValue>>>,
          dbConfig.query(
            `SELECT
               COALESCE(NULLIF(TRIM(pc.name), ''), 'Uncategorized') AS "productCategory",
               so.sales_order_id AS "orderId",
               so.code AS "invoiceNumber",
               COALESCE(NULLIF(TRIM(so.customer_name), ''), 'Walk-in Customer') AS "customerName",
               TO_CHAR(TO_TIMESTAMP(so.order_date) AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') AS "invoiceDate",
               so.status,
               COALESCE(SUM(soi.quantity), 0)::numeric AS quantity,
               COALESCE(SUM(soi.taxable_amount), 0)::numeric AS taxable,
               COALESCE(SUM(soi.tax_amount), 0)::numeric AS gst,
               COALESCE(SUM(soi.line_total), 0)::numeric AS total
             FROM sales_orders so
             INNER JOIN sales_order_items soi ON soi.sales_order_id = so.sales_order_id AND soi.organization_id = so.organization_id
             LEFT JOIN products p ON p.product_id = soi.product_id
             LEFT JOIN spare_parts sp ON sp.spare_part_id = soi.spare_part_id
             LEFT JOIN product_categories pc ON pc.product_category_id = COALESCE(soi.product_category_id, p.category_id, sp.category_id)
             WHERE so.organization_id = $1
               AND so.is_deleted = FALSE
               AND so.status NOT IN ('Draft', 'Cancelled')
               AND so.order_date >= $2 AND so.order_date <= $3
               AND ($4::text IS NULL OR COALESCE(pc.name, 'Uncategorized') ILIKE $4 OR so.code ILIKE $4 OR COALESCE(so.customer_name, '') ILIKE $4)
             GROUP BY COALESCE(NULLIF(TRIM(pc.name), ''), 'Uncategorized'), so.sales_order_id, so.code, so.customer_name, so.order_date, so.status
             ORDER BY "productCategory" ASC, so.order_date DESC`,
            [organizationId, r.fromDate, r.toDate, r.search],
          ) as Promise<Array<Record<string, SummaryCellValue>>>,
        ]);

        const invCatMap = new Map<string, Array<Record<string, SummaryCellValue>>>();
        for (const row of invCatRows) {
          const cat = String(row.productCategory || 'Uncategorized');
          const list = invCatMap.get(cat) ?? [];
          list.push(row);
          invCatMap.set(cat, list);
        }
        const productCategoryInvoices: SummaryRow[] = Array.from(invCatMap.entries())
          .map(([productCategory, list]) => ({
            productCategory,
            invoices: list.length,
            quantity: list.reduce((sum, x) => sum + Number(x.quantity || 0), 0),
            taxable: list.reduce((sum, x) => sum + Number(x.taxable || 0), 0),
            gst: list.reduce((sum, x) => sum + Number(x.gst || 0), 0),
            total: list.reduce((sum, x) => sum + Number(x.total || 0), 0),
            children: list.slice(0, 100).map((x) => ({
              invoiceNumber: x.invoiceNumber,
              customerName: x.customerName,
              invoiceDate: x.invoiceDate,
              quantity: x.quantity,
              total: x.total,
              status: x.status,
            })),
          }))
          .sort((a, b) => Number(b.total || 0) - Number(a.total || 0));

        const k = kpiRows[0] ?? {};
        return {
          tabKey: 'sales',
          title: 'Sales, Billing & GST Summary',
          subtitle: 'Invoiced sales, collections, dues, GST B2B/B2C split, and top items sold.',
          kpis: [
            { label: 'Total Invoiced', value: Number(k.invoiced || 0), format: 'currency', hint: `${Number(k.invoices || 0)} Invoices` },
            { label: 'Total Collected', value: Number(k.collected || 0), format: 'currency' },
            { label: 'Balance Due', value: Number(k.due || 0), format: 'currency' },
            { label: 'Total GST', value: Number(k.gst || 0), format: 'currency' },
          ],
          sections: [
            {
              id: 'product-category-invoices',
              title: 'Product Category-wise Invoices',
              description: 'Click a product category to expand matching invoices.',
              reportKey: 'item-sales',
              columns: [
                { key: 'productCategory', label: 'Product Category', format: 'text' },
                { key: 'invoices', label: 'Invoices', align: 'right', format: 'number' },
                { key: 'quantity', label: 'Qty Sold', align: 'right', format: 'number' },
                { key: 'taxable', label: 'Taxable', align: 'right', format: 'currency' },
                { key: 'gst', label: 'Total GST', align: 'right', format: 'currency' },
                { key: 'total', label: 'Gross Total', align: 'right', format: 'currency' },
              ],
              childColumns: [
                { key: 'invoiceNumber', label: 'Invoice #', format: 'text' },
                { key: 'customerName', label: 'Customer', format: 'text' },
                { key: 'invoiceDate', label: 'Date', format: 'date' },
                { key: 'quantity', label: 'Qty', align: 'right', format: 'number' },
                { key: 'total', label: 'Total', align: 'right', format: 'currency' },
                { key: 'status', label: 'Status', format: 'status' },
              ],
              rows: productCategoryInvoices,
            },
            {
              id: 'gst-b2b-b2c-split',
              title: 'GST Applicable Invoices (B2B vs B2C)',
              reportKey: 'gst-filing',
              columns: [
                { key: 'segment', label: 'Segment', format: 'status' },
                { key: 'invoices', label: 'Invoices', align: 'right', format: 'number' },
                { key: 'taxable', label: 'Taxable', align: 'right', format: 'currency' },
                { key: 'gst', label: 'Total GST', align: 'right', format: 'currency' },
                { key: 'total', label: 'Gross Total', align: 'right', format: 'currency' },
              ],
              rows: gstRows,
            },
            {
              id: 'top-items-sold',
              title: 'Top Products, Spares & Services Sold',
              reportKey: 'item-sales',
              columns: [
                { key: 'itemName', label: 'Item Name', format: 'text' },
                { key: 'itemType', label: 'Type', format: 'text' },
                { key: 'quantity', label: 'Qty Sold', align: 'right', format: 'number' },
                { key: 'revenue', label: 'Revenue', align: 'right', format: 'currency' },
              ],
              rows: itemRows,
            },
          ],
        };
      }

      case 'service': {
        const [kpiRows, techRows, typeRows, serviceCatRows] = await Promise.all([
          dbConfig.query(
            `SELECT COUNT(*)::int AS total,
                    COUNT(*) FILTER (WHERE csr.status = 'Completed')::int AS completed,
                    COUNT(*) FILTER (WHERE c.is_guest = TRUE OR csr.customer_type = 'Guest')::int AS guest_calls,
                    COUNT(*) FILTER (WHERE (c.is_guest = TRUE OR csr.customer_type = 'Guest') AND csr.status = 'Completed')::int AS guest_completed,
                    COALESCE(SUM(csr.total_charges), 0)::numeric AS worth,
                    COALESCE(SUM(csr.customer_paid_amount), 0)::numeric AS collected
             FROM customer_service_requests csr
             LEFT JOIN customers c ON c.customer_id = csr.customer_id
             WHERE csr.organization_id = $1 AND csr.is_deleted = FALSE AND csr.scheduled_date >= $2 AND csr.scheduled_date <= $3`,
            [organizationId, r.fromIso, r.toIso],
          ) as Promise<Array<Record<string, string | number>>>,
          dbConfig.query(
            `SELECT COALESCE(NULLIF(TRIM(technician_name), ''), 'Unassigned') AS "technicianName",
                    COUNT(*)::int AS calls,
                    COUNT(*) FILTER (WHERE status = 'Completed')::int AS completed,
                    COALESCE(SUM(total_charges), 0)::numeric AS worth
             FROM customer_service_requests
             WHERE organization_id = $1 AND is_deleted = FALSE AND scheduled_date >= $2 AND scheduled_date <= $3
               AND ($4::text IS NULL OR COALESCE(technician_name, '') ILIKE $4)
             GROUP BY "technicianName"
             ORDER BY completed DESC, worth DESC
             LIMIT 25`,
            [organizationId, r.fromIso, r.toIso, r.search],
          ) as Promise<Array<Record<string, SummaryCellValue>>>,
          dbConfig.query(
            `SELECT service_type AS "serviceType",
                    COUNT(*)::int AS calls,
                    COUNT(*) FILTER (WHERE status = 'Completed')::int AS completed,
                    COALESCE(SUM(total_charges), 0)::numeric AS worth
             FROM customer_service_requests
             WHERE organization_id = $1 AND is_deleted = FALSE AND scheduled_date >= $2 AND scheduled_date <= $3
             GROUP BY service_type
             ORDER BY calls DESC`,
            [organizationId, r.fromIso, r.toIso],
          ) as Promise<Array<Record<string, SummaryCellValue>>>,
          dbConfig.query(
            `SELECT
               COALESCE(
                 NULLIF(TRIM(pc.name), ''),
                 NULLIF(TRIM(SUBSTRING(csr.complaint_remarks FROM 'Product Category:\\s*([^\\n\\r|]+)')), ''),
                 'Uncategorized'
               ) AS "productCategory",
               csr.request_number AS "requestNumber",
               COALESCE(NULLIF(TRIM(c.name), ''), 'Customer') AS "customerName",
               CASE WHEN c.is_guest = TRUE OR csr.customer_type = 'Guest' THEN 'Guest' ELSE 'Existing' END AS "customerKind",
               csr.service_type AS "serviceType",
               csr.status,
               csr.scheduled_date AS "scheduledDate",
               COALESCE(csr.total_charges, 0)::numeric AS charges
             FROM customer_service_requests csr
             LEFT JOIN customers c ON c.customer_id = csr.customer_id
             LEFT JOIN customer_products cp ON cp.customer_product_id = csr.customer_product_id
             LEFT JOIN products p ON p.product_id = cp.product_id
             LEFT JOIN product_categories pc ON pc.product_category_id = COALESCE(csr.product_category_id, cp.category_id, p.category_id)
             WHERE csr.organization_id = $1
               AND csr.is_deleted = FALSE
               AND csr.scheduled_date >= $2 AND csr.scheduled_date <= $3
               AND ($4::text IS NULL OR COALESCE(pc.name, 'Uncategorized') ILIKE $4 OR csr.request_number ILIKE $4 OR COALESCE(c.name, '') ILIKE $4)
             ORDER BY "productCategory" ASC, csr.scheduled_date DESC`,
            [organizationId, r.fromIso, r.toIso, r.search],
          ) as Promise<Array<Record<string, SummaryCellValue>>>,
        ]);

        const srvCatMap = new Map<string, Array<Record<string, SummaryCellValue>>>();
        for (const row of serviceCatRows) {
          const cat = String(row.productCategory || 'Uncategorized');
          const list = srvCatMap.get(cat) ?? [];
          list.push(row);
          srvCatMap.set(cat, list);
        }
        const productCategoryServices: SummaryRow[] = Array.from(srvCatMap.entries())
          .map(([productCategory, list]) => ({
            productCategory,
            calls: list.length,
            completed: list.filter((x) => x.status === 'Completed').length,
            guestCalls: list.filter((x) => x.customerKind === 'Guest').length,
            worth: list.reduce((sum, x) => sum + Number(x.charges || 0), 0),
            children: list.slice(0, 100).map((x) => ({
              requestNumber: x.requestNumber,
              customerName: x.customerName,
              customerKind: x.customerKind,
              serviceType: x.serviceType,
              status: x.status,
              scheduledDate: x.scheduledDate,
              charges: x.charges,
            })),
          }))
          .sort((a, b) => Number(b.calls || 0) - Number(a.calls || 0));

        const k = kpiRows[0] ?? {};
        return {
          tabKey: 'service',
          title: 'Service Calls & Technicians Summary',
          subtitle: 'Service SLA completion, coverage breakdown, guest calls, product categories, and technician revenue.',
          kpis: [
            {
              label: 'Total Calls',
              value: Number(k.total || 0),
              format: 'number',
              hint: `Guest: ${Number(k.guest_calls || 0)} (${Number(k.guest_completed || 0)} completed)`,
            },
            { label: 'Completed Calls', value: Number(k.completed || 0), format: 'number' },
            { label: 'Service Worth', value: Number(k.worth || 0), format: 'currency' },
            { label: 'Collected', value: Number(k.collected || 0), format: 'currency' },
          ],
          sections: [
            {
              id: 'product-category-services',
              title: 'Product Category-wise Service Calls',
              description: 'Click a product category to view matching existing and guest service calls.',
              reportKey: 'monthly-services-worth',
              columns: [
                { key: 'productCategory', label: 'Product Category', format: 'text' },
                { key: 'calls', label: 'Total Calls', align: 'right', format: 'number' },
                { key: 'completed', label: 'Completed', align: 'right', format: 'number' },
                { key: 'guestCalls', label: 'Guest Calls', align: 'right', format: 'number' },
                { key: 'worth', label: 'Service Worth', align: 'right', format: 'currency' },
              ],
              childColumns: [
                { key: 'requestNumber', label: 'Request #', format: 'text' },
                { key: 'customerName', label: 'Customer', format: 'text' },
                { key: 'customerKind', label: 'Type', format: 'status' },
                { key: 'serviceType', label: 'Service Type', format: 'status' },
                { key: 'status', label: 'Status', format: 'status' },
                { key: 'scheduledDate', label: 'Date', format: 'date' },
                { key: 'charges', label: 'Charges', align: 'right', format: 'currency' },
              ],
              rows: productCategoryServices,
            },
            {
              id: 'service-type-breakdown',
              title: 'Service Type Breakdown (AMC / Warranty / Paid)',
              reportKey: 'monthly-services-worth',
              columns: [
                { key: 'serviceType', label: 'Service Type', format: 'status' },
                { key: 'calls', label: 'Total Calls', align: 'right', format: 'number' },
                { key: 'completed', label: 'Completed', align: 'right', format: 'number' },
                { key: 'worth', label: 'Service Worth', align: 'right', format: 'currency' },
              ],
              rows: typeRows,
            },
            {
              id: 'technician-productivity',
              title: 'Technician Productivity',
              reportKey: 'technician-performance',
              columns: [
                { key: 'technicianName', label: 'Technician', format: 'text' },
                { key: 'calls', label: 'Assigned', align: 'right', format: 'number' },
                { key: 'completed', label: 'Completed', align: 'right', format: 'number' },
                { key: 'worth', label: 'Service Worth', align: 'right', format: 'currency' },
              ],
              rows: techRows,
            },
          ],
        };
      }

      case 'inventory': {
        const [stockKpi, poKpi, expKpi, lowStockRows, expCatRows, invCatItemRows] = await Promise.all([
          dbConfig.query(
            `SELECT (
               (SELECT COALESCE(SUM(stock * cost), 0) FROM products WHERE organization_id = $1 AND is_active = TRUE) +
               (SELECT COALESCE(SUM(stock * cost), 0) FROM spare_parts WHERE organization_id = $1 AND is_active = TRUE)
             )::numeric AS stock_value`,
            [organizationId],
          ) as Promise<Array<{ stock_value: string }>>,
          dbConfig.query(
            `SELECT COALESCE(SUM(grand_total), 0)::numeric AS purchases
             FROM purchase_orders
             WHERE organization_id = $1 AND is_deleted = FALSE AND status NOT IN ('Draft', 'Cancelled') AND po_date >= $2 AND po_date <= $3`,
            [organizationId, r.fromDate, r.toDate],
          ) as Promise<Array<{ purchases: string }>>,
          dbConfig.query(
            `SELECT COALESCE(SUM(amount), 0)::numeric AS expenses,
                    (SELECT COALESCE(SUM(quantity), 0) FROM stock_adjustments WHERE organization_id = $1 AND adjustment_type = 'DAMAGED' AND created_date >= $4 AND created_date <= $5)::int AS damaged
             FROM expenses
             WHERE organization_id = $1 AND expense_date >= $2 AND expense_date <= $3`,
            [organizationId, r.fromIso, r.toIso, r.fromDate, r.toDate],
          ) as Promise<Array<{ expenses: string; damaged: number }>>,
          dbConfig.query(
            `SELECT name, item_type AS "itemType", stock, reorder_level AS "reorderLevel",
                    (stock * cost)::numeric AS "stockValue"
             FROM (
               SELECT name, 'Product' AS item_type, stock, reorder_level, cost FROM products WHERE organization_id = $1 AND is_active = TRUE
               UNION ALL
               SELECT name, 'Spare Part' AS item_type, stock, reorder_level, cost FROM spare_parts WHERE organization_id = $1 AND is_active = TRUE
             ) s
             WHERE stock <= reorder_level
               AND ($2::text IS NULL OR name ILIKE $2)
             ORDER BY stock ASC
             LIMIT 25`,
            [organizationId, r.search],
          ) as Promise<Array<Record<string, SummaryCellValue>>>,
          dbConfig.query(
            `SELECT expense_category AS category, expense_for AS "expenseFor",
                    COUNT(*)::int AS vouchers, COALESCE(SUM(amount), 0)::numeric AS total
             FROM expenses
             WHERE organization_id = $1 AND expense_date >= $2 AND expense_date <= $3
             GROUP BY expense_category, expense_for
             ORDER BY total DESC
             LIMIT 25`,
            [organizationId, r.fromIso, r.toIso],
          ) as Promise<Array<Record<string, SummaryCellValue>>>,
          dbConfig.query(
            `SELECT
               COALESCE(NULLIF(TRIM(pc.name), ''), 'Uncategorized') AS "productCategory",
               s.name,
               s.sku,
               s.item_type AS "itemType",
               s.stock,
               s.reorder_level AS "reorderLevel",
               (s.stock * s.cost)::numeric AS "stockValue"
             FROM (
               SELECT name, sku, category_id, 'Product' AS item_type, stock, reorder_level, cost
               FROM products
               WHERE organization_id = $1 AND is_active = TRUE
               UNION ALL
               SELECT name, sku, category_id, 'Spare Part' AS item_type, stock, reorder_level, cost
               FROM spare_parts
               WHERE organization_id = $1 AND is_active = TRUE
             ) s
             LEFT JOIN product_categories pc ON pc.product_category_id = s.category_id
             WHERE ($2::text IS NULL OR COALESCE(pc.name, 'Uncategorized') ILIKE $2 OR s.name ILIKE $2 OR COALESCE(s.sku, '') ILIKE $2)
             ORDER BY "productCategory" ASC, s.name ASC`,
            [organizationId, r.search],
          ) as Promise<Array<Record<string, SummaryCellValue>>>,
        ]);

        const stockCatMap = new Map<string, Array<Record<string, SummaryCellValue>>>();
        for (const row of invCatItemRows) {
          const cat = String(row.productCategory || 'Uncategorized');
          const list = stockCatMap.get(cat) ?? [];
          list.push(row);
          stockCatMap.set(cat, list);
        }
        const productCategoryInventory: SummaryRow[] = Array.from(stockCatMap.entries())
          .map(([productCategory, list]) => ({
            productCategory,
            items: list.length,
            products: list.filter((x) => x.itemType === 'Product').length,
            spareParts: list.filter((x) => x.itemType === 'Spare Part').length,
            stockQty: list.reduce((sum, x) => sum + Number(x.stock || 0), 0),
            lowStock: list.filter((x) => Number(x.stock || 0) <= Number(x.reorderLevel || 0)).length,
            stockValue: list.reduce((sum, x) => sum + Number(x.stockValue || 0), 0),
            children: list.slice(0, 100).map((x) => ({
              name: x.name,
              itemType: x.itemType,
              sku: x.sku || '—',
              stock: x.stock,
              reorderLevel: x.reorderLevel,
              stockValue: x.stockValue,
            })),
          }))
          .sort((a, b) => Number(b.stockValue || 0) - Number(a.stockValue || 0));

        return {
          tabKey: 'inventory',
          title: 'Inventory, Purchases & Expenses Summary',
          subtitle: 'Live stock valuation, low-stock alerts, damages, purchases, and expenses.',
          kpis: [
            { label: 'Stock Valuation', value: Number(stockKpi[0]?.stock_value || 0), format: 'currency' },
            { label: 'Purchases Spend', value: Number(poKpi[0]?.purchases || 0), format: 'currency' },
            { label: 'Total Expenses', value: Number(expKpi[0]?.expenses || 0), format: 'currency' },
            { label: 'Damaged Units', value: Number(expKpi[0]?.damaged || 0), format: 'number' },
          ],
          sections: [
            {
              id: 'product-category-inventory',
              title: 'Product Category-wise Inventory',
              description: 'Active products and spare parts grouped by product category.',
              reportKey: 'stock-valuation',
              columns: [
                { key: 'productCategory', label: 'Product Category', format: 'text' },
                { key: 'items', label: 'Items', align: 'right', format: 'number' },
                { key: 'products', label: 'Products', align: 'right', format: 'number' },
                { key: 'spareParts', label: 'Spare Parts', align: 'right', format: 'number' },
                { key: 'stockQty', label: 'Stock Qty', align: 'right', format: 'number' },
                { key: 'lowStock', label: 'Low Stock', align: 'right', format: 'number' },
                { key: 'stockValue', label: 'Stock Value', align: 'right', format: 'currency' },
              ],
              childColumns: [
                { key: 'name', label: 'Item Name', format: 'text' },
                { key: 'itemType', label: 'Type', format: 'text' },
                { key: 'sku', label: 'SKU', format: 'text' },
                { key: 'stock', label: 'Stock Qty', align: 'right', format: 'number' },
                { key: 'reorderLevel', label: 'Reorder Lvl', align: 'right', format: 'number' },
                { key: 'stockValue', label: 'Value', align: 'right', format: 'currency' },
              ],
              rows: productCategoryInventory,
            },
            {
              id: 'low-stock-alerts',
              title: 'Low & Out-of-Stock Items',
              reportKey: 'stock-valuation',
              columns: [
                { key: 'name', label: 'Item Name', format: 'text' },
                { key: 'itemType', label: 'Type', format: 'text' },
                { key: 'stock', label: 'Stock Qty', align: 'right', format: 'number' },
                { key: 'reorderLevel', label: 'Reorder Lvl', align: 'right', format: 'number' },
                { key: 'stockValue', label: 'Value', align: 'right', format: 'currency' },
              ],
              rows: lowStockRows,
            },
            {
              id: 'expense-categories',
              title: 'Expense Category Summary',
              reportKey: 'expense-summary',
              columns: [
                { key: 'category', label: 'Category', format: 'text' },
                { key: 'expenseFor', label: 'For', format: 'status' },
                { key: 'vouchers', label: 'Vouchers', align: 'right', format: 'number' },
                { key: 'total', label: 'Amount', align: 'right', format: 'currency' },
              ],
              rows: expCatRows,
            },
          ],
        };
      }

      case 'crm': {
        const [kpiRows, stageRows, quoteRows] = await Promise.all([
          dbConfig.query(
            `SELECT COUNT(*)::int AS total,
                    COUNT(*) FILTER (WHERE LOWER(COALESCE(ls.name, '')) ~ 'convert|won|complet')::int AS converted,
                    (SELECT COUNT(*)::int FROM quotations q WHERE q.organization_id = $1 AND q.is_deleted = FALSE AND q.quote_date >= $2 AND q.quote_date <= $3) AS quotes,
                    (SELECT COUNT(*)::int FROM referrals ref WHERE ref.organization_id = $1 AND ref.is_deleted = FALSE AND ref.status = 'Active') AS referrals
             FROM leads l
             LEFT JOIN lead_statuses ls ON ls.lead_status_id = l.lead_status_id
             WHERE l.organization_id = $1 AND l.is_deleted = FALSE
               AND l.created_date >= $2 AND l.created_date <= $3`,
            [organizationId, r.fromDate, r.toDate],
          ) as Promise<Array<Record<string, number>>>,
          dbConfig.query(
            `SELECT COALESCE(ls.name, 'New') AS stage, COUNT(*)::int AS count
             FROM leads l
             LEFT JOIN lead_statuses ls ON ls.lead_status_id = l.lead_status_id
             WHERE l.organization_id = $1 AND l.is_deleted = FALSE
               AND l.created_date >= $2 AND l.created_date <= $3
             GROUP BY stage
             ORDER BY count DESC`,
            [organizationId, r.fromDate, r.toDate],
          ) as Promise<Array<Record<string, SummaryCellValue>>>,
          dbConfig.query(
            `SELECT COALESCE(qs.name, 'Open') AS status,
                    COUNT(*)::int AS count,
                    COALESCE(SUM(q.grand_total), 0)::numeric AS value
             FROM quotations q
             LEFT JOIN quotation_statuses qs ON qs.quotation_status_id = q.quotation_status_id
             WHERE q.organization_id = $1 AND q.is_deleted = FALSE
               AND q.quote_date >= $2 AND q.quote_date <= $3
             GROUP BY status
             ORDER BY count DESC`,
            [organizationId, r.fromDate, r.toDate],
          ) as Promise<Array<Record<string, SummaryCellValue>>>,
        ]);

        const k = kpiRows[0] ?? { total: 0, converted: 0, quotes: 0, referrals: 0 };
        return {
          tabKey: 'crm',
          title: 'Leads, Quotations & Referrals Summary',
          subtitle: 'Lead pipeline stages, quotation conversion, and referral partners.',
          kpis: [
            { label: 'Total Leads', value: Number(k.total || 0), format: 'number' },
            { label: 'Converted Leads', value: Number(k.converted || 0), format: 'number' },
            { label: 'Quotations Issued', value: Number(k.quotes || 0), format: 'number' },
            { label: 'Active Referrals', value: Number(k.referrals || 0), format: 'number' },
          ],
          sections: [
            {
              id: 'lead-stages',
              title: 'Leads by Stage',
              reportKey: 'lead-enquiry',
              columns: [
                { key: 'stage', label: 'Stage', format: 'status' },
                { key: 'count', label: 'Leads', align: 'right', format: 'number' },
              ],
              rows: stageRows,
            },
            {
              id: 'quote-stages',
              title: 'Quotations by Status',
              reportKey: 'quotation-pipeline',
              columns: [
                { key: 'status', label: 'Status', format: 'status' },
                { key: 'count', label: 'Quotes', align: 'right', format: 'number' },
                { key: 'value', label: 'Quoted Value', align: 'right', format: 'currency' },
              ],
              rows: quoteRows,
            },
          ],
        };
      }
    }
  }
}
