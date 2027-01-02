import { dbConfig } from '../../config/db';
import { ApiError } from '../../models/api-error';
import { fromPaise, toPaise } from '../../utils/currency';
import { unixSeconds } from '../../utils/unix-time';
import {
  PaymentsLedgerService,
  projectOrgTransactions,
} from '../payments/payments-ledger.service';
import { REPORT_CATALOG, REPORT_CATALOG_MAP } from './reports.catalog';
import {
  ReportCatalogItemDto,
  ReportCellValue,
  ReportColumnDef,
  ReportGranularity,
  ReportKey,
  ReportQueryParams,
  ReportResultDto,
  ReportRow as SchemaReportRow,
  ReportSummaryCard,
} from './reports.schema';

type ReportRow = SchemaReportRow;

const CSV_FORMULA_PREFIX = /^[=+\-@\t\r]/;

export function escapeCsvCell(value: string | number | boolean | null | undefined): string {
  if (value === null || value === undefined) return '';
  let str = String(value);
  if (CSV_FORMULA_PREFIX.test(str)) {
    str = `'${str}`;
  }
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function toIstIsoDate(unixSec: number): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(unixSec * 1000));
}

function buildSearchPattern(search?: string): string | null {
  const trimmed = search?.trim();
  return trimmed ? `%${trimmed}%` : null;
}

export class ReportsService {
  static getCatalog(): ReportCatalogItemDto[] {
    return REPORT_CATALOG;
  }

  static async runReport(
    organizationId: string,
    reportKey: ReportKey,
    query: ReportQueryParams,
  ): Promise<ReportResultDto> {
    const meta = REPORT_CATALOG_MAP.get(reportKey);
    if (!meta) {
      throw new ApiError('Reports.notFound', `Unknown report key: ${reportKey}`);
    }

    const nowSec = unixSeconds();
    const toDate = query.toDate && query.toDate > 0 ? query.toDate : nowSec;
    const fromDate =
      query.fromDate !== undefined && query.fromDate >= 0
        ? query.fromDate
        : Math.max(0, toDate - 30 * 86400 + 1);

    const search = buildSearchPattern(query.search);
    const status = query.status && query.status !== 'all' ? query.status : null;
    const granularity: ReportGranularity =
      query.granularity || meta.defaultGranularity || 'detail';
    const segment = query.segment && query.segment !== 'all' ? query.segment : null;
    const itemName = query.itemName && query.itemName !== 'all' ? query.itemName.trim() : null;
    const customerType =
      query.customerType && query.customerType !== 'all' ? query.customerType.trim() : null;
    const paidTo = query.paidTo && query.paidTo !== 'all' ? query.paidTo.trim() : null;
    const page = Math.max(1, query.page || 1);
    const limit = Math.min(200, Math.max(1, query.limit || 25));
    const offset = (page - 1) * limit;

    const { rows, totalElements, summary, columns, childColumns, filterOptions } =
      await this.executeReportQuery(organizationId, reportKey, {
        fromDate,
        toDate,
        search,
        status,
        granularity,
        segment,
        itemName,
        customerType,
        paidTo,
        limit,
        offset,
      });

    return {
      reportKey,
      title: meta.title,
      description: meta.description,
      category: meta.category,
      generatedAt: nowSec,
      summary,
      columns: columns ?? meta.columns,
      ...(childColumns ? { childColumns } : {}),
      ...(filterOptions ? { filterOptions } : {}),
      rows,
      totalElements,
      totalPages: Math.max(1, Math.ceil(totalElements / limit)),
      page,
      limit,
    };
  }

  static async exportCsv(
    organizationId: string,
    reportKey: ReportKey,
    query: Omit<ReportQueryParams, 'page' | 'limit'>,
  ): Promise<{ filename: string; csv: string }> {
    const result = await this.runReport(organizationId, reportKey, {
      ...query,
      page: 1,
      limit: 5000,
    });

    const formatCell = (col: ReportColumnDef, raw: ReportCellValue | undefined) => {
      if (col.format === 'date' && typeof raw === 'number' && raw > 0) {
        return escapeCsvCell(toIstIsoDate(raw));
      }
      return escapeCsvCell(Array.isArray(raw) ? '' : raw);
    };

    if (result.childColumns && result.childColumns.length > 0) {
      const childCols = result.childColumns;
      const allCols = [...result.columns, ...childCols];
      const header = allCols.map((c) => escapeCsvCell(c.label)).join(',');
      const body: string[] = [];
      for (const row of result.rows) {
        const parentCells = result.columns.map((c) =>
          formatCell(c, row[c.key] as ReportCellValue),
        );
        const children = Array.isArray(row.children) ? row.children : [];
        if (children.length === 0) {
          body.push([...parentCells, ...childCols.map(() => '')].join(','));
        } else {
          for (const child of children) {
            const childCells = childCols.map((cc) => formatCell(cc, child[cc.key]));
            body.push([...parentCells, ...childCells].join(','));
          }
        }
      }
      const csv = [header, ...body].join('\r\n');
      const filename = `${reportKey}-${toIstIsoDate(unixSeconds())}.csv`;
      return { filename, csv };
    }

    const header = result.columns.map((c) => escapeCsvCell(c.label)).join(',');
    const body = result.rows.map((row) =>
      result.columns.map((c) => formatCell(c, row[c.key] as ReportCellValue)).join(','),
    );

    const csv = [header, ...body].join('\r\n');
    const filename = `${reportKey}-${toIstIsoDate(unixSeconds())}.csv`;
    return { filename, csv };
  }

  private static async executeReportQuery(
    organizationId: string,
    reportKey: ReportKey,
    p: {
      fromDate: number;
      toDate: number;
      search: string | null;
      status: string | null;
      granularity: ReportGranularity;
      segment: string | null;
      itemName: string | null;
      customerType: string | null;
      paidTo: string | null;
      limit: number;
      offset: number;
    },
  ): Promise<{
    rows: ReportRow[];
    totalElements: number;
    summary: ReportSummaryCard[];
    columns?: ReportColumnDef[];
    childColumns?: ReportColumnDef[];
    filterOptions?: { itemNames?: string[]; paidToOptions?: string[] };
  }> {
    switch (reportKey) {
      case 'sales-register': {
        const invJoin = `LEFT JOIN LATERAL (
          SELECT inv.amount_paid
          FROM invoices inv
          WHERE inv.organization_id = so.organization_id
            AND inv.is_deleted = FALSE
            AND ((inv.source_type = 'sales_order' AND inv.source_id = so.sales_order_id::text) OR inv.invoice_number = so.code)
          ORDER BY (inv.source_type = 'sales_order' AND inv.source_id = so.sales_order_id::text) DESC,
                   inv.updated_date DESC
          LIMIT 1
        ) inv ON TRUE`;
        const paidExpr = `GREATEST(so.amount_paid, COALESCE(inv.amount_paid, 0))`;
        const dueExpr = `GREATEST(0, so.grand_total - ${paidExpr})`;
        const displayStatusExpr = `CASE WHEN ${dueExpr} > 0 THEN 'Due' ELSE 'Completed' END`;
        const salesUnionSql = `
          SELECT so.code,
                 so.order_date AS "orderDate",
                 so.created_date AS "createdDate",
                 so.customer_name AS "customerName",
                 COALESCE(so.customer_phone, '—') AS "customerPhone",
                 so.taxable_amount::numeric AS "taxableAmount",
                 so.tax_amount::numeric AS "taxAmount",
                 so.grand_total::numeric AS "grandTotal",
                 ${paidExpr}::numeric AS "amountPaid",
                 ${dueExpr}::numeric AS "balanceDue",
                 ${displayStatusExpr} AS status
          FROM sales_orders so
          ${invJoin}
          WHERE so.organization_id = $1 AND so.is_deleted = FALSE AND so.status <> 'Draft'
            AND so.order_date >= $2 AND so.order_date <= $3
          UNION ALL
          SELECT inv.invoice_number AS code,
                 inv.invoice_date AS "orderDate",
                 inv.created_date AS "createdDate",
                 inv.customer_name AS "customerName",
                 COALESCE(NULLIF(inv.customer_phone, ''), '—') AS "customerPhone",
                 inv.subtotal::numeric AS "taxableAmount",
                 inv.tax_amount::numeric AS "taxAmount",
                 inv.grand_total::numeric AS "grandTotal",
                 inv.amount_paid::numeric AS "amountPaid",
                 inv.balance_due::numeric AS "balanceDue",
                 CASE WHEN inv.balance_due > 0 THEN 'Due' ELSE 'Completed' END AS status
          FROM invoices inv
          WHERE inv.organization_id = $1
            AND inv.is_deleted = FALSE
            AND inv.source_type = 'legacy_import'
            AND inv.invoice_date >= $2 AND inv.invoice_date <= $3
        `;
        const where = `($4::text IS NULL OR s.code ILIKE $4 OR s."customerName" ILIKE $4 OR s."customerPhone" ILIKE $4)
          AND ($5::text IS NULL OR s.status = $5)`;
        const params = [organizationId, p.fromDate, p.toDate, p.search, p.status];

        if (p.granularity === 'month') {
          const [rawRows, agg] = await Promise.all([
            dbConfig.query(
              `SELECT TO_CHAR(TO_TIMESTAMP(s."orderDate") AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM') AS month,
                      s.code, s."orderDate", s."customerName", s."customerPhone",
                      s."taxableAmount", s."taxAmount", s."grandTotal",
                      s."amountPaid", s."balanceDue", s.status
               FROM (${salesUnionSql}) s
               WHERE ${where}
               ORDER BY month DESC, s."orderDate" DESC, s."createdDate" DESC`,
              params,
            ) as Promise<Array<Record<string, ReportCellValue>>>,
            dbConfig.query(
              `SELECT COUNT(*)::int AS total,
                      COALESCE(SUM(s."grandTotal"),0)::numeric AS "totalInvoiced",
                      COALESCE(SUM(s."amountPaid"),0)::numeric AS "totalPaid",
                      COALESCE(SUM(s."balanceDue"),0)::numeric AS "totalDue"
               FROM (${salesUnionSql}) s
               WHERE ${where}`,
              params,
            ) as Promise<Array<Record<string, number | string>>>,
          ]);

          const monthMap = new Map<
            string,
            {
              month: string;
              invoicesCount: number;
              taxableAmount: number;
              taxAmount: number;
              grandTotal: number;
              amountPaid: number;
              balanceDue: number;
              children: Array<Record<string, ReportCellValue>>;
            }
          >();

          for (const r of rawRows) {
            const m = String(r.month || '');
            const entry = monthMap.get(m) ?? {
              month: m,
              invoicesCount: 0,
              taxableAmount: 0,
              taxAmount: 0,
              grandTotal: 0,
              amountPaid: 0,
              balanceDue: 0,
              children: [],
            };
            entry.invoicesCount += 1;
            entry.taxableAmount += Number(r.taxableAmount || 0);
            entry.taxAmount += Number(r.taxAmount || 0);
            entry.grandTotal += Number(r.grandTotal || 0);
            entry.amountPaid += Number(r.amountPaid || 0);
            entry.balanceDue += Math.max(0, Number(r.balanceDue || 0));
            entry.children.push({
              code: r.code ?? '—',
              orderDate: r.orderDate ?? null,
              customerName: r.customerName ?? 'Customer',
              customerPhone: r.customerPhone ?? '—',
              taxableAmount: Number(r.taxableAmount || 0),
              taxAmount: Number(r.taxAmount || 0),
              grandTotal: Number(r.grandTotal || 0),
              amountPaid: Number(r.amountPaid || 0),
              balanceDue: Number(r.balanceDue || 0),
              status: r.status ?? 'Draft',
            });
            monthMap.set(m, entry);
          }

          const allMonthRows: ReportRow[] = Array.from(monthMap.values());
          const a = agg[0] ?? {};
          return {
            rows: allMonthRows.slice(p.offset, p.offset + p.limit),
            totalElements: allMonthRows.length,
            summary: [
              { label: 'Months', value: allMonthRows.length, format: 'number' },
              { label: 'Invoices', value: Number(a.total || 0), format: 'number' },
              { label: 'Total Invoiced', value: Number(a.totalInvoiced || 0), format: 'currency' },
              { label: 'Total Collected', value: Number(a.totalPaid || 0), format: 'currency' },
            ],
            columns: [
              { key: 'month', label: 'Month', format: 'text' },
              { key: 'invoicesCount', label: 'Invoices', align: 'right', format: 'number' },
              { key: 'taxableAmount', label: 'Taxable', align: 'right', format: 'currency' },
              { key: 'taxAmount', label: 'GST', align: 'right', format: 'currency' },
              { key: 'grandTotal', label: 'Grand Total', align: 'right', format: 'currency' },
              { key: 'amountPaid', label: 'Paid', align: 'right', format: 'currency' },
              { key: 'balanceDue', label: 'Balance Due', align: 'right', format: 'currency' },
            ],
            childColumns: [
              { key: 'code', label: 'Invoice #', format: 'text' },
              { key: 'orderDate', label: 'Date', format: 'date' },
              { key: 'customerName', label: 'Customer', format: 'text' },
              { key: 'customerPhone', label: 'Phone', format: 'text' },
              { key: 'grandTotal', label: 'Grand Total', align: 'right', format: 'currency' },
              { key: 'amountPaid', label: 'Paid', align: 'right', format: 'currency' },
              { key: 'balanceDue', label: 'Balance Due', align: 'right', format: 'currency' },
              { key: 'status', label: 'Status', format: 'status' },
            ],
          };
        }

        const [rows, agg] = await Promise.all([
          dbConfig.query(
            `SELECT s.code, s."orderDate", s."customerName", s."customerPhone",
                    s."taxableAmount", s."taxAmount", s."grandTotal",
                    s."amountPaid", s."balanceDue", s.status
             FROM (${salesUnionSql}) s
             WHERE ${where}
             ORDER BY s."orderDate" DESC, s."createdDate" DESC
             LIMIT $6 OFFSET $7`,
            [...params, p.limit, p.offset],
          ) as Promise<ReportRow[]>,
          dbConfig.query(
            `SELECT COUNT(*)::int AS total,
                    COALESCE(SUM(s."grandTotal"),0)::numeric AS "totalInvoiced",
                    COALESCE(SUM(s."amountPaid"),0)::numeric AS "totalPaid",
                    COALESCE(SUM(s."balanceDue"),0)::numeric AS "totalDue"
             FROM (${salesUnionSql}) s
             WHERE ${where}`,
            params,
          ) as Promise<Array<Record<string, number | string>>>,
        ]);
        const a = agg[0] ?? {};
        return {
          rows,
          totalElements: Number(a.total || 0),
          summary: [
            { label: 'Invoices', value: Number(a.total || 0), format: 'number' },
            { label: 'Total Invoiced', value: Number(a.totalInvoiced || 0), format: 'currency' },
            { label: 'Total Collected', value: Number(a.totalPaid || 0), format: 'currency' },
            { label: 'Total Due', value: Number(a.totalDue || 0), format: 'currency' },
          ],
        };
      }

      case 'item-sales': {
        const itemTypeFilter =
          p.segment === 'Products'
            ? 'product'
            : p.segment === 'Spare Parts'
              ? 'spare_part'
              : p.segment === 'Services'
                ? 'service'
                : null;

        const baseWhere = `soi.organization_id = $1 AND so.is_deleted = FALSE AND so.status <> 'Draft'
          AND so.order_date >= $2 AND so.order_date <= $3
          AND ($4::text IS NULL OR soi.item_type = $4)`;

        const [itemOptionsRows, rawRows] = await Promise.all([
          dbConfig.query(
            `SELECT DISTINCT soi.item_name AS "itemName"
             FROM sales_order_items soi
             INNER JOIN sales_orders so ON so.sales_order_id = soi.sales_order_id
             WHERE ${baseWhere}
             ORDER BY soi.item_name ASC`,
            [organizationId, p.fromDate, p.toDate, itemTypeFilter],
          ) as Promise<Array<{ itemName: string }>>,
          dbConfig.query(
            `SELECT soi.item_name AS "itemName",
                    CASE soi.item_type
                      WHEN 'product' THEN 'Product'
                      WHEN 'spare_part' THEN 'Spare Part'
                      WHEN 'service' THEN 'Service'
                      ELSE INITCAP(REPLACE(soi.item_type, '_', ' '))
                    END AS "itemType",
                    COALESCE(NULLIF(soi.sku, ''), '—') AS sku,
                    so.sales_order_id AS "salesOrderId",
                    so.code AS "orderCode",
                    so.order_date AS "orderDate",
                    so.customer_name AS "customerName",
                    COALESCE(NULLIF(so.customer_phone, ''), '—') AS "customerPhone",
                    soi.quantity::numeric AS quantity,
                    soi.taxable_amount::numeric AS "taxableAmount",
                    soi.tax_amount::numeric AS "taxAmount",
                    soi.line_total::numeric AS revenue,
                    so.status AS status
             FROM sales_order_items soi
             INNER JOIN sales_orders so ON so.sales_order_id = soi.sales_order_id
             WHERE ${baseWhere}
               AND ($5::text IS NULL OR soi.item_name ILIKE $5 OR COALESCE(soi.sku,'') ILIKE $5 OR so.code ILIKE $5 OR so.customer_name ILIKE $5)
               AND ($6::text IS NULL OR soi.item_name = $6)
             ORDER BY so.order_date DESC, so.code DESC`,
            [organizationId, p.fromDate, p.toDate, itemTypeFilter, p.search, p.itemName],
          ) as Promise<Array<Record<string, ReportCellValue>>>,
        ]);

        const grouped = new Map<
          string,
          {
            itemName: string;
            itemType: string;
            sku: string;
            orderIds: Set<string>;
            quantity: number;
            taxableAmount: number;
            taxAmount: number;
            revenue: number;
            children: Array<Record<string, ReportCellValue>>;
          }
        >();

        let totalQty = 0;
        let totalRevenue = 0;

        for (const r of rawRows) {
          const itemName = String(r.itemName || 'Item');
          const itemType = String(r.itemType || 'Product');
          const sku = String(r.sku || '—');
          const key = `${itemName}::${itemType}`;
          const qty = Number(r.quantity || 0);
          const taxable = Number(r.taxableAmount || 0);
          const tax = Number(r.taxAmount || 0);
          const rev = Number(r.revenue || 0);
          totalQty += qty;
          totalRevenue += rev;

          const entry = grouped.get(key) ?? {
            itemName,
            itemType,
            sku,
            orderIds: new Set<string>(),
            quantity: 0,
            taxableAmount: 0,
            taxAmount: 0,
            revenue: 0,
            children: [],
          };
          if (entry.sku === '—' && sku !== '—') {
            entry.sku = sku;
          }
          if (r.salesOrderId) {
            entry.orderIds.add(String(r.salesOrderId));
          }
          entry.quantity += qty;
          entry.taxableAmount += taxable;
          entry.taxAmount += tax;
          entry.revenue += rev;
          entry.children.push({
            orderCode: r.orderCode ?? '—',
            orderDate: r.orderDate ?? null,
            customerName: r.customerName ?? 'Customer',
            customerPhone: r.customerPhone ?? '—',
            quantity: qty,
            revenue: rev,
            status: r.status ?? 'Completed',
          });
          grouped.set(key, entry);
        }

        const allItemRows: ReportRow[] = Array.from(grouped.values())
          .sort((a, b) => b.revenue - a.revenue)
          .map((g) => ({
            itemName: g.itemName,
            itemType: g.itemType,
            sku: g.sku,
            ordersCount: g.orderIds.size,
            quantity: g.quantity,
            taxableAmount: g.taxableAmount,
            taxAmount: g.taxAmount,
            revenue: g.revenue,
            children: g.children,
          }));

        return {
          rows: allItemRows.slice(p.offset, p.offset + p.limit),
          totalElements: allItemRows.length,
          summary: [
            { label: 'Unique Items', value: allItemRows.length, format: 'number' },
            { label: 'Total Qty Sold', value: totalQty, format: 'number' },
            { label: 'Total Item Revenue', value: totalRevenue, format: 'currency' },
          ],
          filterOptions: {
            itemNames: itemOptionsRows.map((row) => row.itemName).filter(Boolean),
          },
          childColumns: [
            { key: 'orderCode', label: 'Order / Invoice #', format: 'text' },
            { key: 'orderDate', label: 'Order Date', format: 'date' },
            { key: 'customerName', label: 'Customer', format: 'text' },
            { key: 'customerPhone', label: 'Phone', format: 'text' },
            { key: 'quantity', label: 'Qty Sold', align: 'right', format: 'number' },
            { key: 'revenue', label: 'Amount', align: 'right', format: 'currency' },
            { key: 'status', label: 'Status', format: 'status' },
          ],
        };
      }

      case 'quotation-pipeline': {
        const where = `q.organization_id = $1 AND q.is_deleted = FALSE
          AND q.quote_date >= $2 AND q.quote_date <= $3
          AND ($4::text IS NULL OR q.code ILIKE $4 OR q.customer_name ILIKE $4 OR q.customer_phone ILIKE $4)
          AND ($5::text IS NULL OR COALESCE(qs.name,'') ILIKE $5)`;
        const params = [organizationId, p.fromDate, p.toDate, p.search, p.status];

        if (p.granularity === 'month') {
          const rawRows = (await dbConfig.query(
            `SELECT TO_CHAR(TO_TIMESTAMP(q.quote_date) AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM') AS month,
                    q.code, q.quote_date AS "quoteDate", q.valid_until AS "validUntil",
                    q.customer_name AS "customerName", q.customer_phone AS "customerPhone",
                    q.grand_total::numeric AS "grandTotal", COALESCE(qs.name,'Open') AS status
             FROM quotations q
             LEFT JOIN quotation_statuses qs ON qs.quotation_status_id = q.quotation_status_id
             WHERE ${where}
             ORDER BY q.quote_date DESC`,
            params,
          )) as Array<Record<string, ReportCellValue>>;

          const grouped = new Map<
            string,
            {
              month: string;
              quotesCount: number;
              acceptedCount: number;
              pendingCount: number;
              rejectedCount: number;
              totalValue: number;
              children: Array<Record<string, ReportCellValue>>;
            }
          >();

          let totalValue = 0;
          for (const r of rawRows) {
            const month = String(r.month || 'Unknown');
            const val = Number(r.grandTotal || 0);
            const st = String(r.status || 'Open').toLowerCase();
            totalValue += val;

            const entry = grouped.get(month) ?? {
              month,
              quotesCount: 0,
              acceptedCount: 0,
              pendingCount: 0,
              rejectedCount: 0,
              totalValue: 0,
              children: [],
            };
            entry.quotesCount += 1;
            if (st.includes('accept') || st.includes('approv') || st.includes('convert')) {
              entry.acceptedCount += 1;
            } else if (st.includes('reject') || st.includes('expir') || st.includes('cancel')) {
              entry.rejectedCount += 1;
            } else {
              entry.pendingCount += 1;
            }
            entry.totalValue += val;
            entry.children.push({
              code: r.code ?? '—',
              quoteDate: r.quoteDate ?? null,
              validUntil: r.validUntil ?? null,
              customerName: r.customerName ?? 'Customer',
              customerPhone: r.customerPhone ?? '—',
              grandTotal: val,
              status: r.status ?? 'Open',
            });
            grouped.set(month, entry);
          }

          const monthRows: ReportRow[] = Array.from(grouped.values()).sort((a, b) =>
            b.month.localeCompare(a.month),
          );

          return {
            rows: monthRows.slice(p.offset, p.offset + p.limit),
            totalElements: monthRows.length,
            summary: [
              { label: 'Months', value: monthRows.length, format: 'number' },
              { label: 'Quotations', value: rawRows.length, format: 'number' },
              { label: 'Total Quoted Value', value: totalValue, format: 'currency' },
            ],
            columns: [
              { key: 'month', label: 'Month', format: 'text' },
              { key: 'quotesCount', label: 'Quotations Sent', align: 'right', format: 'number' },
              { key: 'acceptedCount', label: 'Accepted', align: 'right', format: 'number' },
              { key: 'pendingCount', label: 'Open / Sent', align: 'right', format: 'number' },
              { key: 'rejectedCount', label: 'Rejected / Expired', align: 'right', format: 'number' },
              { key: 'totalValue', label: 'Quoted Value', align: 'right', format: 'currency' },
            ],
            childColumns: [
              { key: 'code', label: 'Quote #', format: 'text' },
              { key: 'quoteDate', label: 'Quote Date', format: 'date' },
              { key: 'validUntil', label: 'Valid Until', format: 'date' },
              { key: 'customerName', label: 'Customer', format: 'text' },
              { key: 'customerPhone', label: 'Phone', format: 'text' },
              { key: 'grandTotal', label: 'Quoted Value', align: 'right', format: 'currency' },
              { key: 'status', label: 'Status', format: 'status' },
            ],
          };
        }

        const [rows, agg] = await Promise.all([
          dbConfig.query(
            `SELECT q.code, q.quote_date AS "quoteDate", q.valid_until AS "validUntil",
                    q.customer_name AS "customerName", q.customer_phone AS "customerPhone",
                    q.grand_total::numeric AS "grandTotal", COALESCE(qs.name,'Open') AS status
             FROM quotations q
             LEFT JOIN quotation_statuses qs ON qs.quotation_status_id = q.quotation_status_id
             WHERE ${where}
             ORDER BY q.quote_date DESC
             LIMIT $6 OFFSET $7`,
            [...params, p.limit, p.offset],
          ) as Promise<ReportRow[]>,
          dbConfig.query(
            `SELECT COUNT(*)::int AS total,
                    COALESCE(SUM(q.grand_total),0)::numeric AS "totalValue"
             FROM quotations q
             LEFT JOIN quotation_statuses qs ON qs.quotation_status_id = q.quotation_status_id
             WHERE ${where}`,
            params,
          ) as Promise<Array<Record<string, number | string>>>,
        ]);
        const a = agg[0] ?? {};
        return {
          rows,
          totalElements: Number(a.total || 0),
          summary: [
            { label: 'Quotations', value: Number(a.total || 0), format: 'number' },
            { label: 'Total Quoted Value', value: Number(a.totalValue || 0), format: 'currency' },
          ],
        };
      }

      case 'lead-enquiry': {
        const where = `l.organization_id = $1 AND l.is_deleted = FALSE
          AND l.created_date >= $2 AND l.created_date <= $3
          AND ($4::text IS NULL OR l.code ILIKE $4 OR l.customer_name ILIKE $4 OR l.phone ILIKE $4)`;
        const params = [organizationId, p.fromDate, p.toDate, p.search];

        if (p.granularity === 'month') {
          const rawRows = (await dbConfig.query(
            `SELECT TO_CHAR(TO_TIMESTAMP(l.created_date) AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM') AS month,
                    l.code, l.created_date AS "createdDate", l.customer_name AS "customerName",
                    l.phone, COALESCE(src.name,'—') AS "sourceName", COALESCE(ls.name,'New') AS status
             FROM leads l
             LEFT JOIN lead_sources src ON src.lead_source_id = l.lead_source_id
             LEFT JOIN lead_statuses ls ON ls.lead_status_id = l.lead_status_id
             WHERE ${where}
             ORDER BY l.created_date DESC`,
            params,
          )) as Array<Record<string, ReportCellValue>>;

          const grouped = new Map<
            string,
            {
              month: string;
              leadsCount: number;
              convertedCount: number;
              openCount: number;
              children: Array<Record<string, ReportCellValue>>;
            }
          >();

          for (const r of rawRows) {
            const month = String(r.month || 'Unknown');
            const st = String(r.status || 'New').toLowerCase();
            const entry = grouped.get(month) ?? {
              month,
              leadsCount: 0,
              convertedCount: 0,
              openCount: 0,
              children: [],
            };
            entry.leadsCount += 1;
            if (st.includes('convert') || st.includes('won') || st.includes('complet')) {
              entry.convertedCount += 1;
            } else if (!st.includes('lost') && !st.includes('cancel') && !st.includes('reject')) {
              entry.openCount += 1;
            }
            entry.children.push({
              code: r.code ?? '—',
              createdDate: r.createdDate ?? null,
              customerName: r.customerName ?? 'Customer',
              phone: r.phone ?? '—',
              sourceName: r.sourceName ?? '—',
              status: r.status ?? 'New',
            });
            grouped.set(month, entry);
          }

          const monthRows: ReportRow[] = Array.from(grouped.values()).sort((a, b) =>
            b.month.localeCompare(a.month),
          );

          return {
            rows: monthRows.slice(p.offset, p.offset + p.limit),
            totalElements: monthRows.length,
            summary: [
              { label: 'Months', value: monthRows.length, format: 'number' },
              { label: 'Total Leads', value: rawRows.length, format: 'number' },
            ],
            columns: [
              { key: 'month', label: 'Month', format: 'text' },
              { key: 'leadsCount', label: 'Total Leads', align: 'right', format: 'number' },
              { key: 'convertedCount', label: 'Converted / Won', align: 'right', format: 'number' },
              { key: 'openCount', label: 'Open / Active', align: 'right', format: 'number' },
            ],
            childColumns: [
              { key: 'code', label: 'Lead #', format: 'text' },
              { key: 'createdDate', label: 'Created', format: 'date' },
              { key: 'customerName', label: 'Customer', format: 'text' },
              { key: 'phone', label: 'Phone', format: 'text' },
              { key: 'sourceName', label: 'Source', format: 'text' },
              { key: 'status', label: 'Stage', format: 'status' },
            ],
          };
        }

        const [rows, agg] = await Promise.all([
          dbConfig.query(
            `SELECT l.code, l.created_date AS "createdDate", l.customer_name AS "customerName",
                    l.phone, COALESCE(src.name,'—') AS "sourceName", COALESCE(ls.name,'New') AS status
             FROM leads l
             LEFT JOIN lead_sources src ON src.lead_source_id = l.lead_source_id
             LEFT JOIN lead_statuses ls ON ls.lead_status_id = l.lead_status_id
             WHERE ${where}
             ORDER BY l.created_date DESC
             LIMIT $5 OFFSET $6`,
            [...params, p.limit, p.offset],
          ) as Promise<ReportRow[]>,
          dbConfig.query(`SELECT COUNT(*)::int AS total FROM leads l WHERE ${where}`, params) as Promise<Array<{ total: number }>>,
        ]);
        const total = Number(agg[0]?.total || 0);
        return {
          rows,
          totalElements: total,
          summary: [{ label: 'Total Leads', value: total, format: 'number' }],
        };
      }

      case 'gst-filing': {
        const segExpr = `CASE WHEN COALESCE(TRIM(so.customer_gstin), '') <> '' THEN 'B2B' ELSE 'B2C' END`;
        const where = `so.organization_id = $1 AND so.is_deleted = FALSE AND so.status <> 'Draft' AND so.tax_amount > 0
          AND so.order_date >= $2 AND so.order_date <= $3
          AND ($4::text IS NULL OR so.code ILIKE $4 OR so.customer_name ILIKE $4 OR COALESCE(so.customer_gstin,'') ILIKE $4)
          AND ($5::text IS NULL OR ${segExpr} = $5)`;
        const params = [organizationId, p.fromDate, p.toDate, p.search, p.segment];
        const [rows, agg] = await Promise.all([
          dbConfig.query(
            `SELECT so.code, so.order_date AS "orderDate", ${segExpr} AS segment,
                    so.customer_name AS "customerName",
                    COALESCE(NULLIF(TRIM(so.customer_gstin), ''), 'Unregistered') AS "customerGstin",
                    so.taxable_amount::numeric AS "taxableAmount", so.cgst_amount::numeric AS "cgstAmount",
                    so.sgst_amount::numeric AS "sgstAmount", so.igst_amount::numeric AS "igstAmount",
                    so.tax_amount::numeric AS "taxAmount", so.grand_total::numeric AS "grandTotal"
             FROM sales_orders so WHERE ${where}
             ORDER BY so.order_date DESC
             LIMIT $6 OFFSET $7`,
            [...params, p.limit, p.offset],
          ) as Promise<ReportRow[]>,
          dbConfig.query(
            `SELECT COUNT(*)::int AS total,
                    COALESCE(SUM(so.taxable_amount),0)::numeric AS "totalTaxable",
                    COALESCE(SUM(so.tax_amount),0)::numeric AS "totalTax",
                    COALESCE(SUM(so.grand_total),0)::numeric AS "totalGross"
             FROM sales_orders so WHERE ${where}`,
            params,
          ) as Promise<Array<Record<string, number | string>>>,
        ]);
        const a = agg[0] ?? {};
        return {
          rows,
          totalElements: Number(a.total || 0),
          summary: [
            { label: 'Taxable Value', value: Number(a.totalTaxable || 0), format: 'currency' },
            { label: 'Total GST', value: Number(a.totalTax || 0), format: 'currency' },
            { label: 'Gross Invoiced', value: Number(a.totalGross || 0), format: 'currency' },
          ],
        };
      }

      case 'payments-collection': {
        const fromIso = toIstIsoDate(p.fromDate);
        const toIso = toIstIsoDate(p.toDate);
        const ds = await PaymentsLedgerService.loadOrgDataset(organizationId, {
          fromDate: fromIso,
          toDate: toIso,
          tzOffsetMinutes: 330,
        });
        const { transactions } = projectOrgTransactions(ds, 330);
        const q = p.search ? p.search.replace(/%/g, '').toLowerCase() : '';
        const invByNum = new Map(ds.invoices.map((i) => [i.invoiceNumber, i]));
        const invById = new Map(ds.invoices.map((i) => [i.invoiceId, i]));

        const flat = transactions
          .filter((tx) => tx.isRealized && tx.direction === 'Credit')
          .map((tx) => {
            const inv =
              (tx.documentId ? invById.get(tx.documentId) : undefined) ||
              (tx.documentNumber ? invByNum.get(tx.documentNumber) : undefined);
            const advApplied = Number(inv?.advanceAppliedAmount || 0);
            const remDue = Math.max(0, Number(tx.remainingDue ?? inv?.balanceDue ?? 0));
            const clearanceStatus = tx.isDueCleared || remDue <= 0 ? 'Cleared' : 'Partial';
            return {
              paymentDate: tx.transactionDate,
              receiptNumber: tx.receiptNumber || tx.code || '—',
              invoiceCode: tx.documentNumber || '—',
              customerName: tx.partyName || 'Customer',
              paymentMode: tx.paymentMode || 'Cash',
              referenceNo: tx.referenceNo || '—',
              amount: Number(tx.amount || 0),
              advanceApplied: advApplied,
              remainingDue: remDue,
              clearanceStatus,
              dateKey: tx.dateKey,
              month: tx.dateKey.slice(0, 7),
            };
          })
          .filter((r) => {
            if (p.segment === 'Cleared' && r.clearanceStatus !== 'Cleared') return false;
            if (p.segment === 'Partial' && r.clearanceStatus !== 'Partial') return false;
            if (!q) return true;
            return (
              String(r.invoiceCode).toLowerCase().includes(q) ||
              String(r.customerName).toLowerCase().includes(q) ||
              String(r.receiptNumber).toLowerCase().includes(q) ||
              String(r.referenceNo).toLowerCase().includes(q)
            );
          })
          .sort((a, b) => Number(b.paymentDate) - Number(a.paymentDate));

        const totalPaidPaise = flat.reduce((s, r) => s + toPaise(r.amount), 0);
        const totalAdvPaise = flat.reduce((s, r) => s + toPaise(r.advanceApplied), 0);
        const clearedCount = flat.filter((r) => r.clearanceStatus === 'Cleared').length;

        if (p.granularity === 'day' || p.granularity === 'month') {
          const isDay = p.granularity === 'day';
          const bucketMap = new Map<
            string,
            { period: string; paymentsCount: number; totalCollectedPaise: number; totalAdvPaise: number; children: Array<Record<string, ReportCellValue>> }
          >();
          for (const r of flat) {
            const key = isDay ? r.dateKey : r.month;
            const entry = bucketMap.get(key) ?? {
              period: key,
              paymentsCount: 0,
              totalCollectedPaise: 0,
              totalAdvPaise: 0,
              children: [],
            };
            entry.paymentsCount += 1;
            entry.totalCollectedPaise += toPaise(r.amount);
            entry.totalAdvPaise += toPaise(r.advanceApplied);
            entry.children.push({
              paymentDate: r.paymentDate,
              receiptNumber: r.receiptNumber,
              invoiceCode: r.invoiceCode,
              customerName: r.customerName,
              paymentMode: r.paymentMode,
              referenceNo: r.referenceNo,
              amount: r.amount,
              advanceApplied: r.advanceApplied,
              remainingDue: r.remainingDue,
              clearanceStatus: r.clearanceStatus,
            });
            bucketMap.set(key, entry);
          }
          const groupedRows: ReportRow[] = Array.from(bucketMap.values())
            .sort((a, b) => b.period.localeCompare(a.period))
            .map((g) => ({
              period: g.period,
              paymentsCount: g.paymentsCount,
              totalCollected: fromPaise(g.totalCollectedPaise),
              totalAdvanceApplied: fromPaise(g.totalAdvPaise),
              children: g.children,
            }));

          return {
            rows: groupedRows.slice(p.offset, p.offset + p.limit),
            totalElements: groupedRows.length,
            summary: [
              { label: isDay ? 'Days' : 'Months', value: groupedRows.length, format: 'number' },
              { label: 'Payments', value: flat.length, format: 'number' },
              { label: 'Cleared', value: clearedCount, format: 'number' },
              { label: 'Total Collected', value: fromPaise(totalPaidPaise), format: 'currency' },
              { label: 'Advance Applied', value: fromPaise(totalAdvPaise), format: 'currency' },
            ],
            columns: [
              { key: 'period', label: isDay ? 'Date' : 'Month', format: 'text' },
              { key: 'paymentsCount', label: 'Payments', align: 'right', format: 'number' },
              { key: 'totalCollected', label: 'Collected', align: 'right', format: 'currency' },
              { key: 'totalAdvanceApplied', label: 'Advance Applied', align: 'right', format: 'currency' },
            ],
            childColumns: REPORT_CATALOG_MAP.get('payments-collection')!.columns,
          };
        }

        return {
          rows: flat.slice(p.offset, p.offset + p.limit).map(({ dateKey: _d, month: _m, ...rest }) => rest),
          totalElements: flat.length,
          summary: [
            { label: 'Payments', value: flat.length, format: 'number' },
            { label: 'Cleared', value: clearedCount, format: 'number' },
            { label: 'Total Collected', value: fromPaise(totalPaidPaise), format: 'currency' },
            { label: 'Advance Applied', value: fromPaise(totalAdvPaise), format: 'currency' },
          ],
        };
      }

      case 'payment-mode-ledger': {
        const fromIso = toIstIsoDate(p.fromDate);
        const toIso = toIstIsoDate(p.toDate);
        const ds = await PaymentsLedgerService.loadOrgDataset(organizationId, {
          fromDate: fromIso,
          toDate: toIso,
          tzOffsetMinutes: 330,
        });
        const { transactions } = projectOrgTransactions(ds, 330);
        const q = p.search ? p.search.replace(/%/g, '').toLowerCase() : '';

        const flat = transactions
          .filter((tx) => tx.isRealized)
          .filter((tx) => !p.segment || tx.channel === p.segment)
          .filter((tx) => !p.status || tx.direction === p.status)
          .filter((tx) => {
            if (!q) return true;
            return (
              String(tx.code || '').toLowerCase().includes(q) ||
              String(tx.documentNumber || '').toLowerCase().includes(q) ||
              String(tx.partyName || '').toLowerCase().includes(q) ||
              String(tx.category || '').toLowerCase().includes(q)
            );
          })
          .map((tx) => ({
            transactionDate: tx.transactionDate,
            code: tx.receiptNumber || tx.code || '—',
            documentNumber: tx.documentNumber || '—',
            partyName: tx.partyName || '—',
            category: tx.category,
            paymentMode: tx.paymentMode || tx.channel || 'Cash',
            creditAmount: tx.direction === 'Credit' ? Number(tx.amount || 0) : 0,
            debitAmount: tx.direction === 'Debit' ? Number(tx.amount || 0) : 0,
            status: tx.direction,
            dateKey: tx.dateKey,
            month: tx.dateKey.slice(0, 7),
            staffHeld: tx.agentHandover ? Math.max(0, Number(tx.agentHandover.remainingAmount || 0)) : 0,
          }))
          .sort((a, b) => Number(b.transactionDate) - Number(a.transactionDate));

        const totCrP = flat.reduce((s, r) => s + toPaise(r.creditAmount), 0);
        const totDrP = flat.reduce((s, r) => s + toPaise(r.debitAmount), 0);
        const totStaffP = flat.reduce((s, r) => s + toPaise(r.staffHeld), 0);

        const summary: ReportSummaryCard[] = [
          { label: 'Received (+)', value: fromPaise(totCrP), format: 'currency' },
          { label: 'Paid Out (-)', value: fromPaise(totDrP), format: 'currency' },
          { label: 'Net Cashflow', value: fromPaise(totCrP - totDrP), format: 'currency' },
          { label: 'Staff Held', value: fromPaise(totStaffP), format: 'currency' },
          { label: 'Office Collected', value: fromPaise(Math.max(0, totCrP - totStaffP)), format: 'currency' },
        ];

        if (p.granularity === 'day' || p.granularity === 'month') {
          const isDay = p.granularity === 'day';
          const bucketMap = new Map<
            string,
            { period: string; count: number; crP: number; drP: number; children: Array<Record<string, ReportCellValue>> }
          >();
          for (const r of flat) {
            const key = isDay ? r.dateKey : r.month;
            const entry = bucketMap.get(key) ?? { period: key, count: 0, crP: 0, drP: 0, children: [] };
            entry.count += 1;
            entry.crP += toPaise(r.creditAmount);
            entry.drP += toPaise(r.debitAmount);
            entry.children.push({
              transactionDate: r.transactionDate,
              code: r.code,
              documentNumber: r.documentNumber,
              partyName: r.partyName,
              category: r.category,
              paymentMode: r.paymentMode,
              creditAmount: r.creditAmount,
              debitAmount: r.debitAmount,
              status: r.status,
            });
            bucketMap.set(key, entry);
          }
          const groupedRows: ReportRow[] = Array.from(bucketMap.values())
            .sort((a, b) => b.period.localeCompare(a.period))
            .map((g) => ({
              period: g.period,
              txCount: g.count,
              creditAmount: fromPaise(g.crP),
              debitAmount: fromPaise(g.drP),
              netAmount: fromPaise(g.crP - g.drP),
              children: g.children,
            }));

          return {
            rows: groupedRows.slice(p.offset, p.offset + p.limit),
            totalElements: groupedRows.length,
            summary,
            columns: [
              { key: 'period', label: isDay ? 'Date' : 'Month', format: 'text' },
              { key: 'txCount', label: 'Transactions', align: 'right', format: 'number' },
              { key: 'creditAmount', label: 'Received (+)', align: 'right', format: 'currency' },
              { key: 'debitAmount', label: 'Paid Out (-)', align: 'right', format: 'currency' },
              { key: 'netAmount', label: 'Net', align: 'right', format: 'currency' },
            ],
            childColumns: REPORT_CATALOG_MAP.get('payment-mode-ledger')!.columns,
          };
        }

        return {
          rows: flat.slice(p.offset, p.offset + p.limit).map(({ dateKey: _d, month: _m, staffHeld: _sh, ...rest }) => rest),
          totalElements: flat.length,
          summary,
        };
      }

      case 'service-billing-coverage': {
        const fromIso = toIstIsoDate(p.fromDate);
        const toIso = toIstIsoDate(p.toDate);
        const ds = await PaymentsLedgerService.loadOrgDataset(organizationId, {
          fromDate: fromIso,
          toDate: toIso,
          tzOffsetMinutes: 330,
        });
        const { transactions } = projectOrgTransactions(ds, 330);
        const srMap = new Map((ds.serviceRequests ?? []).map((sr) => [sr.serviceRequestId, sr]));
        const prodCatNames = ds.productCategoryNames ?? {};
        const complaintBySr = new Map<string, { complaintNumber: string; isRemark: boolean }>();
        for (const cmp of ds.complaints ?? []) {
          if (!cmp.serviceRequestId) continue;
          const prev = complaintBySr.get(cmp.serviceRequestId);
          complaintBySr.set(cmp.serviceRequestId, {
            complaintNumber: cmp.complaintNumber || prev?.complaintNumber || '',
            isRemark: Boolean(prev?.isRemark || cmp.isRemark),
          });
        }
        const staffHeldBySr = new Map<string, number>();
        for (const tx of transactions) {
          if (tx.serviceRequestId && tx.agentHandover && tx.agentHandover.remainingAmount > 0) {
            staffHeldBySr.set(
              tx.serviceRequestId,
              (staffHeldBySr.get(tx.serviceRequestId) ?? 0) + toPaise(tx.agentHandover.remainingAmount),
            );
          }
        }
        const q = p.search ? p.search.replace(/%/g, '').toLowerCase() : '';

        const flat = ds.invoices
          .filter((inv) => !inv.isDeleted && inv.status !== 'Cancelled' && inv.status !== 'Void')
          .filter((inv) => {
            const cat = (inv.invoiceCategory || '').trim().toLowerCase();
            const src = (inv.sourceType || '').trim().toLowerCase();
            return (
              cat === 'service booking' ||
              cat === 'amc' ||
              cat === 'amc subscription' ||
              cat === 'amc renewal' ||
              src === 'service_booking' ||
              src === 'service_request' ||
              src === 'service_closure' ||
              src === 'amc_contract'
            );
          })
          .map((inv) => {
            const invEpoch = inv.invoiceDate || inv.createdDate;
            const dateKey = toIstIsoDate(invEpoch);
            const sr = inv.sourceId ? srMap.get(inv.sourceId) : undefined;
            const srCat = (sr?.serviceCategory || '').trim();
            const srType = (sr?.serviceType || '').toLowerCase();
            const serviceCategory = srCat || inv.invoiceCategory || 'Service Booking';
            const productCategory = (inv.productCategoryId && prodCatNames[inv.productCategoryId]) || 'Uncategorized';
            const totalP = toPaise(Number(inv.grandTotal || 0));
            const paidP = toPaise(Number(inv.amountPaid || 0));
            const dueP = Math.max(0, toPaise(Number(inv.balanceDue || 0)));
            const waiverP = toPaise(Math.max(0, Number(sr?.coverageWaiverAmount ?? 0)));
            const staffHeldP = inv.sourceId ? (staffHeldBySr.get(inv.sourceId) ?? 0) : 0;
            const officeP = Math.max(0, paidP - staffHeldP);
            const isAmc = srType === 'amc' || serviceCategory.toLowerCase().includes('amc');
            const isWarranty = !isAmc && (srType === 'warranty' || serviceCategory.toLowerCase().includes('warranty'));
            const coverageType = isAmc ? 'AMC' : isWarranty ? 'Warranty' : dueP > 0 ? 'Open' : 'Paid';
            const cmp = inv.sourceId ? complaintBySr.get(inv.sourceId) : undefined;
            const complaintFlag = cmp
              ? cmp.isRemark
                ? `${cmp.complaintNumber} (Remark)`
                : cmp.complaintNumber
              : '—';

            return {
              invoiceDate: invEpoch,
              dateKey,
              month: dateKey.slice(0, 7),
              requestNumber: sr?.requestNumber || '—',
              invoiceNumber: inv.invoiceNumber,
              customerName: inv.customerName || 'Customer',
              productCategory,
              serviceCategory,
              coverageType,
              complaintFlag,
              billedAmount: fromPaise(totalP),
              paidAmount: fromPaise(paidP),
              dueAmount: fromPaise(dueP),
              coveredValue: fromPaise(waiverP),
              staffHeld: fromPaise(staffHeldP),
              officeCollected: fromPaise(officeP),
              isRemark: Boolean(cmp?.isRemark),
              hasComplaint: Boolean(cmp),
            };
          })
          .filter((r) => r.dateKey >= fromIso && r.dateKey <= toIso)
          .filter((r) => !p.segment || r.coverageType === p.segment)
          .filter((r) => {
            if (!q) return true;
            return (
              r.invoiceNumber.toLowerCase().includes(q) ||
              r.requestNumber.toLowerCase().includes(q) ||
              r.customerName.toLowerCase().includes(q) ||
              r.productCategory.toLowerCase().includes(q) ||
              r.serviceCategory.toLowerCase().includes(q)
            );
          })
          .sort((a, b) => Number(b.invoiceDate) - Number(a.invoiceDate));

        const billedP = flat.reduce((s, r) => s + toPaise(r.billedAmount), 0);
        const paidP = flat.reduce((s, r) => s + toPaise(r.paidAmount), 0);
        const dueP = flat.reduce((s, r) => s + toPaise(r.dueAmount), 0);
        const staffP = flat.reduce((s, r) => s + toPaise(r.staffHeld), 0);
        const covP = flat.reduce((s, r) => s + toPaise(r.coveredValue), 0);

        const summary: ReportSummaryCard[] = [
          { label: 'Service Calls', value: flat.length, format: 'number' },
          { label: 'Actual Billing', value: fromPaise(billedP), format: 'currency' },
          { label: 'Office Collected', value: fromPaise(Math.max(0, paidP - staffP)), format: 'currency' },
          { label: 'Staff Held', value: fromPaise(staffP), format: 'currency' },
          { label: 'Customer Due', value: fromPaise(dueP), format: 'currency' },
          { label: 'Covered Value', value: fromPaise(covP), format: 'currency' },
        ];

        if (p.granularity === 'day' || p.granularity === 'month') {
          const isDay = p.granularity === 'day';
          const bucketMap = new Map<
            string,
            { period: string; calls: number; billedP: number; paidP: number; dueP: number; covP: number; children: Array<Record<string, ReportCellValue>> }
          >();
          for (const r of flat) {
            const key = isDay ? r.dateKey : r.month;
            const entry = bucketMap.get(key) ?? { period: key, calls: 0, billedP: 0, paidP: 0, dueP: 0, covP: 0, children: [] };
            entry.calls += 1;
            entry.billedP += toPaise(r.billedAmount);
            entry.paidP += toPaise(r.paidAmount);
            entry.dueP += toPaise(r.dueAmount);
            entry.covP += toPaise(r.coveredValue);
            entry.children.push({
              invoiceDate: r.invoiceDate,
              requestNumber: r.requestNumber,
              invoiceNumber: r.invoiceNumber,
              customerName: r.customerName,
              productCategory: r.productCategory,
              serviceCategory: r.serviceCategory,
              coverageType: r.coverageType,
              complaintFlag: r.complaintFlag,
              billedAmount: r.billedAmount,
              paidAmount: r.paidAmount,
              dueAmount: r.dueAmount,
              coveredValue: r.coveredValue,
              staffHeld: r.staffHeld,
              officeCollected: r.officeCollected,
            });
            bucketMap.set(key, entry);
          }
          const groupedRows: ReportRow[] = Array.from(bucketMap.values())
            .sort((a, b) => b.period.localeCompare(a.period))
            .map((g) => ({
              period: g.period,
              callsCount: g.calls,
              billedAmount: fromPaise(g.billedP),
              paidAmount: fromPaise(g.paidP),
              dueAmount: fromPaise(g.dueP),
              coveredValue: fromPaise(g.covP),
              children: g.children,
            }));

          return {
            rows: groupedRows.slice(p.offset, p.offset + p.limit),
            totalElements: groupedRows.length,
            summary,
            columns: [
              { key: 'period', label: isDay ? 'Date' : 'Month', format: 'text' },
              { key: 'callsCount', label: 'Calls', align: 'right', format: 'number' },
              { key: 'billedAmount', label: 'Actual Billing', align: 'right', format: 'currency' },
              { key: 'paidAmount', label: 'Paid', align: 'right', format: 'currency' },
              { key: 'dueAmount', label: 'Due', align: 'right', format: 'currency' },
              { key: 'coveredValue', label: 'Covered Value', align: 'right', format: 'currency' },
            ],
            childColumns: REPORT_CATALOG_MAP.get('service-billing-coverage')!.columns,
          };
        }

        return {
          rows: flat.slice(p.offset, p.offset + p.limit).map(({ dateKey: _d, month: _m, isRemark: _r, hasComplaint: _h, ...rest }) => rest),
          totalElements: flat.length,
          summary,
        };
      }

      case 'sales-segment-category-report': {
        const fromIso = toIstIsoDate(p.fromDate);
        const toIso = toIstIsoDate(p.toDate);
        const ds = await PaymentsLedgerService.loadOrgDataset(organizationId, {
          fromDate: fromIso,
          toDate: toIso,
          tzOffsetMinutes: 330,
        });
        const soSegMap = new Map<string, 'B2B' | 'B2C'>(
          ds.salesOrders.map((so) => [so.salesOrderId, so.customerSegment === 'B2B' ? 'B2B' : 'B2C']),
        );
        const prodCatNames = ds.productCategoryNames ?? {};
        const q = p.search ? p.search.replace(/%/g, '').toLowerCase() : '';

        const flat = ds.invoices
          .filter((inv) => !inv.isDeleted && inv.status !== 'Cancelled' && inv.status !== 'Void')
          .filter((inv) => {
            const cat = (inv.invoiceCategory || '').trim().toLowerCase();
            const src = (inv.sourceType || '').trim().toLowerCase();
            return !(
              cat === 'service booking' ||
              cat === 'amc' ||
              cat === 'amc subscription' ||
              cat === 'amc renewal' ||
              src === 'service_booking' ||
              src === 'service_request' ||
              src === 'service_closure' ||
              src === 'amc_contract'
            );
          })
          .map((inv) => {
            const invEpoch = inv.invoiceDate || inv.createdDate;
            const dateKey = toIstIsoDate(invEpoch);
            const seg: 'B2B' | 'B2C' = inv.sourceId && soSegMap.has(inv.sourceId) ? soSegMap.get(inv.sourceId)! : 'B2C';
            const productCategory = (inv.productCategoryId && prodCatNames[inv.productCategoryId]) || 'Uncategorized';
            const due = Math.max(0, Number(inv.balanceDue || 0));
            const status = due <= 0 ? 'Paid' : Number(inv.amountPaid || 0) + Number(inv.advanceAppliedAmount || 0) > 0 ? 'Partially Paid' : 'Pending';
            return {
              invoiceDate: invEpoch,
              dateKey,
              month: dateKey.slice(0, 7),
              invoiceNumber: inv.invoiceNumber,
              customerName: inv.customerName || 'Customer',
              segment: seg,
              invoiceCategory: inv.invoiceCategory || 'General',
              productCategory,
              grandTotal: Number(inv.grandTotal || 0),
              amountPaid: Number(inv.amountPaid || 0),
              advanceApplied: Number(inv.advanceAppliedAmount || 0),
              balanceDue: due,
              status,
            };
          })
          .filter((r) => r.dateKey >= fromIso && r.dateKey <= toIso)
          .filter((r) => !p.segment || r.segment === p.segment)
          .filter((r) => !p.status || r.status === p.status)
          .filter((r) => {
            if (!q) return true;
            return (
              r.invoiceNumber.toLowerCase().includes(q) ||
              r.customerName.toLowerCase().includes(q) ||
              r.invoiceCategory.toLowerCase().includes(q) ||
              r.productCategory.toLowerCase().includes(q)
            );
          })
          .sort((a, b) => Number(b.invoiceDate) - Number(a.invoiceDate));

        const b2bP = flat.filter((r) => r.segment === 'B2B').reduce((s, r) => s + toPaise(r.grandTotal), 0);
        const b2cP = flat.filter((r) => r.segment === 'B2C').reduce((s, r) => s + toPaise(r.grandTotal), 0);
        const paidP = flat.reduce((s, r) => s + toPaise(r.amountPaid), 0);
        const advP = flat.reduce((s, r) => s + toPaise(r.advanceApplied), 0);
        const dueP = flat.reduce((s, r) => s + toPaise(r.balanceDue), 0);

        const summary: ReportSummaryCard[] = [
          { label: 'Invoices', value: flat.length, format: 'number' },
          { label: 'B2B Sales', value: fromPaise(b2bP), format: 'currency' },
          { label: 'B2C Sales', value: fromPaise(b2cP), format: 'currency' },
          { label: 'Collected', value: fromPaise(paidP), format: 'currency' },
          { label: 'Advance Applied', value: fromPaise(advP), format: 'currency' },
          { label: 'Total Due', value: fromPaise(dueP), format: 'currency' },
        ];

        if (p.granularity === 'day' || p.granularity === 'month') {
          const isDay = p.granularity === 'day';
          const bucketMap = new Map<
            string,
            { period: string; count: number; totalP: number; paidP: number; advP: number; dueP: number; children: Array<Record<string, ReportCellValue>> }
          >();
          for (const r of flat) {
            const key = isDay ? r.dateKey : r.month;
            const entry = bucketMap.get(key) ?? { period: key, count: 0, totalP: 0, paidP: 0, advP: 0, dueP: 0, children: [] };
            entry.count += 1;
            entry.totalP += toPaise(r.grandTotal);
            entry.paidP += toPaise(r.amountPaid);
            entry.advP += toPaise(r.advanceApplied);
            entry.dueP += toPaise(r.balanceDue);
            entry.children.push({
              invoiceDate: r.invoiceDate,
              invoiceNumber: r.invoiceNumber,
              customerName: r.customerName,
              segment: r.segment,
              invoiceCategory: r.invoiceCategory,
              productCategory: r.productCategory,
              grandTotal: r.grandTotal,
              amountPaid: r.amountPaid,
              advanceApplied: r.advanceApplied,
              balanceDue: r.balanceDue,
              status: r.status,
            });
            bucketMap.set(key, entry);
          }
          const groupedRows: ReportRow[] = Array.from(bucketMap.values())
            .sort((a, b) => b.period.localeCompare(a.period))
            .map((g) => ({
              period: g.period,
              invoicesCount: g.count,
              grandTotal: fromPaise(g.totalP),
              amountPaid: fromPaise(g.paidP),
              advanceApplied: fromPaise(g.advP),
              balanceDue: fromPaise(g.dueP),
              children: g.children,
            }));

          return {
            rows: groupedRows.slice(p.offset, p.offset + p.limit),
            totalElements: groupedRows.length,
            summary,
            columns: [
              { key: 'period', label: isDay ? 'Date' : 'Month', format: 'text' },
              { key: 'invoicesCount', label: 'Invoices', align: 'right', format: 'number' },
              { key: 'grandTotal', label: 'Total Billed', align: 'right', format: 'currency' },
              { key: 'amountPaid', label: 'Paid', align: 'right', format: 'currency' },
              { key: 'advanceApplied', label: 'Advance Applied', align: 'right', format: 'currency' },
              { key: 'balanceDue', label: 'Due', align: 'right', format: 'currency' },
            ],
            childColumns: REPORT_CATALOG_MAP.get('sales-segment-category-report')!.columns,
          };
        }

        return {
          rows: flat.slice(p.offset, p.offset + p.limit).map(({ dateKey: _d, month: _m, ...rest }) => rest),
          totalElements: flat.length,
          summary,
        };
      }

      case 'credit-note-advance-ledger': {
        const fromIso = toIstIsoDate(p.fromDate);
        const toIso = toIstIsoDate(p.toDate);
        const ds = await PaymentsLedgerService.loadOrgDataset(organizationId, {
          fromDate: fromIso,
          toDate: toIso,
          tzOffsetMinutes: 330,
        });
        const { transactions } = projectOrgTransactions(ds, 330);
        const cnTypeMap = new Map(ds.creditNotes.map((cn) => [cn.creditNoteId, cn.noteType || 'product']));
        const q = p.search ? p.search.replace(/%/g, '').toLowerCase() : '';

        type AdvEntry = {
          transactionDate: number;
          dateKey: string;
          month: string;
          entryType: string;
          receiptNumber: string;
          documentNumber: string;
          customerName: string;
          paymentMode: string;
          inflowAmount: number;
          outflowAmount: number;
          remarks: string;
        };

        const flat: AdvEntry[] = [];
        for (const tx of transactions) {
          if (!tx.isRealized) continue;
          if (tx.sourceModule === 'credit_note') {
            const nt = tx.documentId ? cnTypeMap.get(tx.documentId) : 'product';
            flat.push({
              transactionDate: tx.transactionDate,
              dateKey: tx.dateKey,
              month: tx.dateKey.slice(0, 7),
              entryType: nt === 'direct' ? 'Direct Advance' : 'Product CN',
              receiptNumber: tx.receiptNumber || tx.code || '—',
              documentNumber: tx.documentNumber || '—',
              customerName: tx.partyName || 'Customer',
              paymentMode: tx.paymentMode || 'Cash',
              inflowAmount: Number(tx.amount || 0),
              outflowAmount: 0,
              remarks: tx.remarks || '—',
            });
          } else if (tx.sourceModule === 'customer_refund') {
            flat.push({
              transactionDate: tx.transactionDate,
              dateKey: tx.dateKey,
              month: tx.dateKey.slice(0, 7),
              entryType: 'Refund Returned',
              receiptNumber: tx.receiptNumber || tx.code || '—',
              documentNumber: tx.documentNumber || '—',
              customerName: tx.partyName || 'Customer',
              paymentMode: tx.paymentMode || 'Cash',
              inflowAmount: 0,
              outflowAmount: Number(tx.amount || 0),
              remarks: tx.remarks || '—',
            });
          }
        }

        for (const inv of ds.invoices) {
          if (inv.isDeleted || inv.status === 'Cancelled' || inv.status === 'Void') continue;
          const adv = Number(inv.advanceAppliedAmount || 0);
          if (adv <= 0) continue;
          const epoch = inv.invoiceDate || inv.createdDate;
          const dKey = toIstIsoDate(epoch);
          if (dKey < fromIso || dKey > toIso) continue;
          flat.push({
            transactionDate: epoch,
            dateKey: dKey,
            month: dKey.slice(0, 7),
            entryType: 'Advance Applied',
            receiptNumber: '—',
            documentNumber: inv.invoiceNumber,
            customerName: inv.customerName || 'Customer',
            paymentMode: 'Credit Note',
            inflowAmount: 0,
            outflowAmount: adv,
            remarks: `Applied to invoice ${inv.invoiceNumber}`,
          });
        }

        const filtered = flat
          .filter((r) => !p.segment || r.entryType === p.segment)
          .filter((r) => {
            if (!q) return true;
            return (
              r.receiptNumber.toLowerCase().includes(q) ||
              r.documentNumber.toLowerCase().includes(q) ||
              r.customerName.toLowerCase().includes(q) ||
              r.remarks.toLowerCase().includes(q)
            );
          })
          .sort((a, b) => Number(b.transactionDate) - Number(a.transactionDate));

        const prodCnP = filtered.filter((r) => r.entryType === 'Product CN').reduce((s, r) => s + toPaise(r.inflowAmount), 0);
        const dirAdvP = filtered.filter((r) => r.entryType === 'Direct Advance').reduce((s, r) => s + toPaise(r.inflowAmount), 0);
        const usedP = filtered.filter((r) => r.entryType === 'Advance Applied').reduce((s, r) => s + toPaise(r.outflowAmount), 0);
        const rfdP = filtered.filter((r) => r.entryType === 'Refund Returned').reduce((s, r) => s + toPaise(r.outflowAmount), 0);

        const summary: ReportSummaryCard[] = [
          { label: 'Product CN Deposits', value: fromPaise(prodCnP), format: 'currency' },
          { label: 'Direct Advances', value: fromPaise(dirAdvP), format: 'currency' },
          { label: 'Advance Applied', value: fromPaise(usedP), format: 'currency' },
          { label: 'Refunds Returned', value: fromPaise(rfdP), format: 'currency' },
          { label: 'Net Advance Held', value: fromPaise(prodCnP + dirAdvP - usedP - rfdP), format: 'currency' },
        ];

        if (p.granularity === 'day' || p.granularity === 'month') {
          const isDay = p.granularity === 'day';
          const bucketMap = new Map<
            string,
            { period: string; count: number; inP: number; outP: number; children: Array<Record<string, ReportCellValue>> }
          >();
          for (const r of filtered) {
            const key = isDay ? r.dateKey : r.month;
            const entry = bucketMap.get(key) ?? { period: key, count: 0, inP: 0, outP: 0, children: [] };
            entry.count += 1;
            entry.inP += toPaise(r.inflowAmount);
            entry.outP += toPaise(r.outflowAmount);
            entry.children.push({
              transactionDate: r.transactionDate,
              entryType: r.entryType,
              receiptNumber: r.receiptNumber,
              documentNumber: r.documentNumber,
              customerName: r.customerName,
              paymentMode: r.paymentMode,
              inflowAmount: r.inflowAmount,
              outflowAmount: r.outflowAmount,
              remarks: r.remarks,
            });
            bucketMap.set(key, entry);
          }
          const groupedRows: ReportRow[] = Array.from(bucketMap.values())
            .sort((a, b) => b.period.localeCompare(a.period))
            .map((g) => ({
              period: g.period,
              entriesCount: g.count,
              inflowAmount: fromPaise(g.inP),
              outflowAmount: fromPaise(g.outP),
              netAmount: fromPaise(g.inP - g.outP),
              children: g.children,
            }));

          return {
            rows: groupedRows.slice(p.offset, p.offset + p.limit),
            totalElements: groupedRows.length,
            summary,
            columns: [
              { key: 'period', label: isDay ? 'Date' : 'Month', format: 'text' },
              { key: 'entriesCount', label: 'Entries', align: 'right', format: 'number' },
              { key: 'inflowAmount', label: 'Received (+)', align: 'right', format: 'currency' },
              { key: 'outflowAmount', label: 'Used / Refunded (-)', align: 'right', format: 'currency' },
              { key: 'netAmount', label: 'Net', align: 'right', format: 'currency' },
            ],
            childColumns: REPORT_CATALOG_MAP.get('credit-note-advance-ledger')!.columns,
          };
        }

        return {
          rows: filtered.slice(p.offset, p.offset + p.limit).map(({ dateKey: _d, month: _m, ...rest }) => rest),
          totalElements: filtered.length,
          summary,
        };
      }

      case 'receivables-aging': {
        const nowSec = unixSeconds();
        const invJoin = `LEFT JOIN LATERAL (
          SELECT inv.amount_paid
          FROM invoices inv
          WHERE inv.organization_id = so.organization_id
            AND inv.is_deleted = FALSE
            AND ((inv.source_type = 'sales_order' AND inv.source_id = so.sales_order_id::text) OR inv.invoice_number = so.code)
          ORDER BY (inv.source_type = 'sales_order' AND inv.source_id = so.sales_order_id::text) DESC,
                   inv.updated_date DESC
          LIMIT 1
        ) inv ON TRUE`;
        const dueExpr = `GREATEST(0, so.grand_total - GREATEST(so.amount_paid, COALESCE(inv.amount_paid, 0)))`;
        const dueUnionSql = `
          SELECT so.code,
                 so.order_date AS "orderDate",
                 so.customer_name AS "customerName",
                 COALESCE(NULLIF(so.customer_phone, ''), '—') AS "customerPhone",
                 so.grand_total::numeric AS "grandTotal",
                 ${dueExpr}::numeric AS "balanceDue"
          FROM sales_orders so
          ${invJoin}
          WHERE so.organization_id = $1 AND so.is_deleted = FALSE AND so.status <> 'Draft' AND ${dueExpr} > 0
            AND so.order_date >= $3 AND so.order_date <= $4
          UNION ALL
          SELECT inv.invoice_number AS code,
                 inv.invoice_date AS "orderDate",
                 inv.customer_name AS "customerName",
                 COALESCE(NULLIF(inv.customer_phone, ''), '—') AS "customerPhone",
                 inv.grand_total::numeric AS "grandTotal",
                 inv.balance_due::numeric AS "balanceDue"
          FROM invoices inv
          WHERE inv.organization_id = $1
            AND inv.is_deleted = FALSE
            AND inv.source_type = 'legacy_import'
            AND inv.balance_due > 0
            AND inv.invoice_date >= $3 AND inv.invoice_date <= $4
        `;
        const where = `($2::text IS NULL OR d.code ILIKE $2 OR d."customerName" ILIKE $2 OR d."customerPhone" ILIKE $2)`;
        const params = [organizationId, p.search, p.fromDate, p.toDate];

        if (p.granularity === 'month') {
          const rawRows = (await dbConfig.query(
            `SELECT TO_CHAR(TO_TIMESTAMP(d."orderDate") AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM') AS month,
                    d.code, d."orderDate", d."customerName", d."customerPhone",
                    GREATEST(0, FLOOR(($5 - d."orderDate") / 86400))::int AS "ageDays",
                    CASE
                      WHEN ($5 - d."orderDate") / 86400 <= 30 THEN '0-30 Days'
                      WHEN ($5 - d."orderDate") / 86400 <= 60 THEN '31-60 Days'
                      WHEN ($5 - d."orderDate") / 86400 <= 90 THEN '61-90 Days'
                      ELSE '90+ Days'
                    END AS "agingBucket",
                    d."grandTotal", d."balanceDue"
             FROM (${dueUnionSql}) d
             WHERE ${where}
             ORDER BY d."orderDate" DESC, d."balanceDue" DESC`,
            [...params, nowSec],
          )) as Array<Record<string, ReportCellValue>>;

          const monthMap = new Map<
            string,
            {
              month: string;
              invoicesCount: number;
              totalInvoiced: number;
              balanceDue: number;
              children: Array<Record<string, ReportCellValue>>;
            }
          >();
          let totalDue = 0;

          for (const r of rawRows) {
            const month = String(r.month || 'Unknown');
            const invAmt = Number(r.grandTotal || 0);
            const dueAmt = Number(r.balanceDue || 0);
            totalDue += dueAmt;

            const entry = monthMap.get(month) ?? {
              month,
              invoicesCount: 0,
              totalInvoiced: 0,
              balanceDue: 0,
              children: [],
            };
            entry.invoicesCount += 1;
            entry.totalInvoiced += invAmt;
            entry.balanceDue += dueAmt;
            entry.children.push({
              code: r.code ?? '—',
              orderDate: r.orderDate ?? null,
              customerName: r.customerName ?? 'Customer',
              customerPhone: r.customerPhone ?? '—',
              ageDays: Number(r.ageDays || 0),
              agingBucket: r.agingBucket ?? '0-30 Days',
              grandTotal: invAmt,
              balanceDue: dueAmt,
            });
            monthMap.set(month, entry);
          }

          const monthRows: ReportRow[] = Array.from(monthMap.values()).sort((a, b) =>
            b.month.localeCompare(a.month),
          );

          return {
            rows: monthRows.slice(p.offset, p.offset + p.limit),
            totalElements: monthRows.length,
            summary: [
              { label: 'Months', value: monthRows.length, format: 'number' },
              { label: 'Open Invoices', value: rawRows.length, format: 'number' },
              { label: 'Total Outstanding', value: totalDue, format: 'currency' },
            ],
            columns: [
              { key: 'month', label: 'Month', format: 'text' },
              { key: 'invoicesCount', label: 'Due Invoices', align: 'right', format: 'number' },
              { key: 'totalInvoiced', label: 'Invoiced', align: 'right', format: 'currency' },
              { key: 'balanceDue', label: 'Balance Due', align: 'right', format: 'currency' },
            ],
            childColumns: [
              { key: 'code', label: 'Invoice #', format: 'text' },
              { key: 'orderDate', label: 'Invoice Date', format: 'date' },
              { key: 'customerName', label: 'Customer', format: 'text' },
              { key: 'customerPhone', label: 'Phone', format: 'text' },
              { key: 'ageDays', label: 'Age (Days)', align: 'right', format: 'number' },
              { key: 'agingBucket', label: 'Bucket', format: 'status' },
              { key: 'grandTotal', label: 'Invoiced', align: 'right', format: 'currency' },
              { key: 'balanceDue', label: 'Balance Due', align: 'right', format: 'currency' },
            ],
          };
        }

        const [rows, agg] = await Promise.all([
          dbConfig.query(
            `SELECT d.code, d."orderDate", d."customerName", d."customerPhone",
                    GREATEST(0, FLOOR(($5 - d."orderDate") / 86400))::int AS "ageDays",
                    CASE
                      WHEN ($5 - d."orderDate") / 86400 <= 30 THEN '0-30 Days'
                      WHEN ($5 - d."orderDate") / 86400 <= 60 THEN '31-60 Days'
                      WHEN ($5 - d."orderDate") / 86400 <= 90 THEN '61-90 Days'
                      ELSE '90+ Days'
                    END AS "agingBucket",
                    d."grandTotal", d."balanceDue"
             FROM (${dueUnionSql}) d
             WHERE ${where}
             ORDER BY d."balanceDue" DESC
             LIMIT $6 OFFSET $7`,
            [...params, nowSec, p.limit, p.offset],
          ) as Promise<ReportRow[]>,
          dbConfig.query(
            `SELECT COUNT(*)::int AS total, COALESCE(SUM(d."balanceDue"),0)::numeric AS "totalDue"
             FROM (${dueUnionSql}) d
             WHERE ${where}`,
            params,
          ) as Promise<Array<Record<string, number | string>>>,
        ]);
        const a = agg[0] ?? {};
        return {
          rows,
          totalElements: Number(a.total || 0),
          summary: [
            { label: 'Open Invoices', value: Number(a.total || 0), format: 'number' },
            { label: 'Total Outstanding', value: Number(a.totalDue || 0), format: 'currency' },
          ],
        };
      }

      case 'credit-notes-returns': {
        const where = `organization_id = $1 AND is_deleted = FALSE
          AND return_date >= $2 AND return_date <= $3
          AND ($4::text IS NULL OR code ILIKE $4 OR sales_order_code ILIKE $4 OR customer_name ILIKE $4)
          AND ($5::text IS NULL OR status = $5)`;
        const params = [organizationId, p.fromDate, p.toDate, p.search, p.status];

        if (p.granularity === 'month') {
          const rawRows = (await dbConfig.query(
            `SELECT TO_CHAR(TO_TIMESTAMP(return_date) AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM') AS month,
                    code, return_date AS "returnDate", sales_order_code AS "salesOrderCode",
                    customer_name AS "customerName", resolution,
                    total_return_amount::numeric AS "totalReturnAmount", status
             FROM sales_returns WHERE ${where}
             ORDER BY return_date DESC`,
            params,
          )) as Array<Record<string, ReportCellValue>>;

          const monthMap = new Map<
            string,
            {
              month: string;
              returnsCount: number;
              completedCount: number;
              pendingCount: number;
              totalReturned: number;
              children: Array<Record<string, ReportCellValue>>;
            }
          >();
          let totalReturned = 0;

          for (const r of rawRows) {
            const month = String(r.month || 'Unknown');
            const amt = Number(r.totalReturnAmount || 0);
            const st = String(r.status || 'Pending');
            totalReturned += amt;

            const entry = monthMap.get(month) ?? {
              month,
              returnsCount: 0,
              completedCount: 0,
              pendingCount: 0,
              totalReturned: 0,
              children: [],
            };
            entry.returnsCount += 1;
            if (st === 'Completed') entry.completedCount += 1;
            else entry.pendingCount += 1;
            entry.totalReturned += amt;
            entry.children.push({
              code: r.code ?? '—',
              returnDate: r.returnDate ?? null,
              salesOrderCode: r.salesOrderCode ?? '—',
              customerName: r.customerName ?? 'Customer',
              resolution: r.resolution ?? '—',
              totalReturnAmount: amt,
              status: st,
            });
            monthMap.set(month, entry);
          }

          const monthRows: ReportRow[] = Array.from(monthMap.values()).sort((a, b) =>
            b.month.localeCompare(a.month),
          );

          return {
            rows: monthRows.slice(p.offset, p.offset + p.limit),
            totalElements: monthRows.length,
            summary: [
              { label: 'Months', value: monthRows.length, format: 'number' },
              { label: 'Returns', value: rawRows.length, format: 'number' },
              { label: 'Total Return Value', value: totalReturned, format: 'currency' },
            ],
            columns: [
              { key: 'month', label: 'Month', format: 'text' },
              { key: 'returnsCount', label: 'Returns', align: 'right', format: 'number' },
              { key: 'completedCount', label: 'Completed', align: 'right', format: 'number' },
              { key: 'pendingCount', label: 'Pending', align: 'right', format: 'number' },
              { key: 'totalReturned', label: 'Return Amount', align: 'right', format: 'currency' },
            ],
            childColumns: [
              { key: 'code', label: 'Return #', format: 'text' },
              { key: 'returnDate', label: 'Return Date', format: 'date' },
              { key: 'salesOrderCode', label: 'Original Invoice', format: 'text' },
              { key: 'customerName', label: 'Customer', format: 'text' },
              { key: 'resolution', label: 'Resolution', format: 'text' },
              { key: 'totalReturnAmount', label: 'Return Amount', align: 'right', format: 'currency' },
              { key: 'status', label: 'Status', format: 'status' },
            ],
          };
        }

        const [rows, agg] = await Promise.all([
          dbConfig.query(
            `SELECT code, return_date AS "returnDate", sales_order_code AS "salesOrderCode",
                    customer_name AS "customerName", resolution,
                    total_return_amount::numeric AS "totalReturnAmount", status
             FROM sales_returns WHERE ${where}
             ORDER BY return_date DESC
             LIMIT $6 OFFSET $7`,
            [...params, p.limit, p.offset],
          ) as Promise<ReportRow[]>,
          dbConfig.query(
            `SELECT COUNT(*)::int AS total, COALESCE(SUM(total_return_amount),0)::numeric AS "totalReturned"
             FROM sales_returns WHERE ${where}`,
            params,
          ) as Promise<Array<Record<string, number | string>>>,
        ]);
        const a = agg[0] ?? {};
        return {
          rows,
          totalElements: Number(a.total || 0),
          summary: [
            { label: 'Returns', value: Number(a.total || 0), format: 'number' },
            { label: 'Total Return Value', value: Number(a.totalReturned || 0), format: 'currency' },
          ],
        };
      }

      case 'expense-summary': {
        const fromIso = toIstIsoDate(p.fromDate);
        const toIso = toIstIsoDate(p.toDate);
        const unifiedOutflowSegments = new Set([
          'Supplier Purchase',
          'Customer Refund',
          'Sales Return Refund',
          'Referral Payout',
        ]);
        if (!p.segment || unifiedOutflowSegments.has(p.segment)) {
          const ds = await PaymentsLedgerService.loadOrgDataset(organizationId, {
            fromDate: fromIso,
            toDate: toIso,
            tzOffsetMinutes: 330,
          });
          const { transactions } = projectOrgTransactions(ds, 330);
          const q = p.search ? p.search.replace(/%/g, '').toLowerCase() : '';
          const totalLabel = p.segment ? `Total ${p.segment}` : 'Total Outflows';
          const flat = transactions
            .filter((tx) => tx.isRealized && tx.direction === 'Debit')
            .filter((tx) => !p.segment || tx.category === p.segment)
            .filter((tx) => !p.itemName || tx.category === p.itemName)
            .filter((tx) => !p.paidTo || (tx.partyName || '—') === p.paidTo)
            .filter((tx) => {
              if (!q) return true;
              return (
                String(tx.code || '').toLowerCase().includes(q) ||
                String(tx.documentNumber || '').toLowerCase().includes(q) ||
                String(tx.partyName || '').toLowerCase().includes(q) ||
                String(tx.remarks || '').toLowerCase().includes(q)
              );
            })
            .map((tx) => ({
              code: tx.documentNumber || tx.code || '—',
              expenseDate: tx.dateKey,
              expenseCategory: tx.category,
              expenseFor: tx.partyType || 'Other',
              paidTo: tx.partyName || '—',
              paymentMode: tx.paymentMode || 'Cash',
              amount: Number(tx.amount || 0),
              dateKey: tx.dateKey,
              month: tx.dateKey.slice(0, 7),
            }))
            .sort((a, b) => b.expenseDate.localeCompare(a.expenseDate));

          const catOpts = Array.from(new Set(flat.map((r) => r.expenseCategory))).sort();
          const paidToOpts = Array.from(new Set(flat.map((r) => r.paidTo).filter((v) => v && v !== '—'))).sort();
          const totP = flat.reduce((s, r) => s + toPaise(r.amount), 0);
          if (p.granularity === 'day' || p.granularity === 'month') {
            const isDay = p.granularity === 'day';
            const bucketMap = new Map<string, { period: string; count: number; totalP: number; children: Array<Record<string, ReportCellValue>> }>();
            for (const r of flat) {
              const key = isDay ? r.dateKey : r.month;
              const entry = bucketMap.get(key) ?? { period: key, count: 0, totalP: 0, children: [] };
              entry.count += 1;
              entry.totalP += toPaise(r.amount);
              entry.children.push({
                code: r.code,
                expenseDate: r.expenseDate,
                expenseCategory: r.expenseCategory,
                expenseFor: r.expenseFor,
                paidTo: r.paidTo,
                paymentMode: r.paymentMode,
                amount: r.amount,
              });
              bucketMap.set(key, entry);
            }
            const grouped: ReportRow[] = Array.from(bucketMap.values())
              .sort((a, b) => b.period.localeCompare(a.period))
              .map((g) => ({ period: g.period, vouchersCount: g.count, totalAmount: fromPaise(g.totalP), children: g.children }));
            return {
              rows: grouped.slice(p.offset, p.offset + p.limit),
              totalElements: grouped.length,
              summary: [
                { label: isDay ? 'Days' : 'Months', value: grouped.length, format: 'number' },
                { label: 'Entries', value: flat.length, format: 'number' },
                { label: totalLabel, value: fromPaise(totP), format: 'currency' },
              ],
              filterOptions: { itemNames: catOpts, paidToOptions: paidToOpts },
              columns: [
                { key: 'period', label: isDay ? 'Date' : 'Month', format: 'text' },
                { key: 'vouchersCount', label: 'Entries', align: 'right', format: 'number' },
                { key: 'totalAmount', label: 'Total Amount', align: 'right', format: 'currency' },
              ],
              childColumns: REPORT_CATALOG_MAP.get('expense-summary')!.columns,
            };
          }

          return {
            rows: flat.slice(p.offset, p.offset + p.limit).map(({ dateKey: _d, month: _m, ...rest }) => rest),
            totalElements: flat.length,
            summary: [
              { label: 'Entries', value: flat.length, format: 'number' },
              { label: totalLabel, value: fromPaise(totP), format: 'currency' },
            ],
            filterOptions: { itemNames: catOpts, paidToOptions: paidToOpts },
          };
        }
        const payeeExpr = `COALESCE(NULLIF(TRIM(paid_to), ''), NULLIF(TRIM(technician_name), ''))`;
        const where = `organization_id = $1
          AND expense_date >= $2 AND expense_date <= $3
          AND ($4::text IS NULL OR code ILIKE $4 OR expense_category ILIKE $4 OR COALESCE(paid_to,'') ILIKE $4 OR COALESCE(technician_name,'') ILIKE $4)
          AND ($5::text IS NULL OR expense_for = $5)
          AND ($6::text IS NULL OR expense_category = $6)
          AND ($7::text IS NULL OR ${payeeExpr} = $7)`;
        const params = [organizationId, fromIso, toIso, p.search, p.segment, p.itemName, p.paidTo];

        const categoryOptionsPromise = dbConfig.query(
          `SELECT DISTINCT expense_category AS "itemName"
           FROM expenses
           WHERE organization_id = $1
             AND expense_date >= $2 AND expense_date <= $3
             AND ($4::text IS NULL OR expense_for = $4)
             AND COALESCE(TRIM(expense_category), '') <> ''
           ORDER BY expense_category ASC`,
          [organizationId, fromIso, toIso, p.segment],
        ) as Promise<Array<{ itemName: string }>>;

        const paidToOptionsPromise = dbConfig.query(
          `SELECT DISTINCT ${payeeExpr} AS "paidTo"
           FROM expenses
           WHERE organization_id = $1
             AND expense_date >= $2 AND expense_date <= $3
             AND ($4::text IS NULL OR expense_for = $4)
             AND ${payeeExpr} IS NOT NULL
           ORDER BY "paidTo" ASC`,
          [organizationId, fromIso, toIso, p.segment],
        ) as Promise<Array<{ paidTo: string }>>;

        if (p.granularity === 'day' || p.granularity === 'month') {
          const isDay = p.granularity === 'day';
          const periodExpr = isDay ? 'expense_date' : 'SUBSTRING(expense_date, 1, 7)';
          const [catRows, paidToRows, rawRows] = await Promise.all([
            categoryOptionsPromise,
            paidToOptionsPromise,
            dbConfig.query(
              `SELECT ${periodExpr} AS month,
                      code,
                      expense_date AS "expenseDate",
                      expense_category AS "expenseCategory",
                      expense_for AS "expenseFor",
                      COALESCE(NULLIF(TRIM(technician_name), ''), '—') AS "technicianName",
                      COALESCE(NULLIF(TRIM(paid_to), ''), '—') AS "paidTo",
                      payment_mode AS "paymentMode",
                      amount::numeric AS amount
               FROM expenses
               WHERE ${where}
               ORDER BY expense_date DESC, code DESC`,
              params,
            ) as Promise<Array<Record<string, ReportCellValue>>>,
          ]);

          const monthMap = new Map<
            string,
            {
              month: string;
              vouchersCount: number;
              officeAmount: number;
              technicianAmount: number;
              totalAmount: number;
              children: Array<Record<string, ReportCellValue>>;
            }
          >();

          let totalExpense = 0;
          for (const r of rawRows) {
            const month = String(r.month || 'Unknown');
            const amt = Number(r.amount || 0);
            const expFor = String(r.expenseFor || 'Office');
            totalExpense += amt;

            const entry = monthMap.get(month) ?? {
              month,
              vouchersCount: 0,
              officeAmount: 0,
              technicianAmount: 0,
              totalAmount: 0,
              children: [],
            };
            entry.vouchersCount += 1;
            if (expFor.toLowerCase() === 'technician') {
              entry.technicianAmount += amt;
            } else {
              entry.officeAmount += amt;
            }
            entry.totalAmount += amt;
            entry.children.push({
              code: r.code ?? '—',
              expenseDate: r.expenseDate ?? '—',
              expenseCategory: r.expenseCategory ?? '—',
              expenseFor: expFor,
              technicianName: r.technicianName ?? '—',
              paidTo: r.paidTo ?? '—',
              paymentMode: r.paymentMode ?? 'Cash',
              amount: amt,
            });
            monthMap.set(month, entry);
          }

          const monthRows: ReportRow[] = Array.from(monthMap.values()).sort((a, b) =>
            b.month.localeCompare(a.month),
          );

          return {
            rows: monthRows.slice(p.offset, p.offset + p.limit),
            totalElements: monthRows.length,
            summary: [
              { label: isDay ? 'Days' : 'Months', value: monthRows.length, format: 'number' },
              { label: 'Expense Vouchers', value: rawRows.length, format: 'number' },
              { label: 'Total Expenses', value: totalExpense, format: 'currency' },
            ],
            filterOptions: {
              itemNames: catRows.map((row) => row.itemName).filter(Boolean),
              paidToOptions: paidToRows.map((row) => row.paidTo).filter(Boolean),
            },
            columns: [
              { key: 'month', label: 'Month', format: 'text' },
              { key: 'vouchersCount', label: 'Vouchers', align: 'right', format: 'number' },
              { key: 'officeAmount', label: 'Office Expenses', align: 'right', format: 'currency' },
              { key: 'technicianAmount', label: 'Technician Expenses', align: 'right', format: 'currency' },
              { key: 'totalAmount', label: 'Total Expenses', align: 'right', format: 'currency' },
            ],
            childColumns: [
              { key: 'code', label: 'Expense #', format: 'text' },
              { key: 'expenseDate', label: 'Date', format: 'text' },
              { key: 'expenseCategory', label: 'Category', format: 'text' },
              { key: 'expenseFor', label: 'For', format: 'status' },
              { key: 'technicianName', label: 'Technician', format: 'text' },
              { key: 'paidTo', label: 'Paid To', format: 'text' },
              { key: 'paymentMode', label: 'Mode', format: 'text' },
              { key: 'amount', label: 'Amount', align: 'right', format: 'currency' },
            ],
          };
        }

        const [catRows, paidToRows, rows, agg] = await Promise.all([
          categoryOptionsPromise,
          paidToOptionsPromise,
          dbConfig.query(
            `SELECT code, expense_date AS "expenseDate", expense_category AS "expenseCategory",
                    expense_for AS "expenseFor", COALESCE(paid_to,'—') AS "paidTo",
                    payment_mode AS "paymentMode", amount::numeric AS amount
             FROM expenses WHERE ${where}
             ORDER BY expense_date DESC
             LIMIT $8 OFFSET $9`,
            [...params, p.limit, p.offset],
          ) as Promise<ReportRow[]>,
          dbConfig.query(
            `SELECT COUNT(*)::int AS total, COALESCE(SUM(amount),0)::numeric AS "totalExpense"
             FROM expenses WHERE ${where}`,
            params,
          ) as Promise<Array<Record<string, number | string>>>,
        ]);
        const a = agg[0] ?? {};
        return {
          rows,
          totalElements: Number(a.total || 0),
          summary: [
            { label: 'Expense Vouchers', value: Number(a.total || 0), format: 'number' },
            { label: 'Total Expenses', value: Number(a.totalExpense || 0), format: 'currency' },
          ],
          filterOptions: {
            itemNames: catRows.map((row) => row.itemName).filter(Boolean),
            paidToOptions: paidToRows.map((row) => row.paidTo).filter(Boolean),
          },
        };
      }

      case 'service-calls': {
        const fromIso = toIstIsoDate(p.fromDate);
        const toIso = toIstIsoDate(p.toDate);
        const where = `csr.organization_id = $1
          AND csr.scheduled_date >= $2 AND csr.scheduled_date <= $3
          AND ($4::text IS NULL OR csr.request_number ILIKE $4 OR c.name ILIKE $4 OR COALESCE(csr.technician_name,'') ILIKE $4)
          AND ($5::text IS NULL OR csr.status = $5)`;
        const params = [organizationId, fromIso, toIso, p.search, p.status];

        if (p.granularity === 'month') {
          const rawRows = (await dbConfig.query(
            `SELECT SUBSTRING(csr.scheduled_date, 1, 7) AS month,
                    csr.request_number AS "requestNumber",
                    csr.scheduled_date AS "scheduledDate",
                    COALESCE(c.name,'Customer') AS "customerName",
                    csr.service_category AS "serviceCategory",
                    csr.service_type AS "serviceType",
                    COALESCE(NULLIF(TRIM(csr.technician_name), ''), 'Unassigned') AS "technicianName",
                    csr.priority,
                    csr.status,
                    COALESCE(csr.total_charges, 0)::numeric AS "totalCharges",
                    COALESCE(csr.customer_paid_amount, 0)::numeric AS "collectedAmount"
             FROM customer_service_requests csr
             LEFT JOIN customers c ON c.customer_id = csr.customer_id
             WHERE ${where}
             ORDER BY csr.scheduled_date DESC, csr.request_number DESC`,
            params,
          )) as Array<Record<string, ReportCellValue>>;

          const monthMap = new Map<
            string,
            {
              month: string;
              totalCalls: number;
              completedCalls: number;
              openCalls: number;
              cancelledCalls: number;
              totalWorth: number;
              collectedAmount: number;
              children: Array<Record<string, ReportCellValue>>;
            }
          >();

          let totalCompleted = 0;
          let totalWorth = 0;

          for (const r of rawRows) {
            const month = String(r.month || 'Unknown');
            const st = String(r.status || 'Scheduled');
            const charges = Number(r.totalCharges || 0);
            const collected = Number(r.collectedAmount || 0);
            if (st === 'Completed') totalCompleted += 1;
            totalWorth += charges;

            const entry = monthMap.get(month) ?? {
              month,
              totalCalls: 0,
              completedCalls: 0,
              openCalls: 0,
              cancelledCalls: 0,
              totalWorth: 0,
              collectedAmount: 0,
              children: [],
            };
            entry.totalCalls += 1;
            if (st === 'Completed') entry.completedCalls += 1;
            else if (st === 'Cancelled') entry.cancelledCalls += 1;
            else entry.openCalls += 1;
            entry.totalWorth += charges;
            entry.collectedAmount += collected;
            entry.children.push({
              requestNumber: r.requestNumber ?? '—',
              scheduledDate: r.scheduledDate ?? '—',
              customerName: r.customerName ?? 'Customer',
              serviceType: r.serviceType ?? 'Service',
              technicianName: r.technicianName ?? 'Unassigned',
              priority: r.priority ?? 'Medium',
              status: st,
              totalCharges: charges,
            });
            monthMap.set(month, entry);
          }

          const monthRows: ReportRow[] = Array.from(monthMap.values()).sort((a, b) =>
            b.month.localeCompare(a.month),
          );

          return {
            rows: monthRows.slice(p.offset, p.offset + p.limit),
            totalElements: monthRows.length,
            summary: [
              { label: 'Months', value: monthRows.length, format: 'number' },
              { label: 'Service Calls', value: rawRows.length, format: 'number' },
              { label: 'Completed', value: totalCompleted, format: 'number' },
              { label: 'Total Worth', value: totalWorth, format: 'currency' },
            ],
            columns: [
              { key: 'month', label: 'Month', format: 'text' },
              { key: 'totalCalls', label: 'Total Calls', align: 'right', format: 'number' },
              { key: 'completedCalls', label: 'Completed', align: 'right', format: 'number' },
              { key: 'openCalls', label: 'Open / Active', align: 'right', format: 'number' },
              { key: 'cancelledCalls', label: 'Cancelled', align: 'right', format: 'number' },
              { key: 'totalWorth', label: 'Total Worth', align: 'right', format: 'currency' },
              { key: 'collectedAmount', label: 'Collected', align: 'right', format: 'currency' },
            ],
            childColumns: [
              { key: 'requestNumber', label: 'Request #', format: 'text' },
              { key: 'scheduledDate', label: 'Scheduled Date', format: 'text' },
              { key: 'customerName', label: 'Customer', format: 'text' },
              { key: 'serviceType', label: 'Coverage', format: 'text' },
              { key: 'technicianName', label: 'Technician', format: 'text' },
              { key: 'priority', label: 'Priority', format: 'status' },
              { key: 'status', label: 'Status', format: 'status' },
              { key: 'totalCharges', label: 'Charges', align: 'right', format: 'currency' },
            ],
          };
        }

        const [rows, agg] = await Promise.all([
          dbConfig.query(
            `SELECT csr.request_number AS "requestNumber", csr.scheduled_date AS "scheduledDate",
                    COALESCE(c.name,'Customer') AS "customerName", csr.service_category AS "serviceCategory",
                    csr.service_type AS "serviceType", COALESCE(csr.technician_name,'Unassigned') AS "technicianName",
                    csr.priority, csr.status
             FROM customer_service_requests csr
             LEFT JOIN customers c ON c.customer_id = csr.customer_id
             WHERE ${where}
             ORDER BY csr.scheduled_date DESC
             LIMIT $6 OFFSET $7`,
            [...params, p.limit, p.offset],
          ) as Promise<ReportRow[]>,
          dbConfig.query(
            `SELECT COUNT(*)::int AS total,
                    COUNT(*) FILTER (WHERE csr.status = 'Completed')::int AS completed
             FROM customer_service_requests csr
             LEFT JOIN customers c ON c.customer_id = csr.customer_id
             WHERE ${where}`,
            params,
          ) as Promise<Array<Record<string, number | string>>>,
        ]);
        const a = agg[0] ?? {};
        return {
          rows,
          totalElements: Number(a.total || 0),
          summary: [
            { label: 'Service Calls', value: Number(a.total || 0), format: 'number' },
            { label: 'Completed', value: Number(a.completed || 0), format: 'number' },
          ],
        };
      }

      case 'amc-contracts': {
        const where = `amc.organization_id = $1
          AND amc.is_deleted = FALSE
          AND amc.created_date >= $4 AND amc.created_date <= $5
          AND ($2::text IS NULL OR amc.contract_number ILIKE $2 OR c.name ILIKE $2 OR COALESCE(ap.name,'') ILIKE $2)
          AND ($3::text IS NULL OR amc.status = $3)`;
        const params = [organizationId, p.search, p.status, p.fromDate, p.toDate];
        const [rows, agg] = await Promise.all([
          dbConfig.query(
            `SELECT amc.contract_number AS "contractNumber", COALESCE(c.name,'Customer') AS "customerName",
                    COALESCE(ap.name,'AMC Plan') AS "planName", amc.start_date AS "startDate",
                    amc.end_date AS "endDate", amc.grand_total::numeric AS "grandTotal",
                    amc.amount_paid::numeric AS "amountPaid", amc.status
             FROM customer_amc_contracts amc
             LEFT JOIN customers c ON c.customer_id = amc.customer_id
             LEFT JOIN amc_plans ap ON ap.amc_plan_id = amc.amc_plan_id
             WHERE ${where}
             ORDER BY amc.end_date ASC
             LIMIT $6 OFFSET $7`,
            [...params, p.limit, p.offset],
          ) as Promise<ReportRow[]>,
          dbConfig.query(
            `SELECT COUNT(*)::int AS total, COALESCE(SUM(amc.grand_total),0)::numeric AS "totalValue"
             FROM customer_amc_contracts amc
             LEFT JOIN customers c ON c.customer_id = amc.customer_id
             LEFT JOIN amc_plans ap ON ap.amc_plan_id = amc.amc_plan_id
             WHERE ${where}`,
            params,
          ) as Promise<Array<Record<string, number | string>>>,
        ]);
        const a = agg[0] ?? {};
        return {
          rows,
          totalElements: Number(a.total || 0),
          summary: [
            { label: 'AMC Contracts', value: Number(a.total || 0), format: 'number' },
            { label: 'Total Contract Value', value: Number(a.totalValue || 0), format: 'currency' },
          ],
        };
      }

      case 'warranty-register': {
        const fromIso = toIstIsoDate(p.fromDate);
        const toIso = toIstIsoDate(p.toDate);
        const where = `cws.organization_id = $1
          AND cws.scheduled_date >= $2 AND cws.scheduled_date <= $3
          AND ($4::text IS NULL OR cws.service_number ILIKE $4 OR COALESCE(c.name,'') ILIKE $4)
          AND ($5::text IS NULL OR cws.status = $5)`;
        const params = [organizationId, fromIso, toIso, p.search, p.status];
        const [rows, agg] = await Promise.all([
          dbConfig.query(
            `SELECT cws.service_number AS "serviceNumber", cws.scheduled_date AS "scheduledDate",
                    COALESCE(c.name,'Customer') AS "customerName", cws.service_type AS "serviceType",
                    cws.coverage, cws.status
             FROM customer_warranty_services cws
             LEFT JOIN customers c ON c.customer_id = cws.customer_id
             WHERE ${where}
             ORDER BY cws.scheduled_date DESC
             LIMIT $6 OFFSET $7`,
            [...params, p.limit, p.offset],
          ) as Promise<ReportRow[]>,
          dbConfig.query(
            `SELECT COUNT(*)::int AS total FROM customer_warranty_services cws
             LEFT JOIN customers c ON c.customer_id = cws.customer_id
             WHERE ${where}`,
            params,
          ) as Promise<Array<{ total: number }>>,
        ]);
        const total = Number(agg[0]?.total || 0);
        return {
          rows,
          totalElements: total,
          summary: [{ label: 'Warranty Services', value: total, format: 'number' }],
        };
      }

      case 'stock-valuation': {
        if (p.granularity === 'month') {
          const itemNameExpr = `COALESCE(pr.name, sp.name, 'Item')`;
          const itemTypeExpr = `CASE WHEN it.product_id IS NOT NULL THEN 'Product' ELSE 'Spare Part' END`;
          const skuExpr = `COALESCE(NULLIF(pr.sku, ''), NULLIF(sp.sku, ''), '—')`;
          const unitCostExpr = `COALESCE(pr.cost, sp.cost, 0)::numeric`;

          const where = `it.organization_id = $1
            AND it.transaction_date >= $2 AND it.transaction_date <= $3
            AND ($4::text IS NULL OR COALESCE(pr.name, '') ILIKE $4 OR COALESCE(sp.name, '') ILIKE $4 OR COALESCE(pr.sku, '') ILIKE $4 OR COALESCE(sp.sku, '') ILIKE $4)`;
          const rawRows = (await dbConfig.query(
            `SELECT TO_CHAR(TO_TIMESTAMP(it.transaction_date) AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM') AS month,
                    ${itemNameExpr} AS "itemName",
                    ${itemTypeExpr} AS "itemType",
                    ${skuExpr} AS sku,
                    COUNT(*)::int AS "movementsCount",
                    COALESCE(SUM(it.quantity_in), 0)::int AS "qtyIn",
                    COALESCE(SUM(it.quantity_out), 0)::int AS "qtyOut",
                    COALESCE(SUM(it.quantity_in - it.quantity_out), 0)::int AS "netChange",
                    COALESCE(SUM((it.quantity_in - it.quantity_out) * ${unitCostExpr}), 0)::numeric AS "netValue"
             FROM inventory_transactions it
             LEFT JOIN products pr ON pr.product_id = it.product_id
             LEFT JOIN spare_parts sp ON sp.spare_part_id = it.spare_part_id
             WHERE ${where}
             GROUP BY month, ${itemNameExpr}, ${itemTypeExpr}, ${skuExpr}
             ORDER BY month DESC, "netValue" DESC`,
            [organizationId, p.fromDate, p.toDate, p.search],
          )) as Array<Record<string, ReportCellValue>>;

          const monthMap = new Map<
            string,
            {
              month: string;
              movementsCount: number;
              qtyIn: number;
              qtyOut: number;
              netChange: number;
              netValue: number;
              children: Array<Record<string, ReportCellValue>>;
            }
          >();

          let totalIn = 0;
          let totalOut = 0;
          let totalNetValue = 0;

          for (const r of rawRows) {
            const month = String(r.month || 'Unknown');
            const mCount = Number(r.movementsCount || 0);
            const qIn = Number(r.qtyIn || 0);
            const qOut = Number(r.qtyOut || 0);
            const nChg = Number(r.netChange || 0);
            const nVal = Number(r.netValue || 0);
            totalIn += qIn;
            totalOut += qOut;
            totalNetValue += nVal;

            const entry = monthMap.get(month) ?? {
              month,
              movementsCount: 0,
              qtyIn: 0,
              qtyOut: 0,
              netChange: 0,
              netValue: 0,
              children: [],
            };
            entry.movementsCount += mCount;
            entry.qtyIn += qIn;
            entry.qtyOut += qOut;
            entry.netChange += nChg;
            entry.netValue += nVal;
            entry.children.push({
              itemName: r.itemName ?? 'Item',
              itemType: r.itemType ?? 'Product',
              sku: r.sku ?? '—',
              qtyIn: qIn,
              qtyOut: qOut,
              netChange: nChg,
              netValue: nVal,
            });
            monthMap.set(month, entry);
          }

          const monthRows: ReportRow[] = Array.from(monthMap.values()).sort((a, b) =>
            b.month.localeCompare(a.month),
          );

          return {
            rows: monthRows.slice(p.offset, p.offset + p.limit),
            totalElements: monthRows.length,
            summary: [
              { label: 'Months', value: monthRows.length, format: 'number' },
              { label: 'Total Stock In', value: totalIn, format: 'number' },
              { label: 'Total Stock Out', value: totalOut, format: 'number' },
              { label: 'Net Value Change', value: totalNetValue, format: 'currency' },
            ],
            columns: [
              { key: 'month', label: 'Month', format: 'text' },
              { key: 'movementsCount', label: 'Movements', align: 'right', format: 'number' },
              { key: 'qtyIn', label: 'Stock In', align: 'right', format: 'number' },
              { key: 'qtyOut', label: 'Stock Out', align: 'right', format: 'number' },
              { key: 'netChange', label: 'Net Qty', align: 'right', format: 'number' },
              { key: 'netValue', label: 'Net Value Change', align: 'right', format: 'currency' },
            ],
            childColumns: [
              { key: 'itemName', label: 'Item Name', format: 'text' },
              { key: 'itemType', label: 'Type', format: 'text' },
              { key: 'sku', label: 'SKU', format: 'text' },
              { key: 'qtyIn', label: 'Stock In', align: 'right', format: 'number' },
              { key: 'qtyOut', label: 'Stock Out', align: 'right', format: 'number' },
              { key: 'netChange', label: 'Net Qty', align: 'right', format: 'number' },
              { key: 'netValue', label: 'Net Value', align: 'right', format: 'currency' },
            ],
          };
        }

        const baseUnion = `
          SELECT code, name, 'Product' AS "itemType", sku, stock, reorder_level AS "reorderLevel",
                 cost::numeric AS cost, (stock * cost)::numeric AS "stockValue",
                 CASE WHEN stock <= 0 THEN 'Out of Stock' WHEN stock <= reorder_level THEN 'Low Stock' ELSE 'In Stock' END AS status
          FROM products WHERE organization_id = $1 AND is_active = TRUE
          UNION ALL
          SELECT code, name, 'Spare Part' AS "itemType", sku, stock, reorder_level AS "reorderLevel",
                 cost::numeric AS cost, (stock * cost)::numeric AS "stockValue",
                 CASE WHEN stock <= 0 THEN 'Out of Stock' WHEN stock <= reorder_level THEN 'Low Stock' ELSE 'In Stock' END AS status
          FROM spare_parts WHERE organization_id = $1 AND is_active = TRUE
        `;
        const where = `($2::text IS NULL OR code ILIKE $2 OR name ILIKE $2 OR sku ILIKE $2)
          AND ($3::text IS NULL OR status = $3)`;
        const params = [organizationId, p.search, p.status];
        const [rows, agg] = await Promise.all([
          dbConfig.query(
            `SELECT * FROM (${baseUnion}) inv WHERE ${where}
             ORDER BY "stockValue" DESC
             LIMIT $4 OFFSET $5`,
            [...params, p.limit, p.offset],
          ) as Promise<ReportRow[]>,
          dbConfig.query(
            `SELECT COUNT(*)::int AS total,
                    COALESCE(SUM("stockValue"),0)::numeric AS "totalValue",
                    COUNT(*) FILTER (WHERE status = 'Low Stock' OR status = 'Out of Stock')::int AS "lowCount"
             FROM (${baseUnion}) inv WHERE ${where}`,
            params,
          ) as Promise<Array<Record<string, number | string>>>,
        ]);
        const a = agg[0] ?? {};
        return {
          rows,
          totalElements: Number(a.total || 0),
          summary: [
            { label: 'SKUs', value: Number(a.total || 0), format: 'number' },
            { label: 'Total Stock Value', value: Number(a.totalValue || 0), format: 'currency' },
            { label: 'Low / Out of Stock', value: Number(a.lowCount || 0), format: 'number' },
          ],
        };
      }

      case 'stock-damages': {
        const itemNameExpr = `COALESCE(pr.name, sp.name, 'Item')`;
        const itemTypeExpr = `CASE WHEN sa.item_type = 'spare_part' OR sa.spare_part_id IS NOT NULL THEN 'Spare Part' ELSE 'Product' END`;
        const unitCostExpr = `COALESCE(pr.cost, sp.cost, 0)::numeric`;
        const where = `sa.organization_id = $1
          AND sa.created_date >= $2 AND sa.created_date <= $3
          AND ($4::text IS NULL OR sa.adjustment_number ILIKE $4 OR sa.reason ILIKE $4 OR COALESCE(pr.name, '') ILIKE $4 OR COALESCE(sp.name, '') ILIKE $4)
          AND ($5::text IS NULL OR sa.adjustment_type = $5)`;
        const params = [organizationId, p.fromDate, p.toDate, p.search, p.status];

        if (p.granularity === 'month') {
          const rawRows = (await dbConfig.query(
            `SELECT TO_CHAR(TO_TIMESTAMP(sa.created_date) AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM') AS month,
                    sa.adjustment_number AS "adjustmentNumber",
                    sa.created_date AS "createdDate",
                    ${itemNameExpr} AS "itemName",
                    ${itemTypeExpr} AS "itemType",
                    sa.adjustment_type AS "adjustmentType",
                    sa.quantity::int AS quantity,
                    (sa.quantity * ${unitCostExpr})::numeric AS "estimatedLoss",
                    sa.reason,
                    sa.status
             FROM stock_adjustments sa
             LEFT JOIN products pr ON pr.product_id = sa.product_id
             LEFT JOIN spare_parts sp ON sp.spare_part_id = sa.spare_part_id
             WHERE ${where}
             ORDER BY sa.created_date DESC`,
            params,
          )) as Array<Record<string, ReportCellValue>>;

          const monthMap = new Map<
            string,
            {
              month: string;
              adjustmentsCount: number;
              damagedQty: number;
              otherQty: number;
              totalQty: number;
              estimatedLoss: number;
              children: Array<Record<string, ReportCellValue>>;
            }
          >();

          let totalQty = 0;
          let totalLoss = 0;

          for (const r of rawRows) {
            const month = String(r.month || 'Unknown');
            const qty = Number(r.quantity || 0);
            const loss = Number(r.estimatedLoss || 0);
            const adjType = String(r.adjustmentType || 'DAMAGED').toUpperCase();
            totalQty += qty;
            totalLoss += loss;

            const entry = monthMap.get(month) ?? {
              month,
              adjustmentsCount: 0,
              damagedQty: 0,
              otherQty: 0,
              totalQty: 0,
              estimatedLoss: 0,
              children: [],
            };
            entry.adjustmentsCount += 1;
            if (adjType === 'DAMAGED') entry.damagedQty += qty;
            else entry.otherQty += qty;
            entry.totalQty += qty;
            entry.estimatedLoss += loss;
            entry.children.push({
              adjustmentNumber: r.adjustmentNumber ?? '—',
              createdDate: r.createdDate ?? null,
              itemName: r.itemName ?? 'Item',
              itemType: r.itemType ?? 'Product',
              adjustmentType: r.adjustmentType ?? 'DAMAGED',
              quantity: qty,
              estimatedLoss: loss,
              reason: r.reason ?? '—',
              status: r.status ?? 'COMPLETED',
            });
            monthMap.set(month, entry);
          }

          const monthRows: ReportRow[] = Array.from(monthMap.values()).sort((a, b) =>
            b.month.localeCompare(a.month),
          );

          return {
            rows: monthRows.slice(p.offset, p.offset + p.limit),
            totalElements: monthRows.length,
            summary: [
              { label: 'Months', value: monthRows.length, format: 'number' },
              { label: 'Total Units Adjusted', value: totalQty, format: 'number' },
              { label: 'Estimated Loss Value', value: totalLoss, format: 'currency' },
            ],
            columns: [
              { key: 'month', label: 'Month', format: 'text' },
              { key: 'adjustmentsCount', label: 'Adjustments', align: 'right', format: 'number' },
              { key: 'damagedQty', label: 'Damaged Qty', align: 'right', format: 'number' },
              { key: 'otherQty', label: 'Other Qty', align: 'right', format: 'number' },
              { key: 'totalQty', label: 'Total Qty', align: 'right', format: 'number' },
              { key: 'estimatedLoss', label: 'Cost Value', align: 'right', format: 'currency' },
            ],
            childColumns: [
              { key: 'adjustmentNumber', label: 'Adjustment #', format: 'text' },
              { key: 'createdDate', label: 'Date', format: 'date' },
              { key: 'itemName', label: 'Item Name', format: 'text' },
              { key: 'itemType', label: 'Type', format: 'text' },
              { key: 'adjustmentType', label: 'Reason Type', format: 'status' },
              { key: 'quantity', label: 'Qty', align: 'right', format: 'number' },
              { key: 'estimatedLoss', label: 'Cost Value', align: 'right', format: 'currency' },
              { key: 'reason', label: 'Reason', format: 'text' },
              { key: 'status', label: 'Status', format: 'status' },
            ],
          };
        }

        const [rows, agg] = await Promise.all([
          dbConfig.query(
            `SELECT sa.adjustment_number AS "adjustmentNumber",
                    sa.created_date AS "createdDate",
                    ${itemNameExpr} AS "itemName",
                    ${itemTypeExpr} AS "itemType",
                    sa.adjustment_type AS "adjustmentType",
                    sa.quantity::int AS quantity,
                    (sa.quantity * ${unitCostExpr})::numeric AS "estimatedLoss",
                    sa.reason,
                    sa.status
             FROM stock_adjustments sa
             LEFT JOIN products pr ON pr.product_id = sa.product_id
             LEFT JOIN spare_parts sp ON sp.spare_part_id = sa.spare_part_id
             WHERE ${where}
             ORDER BY sa.created_date DESC
             LIMIT $6 OFFSET $7`,
            [...params, p.limit, p.offset],
          ) as Promise<ReportRow[]>,
          dbConfig.query(
            `SELECT COUNT(*)::int AS total,
                    COALESCE(SUM(sa.quantity), 0)::int AS "totalQty",
                    COALESCE(SUM(sa.quantity * ${unitCostExpr}), 0)::numeric AS "totalLoss"
             FROM stock_adjustments sa
             LEFT JOIN products pr ON pr.product_id = sa.product_id
             LEFT JOIN spare_parts sp ON sp.spare_part_id = sa.spare_part_id
             WHERE ${where}`,
            params,
          ) as Promise<Array<Record<string, number | string>>>,
        ]);
        const a = agg[0] ?? {};
        return {
          rows,
          totalElements: Number(a.total || 0),
          summary: [
            { label: 'Adjustments', value: Number(a.total || 0), format: 'number' },
            { label: 'Total Units', value: Number(a.totalQty || 0), format: 'number' },
            { label: 'Estimated Loss Value', value: Number(a.totalLoss || 0), format: 'currency' },
          ],
        };
      }

      case 'purchase-register': {
        const dueExpr = `GREATEST(0, COALESCE(po.balance_due, po.grand_total - COALESCE(po.amount_paid, 0)))::numeric`;
        const paidExpr = `COALESCE(po.amount_paid, 0)::numeric`;
        const paymentStatusExpr = `CASE
          WHEN po.status = 'Draft' THEN 'Draft'
          WHEN po.status = 'Cancelled' THEN 'Cancelled'
          WHEN ${dueExpr} <= 0 AND po.grand_total > 0 THEN 'Paid'
          WHEN ${paidExpr} > 0 AND ${dueExpr} > 0 THEN 'Partially Paid'
          ELSE 'Unpaid'
        END`;
        const where = `po.organization_id = $1 AND po.is_deleted = FALSE
          AND po.po_date >= $2 AND po.po_date <= $3
          AND ($4::text IS NULL OR po.code ILIKE $4 OR po.supplier_name ILIKE $4)
          AND (
            $5::text IS NULL
            OR ${paymentStatusExpr} = $5
            OR ($5 = 'Due' AND ${dueExpr} > 0 AND po.status NOT IN ('Draft', 'Cancelled'))
            OR po.status = $5
          )`;
        const params = [organizationId, p.fromDate, p.toDate, p.search, p.status];

        if (p.granularity === 'month') {
          const rawItems = (await dbConfig.query(
            `SELECT TO_CHAR(TO_TIMESTAMP(po.po_date) AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM') AS month,
                    po.purchase_order_id AS "poId",
                    poi.item_name AS "itemName",
                    CASE WHEN poi.item_type = 'spare_part' THEN 'Spare Part' ELSE 'Product' END AS "itemType",
                    COALESCE(NULLIF(poi.sku, ''), '—') AS sku,
                    poi.quantity::numeric AS quantity,
                    poi.taxable_amount::numeric AS "taxableAmount",
                    poi.tax_amount::numeric AS "taxAmount",
                    poi.line_total::numeric AS "lineTotal"
             FROM purchase_order_items poi
             INNER JOIN purchase_orders po ON po.purchase_order_id = poi.purchase_order_id
             WHERE ${where}
             ORDER BY month DESC, "lineTotal" DESC`,
            params,
          )) as Array<Record<string, ReportCellValue>>;

          const monthMap = new Map<
            string,
            {
              month: string;
              poIds: Set<string>;
              totalQty: number;
              taxableAmount: number;
              taxAmount: number;
              grandTotal: number;
              itemsMap: Map<
                string,
                {
                  itemName: string;
                  itemType: string;
                  sku: string;
                  poIds: Set<string>;
                  quantity: number;
                  taxableAmount: number;
                  taxAmount: number;
                  lineTotal: number;
                }
              >;
            }
          >();

          let grandQty = 0;
          let grandSpend = 0;

          for (const r of rawItems) {
            const month = String(r.month || 'Unknown');
            const itemName = String(r.itemName || 'Item');
            const itemType = String(r.itemType || 'Product');
            const sku = String(r.sku || '—');
            const qty = Number(r.quantity || 0);
            const taxable = Number(r.taxableAmount || 0);
            const tax = Number(r.taxAmount || 0);
            const total = Number(r.lineTotal || 0);
            const poId = String(r.poId || '');

            grandQty += qty;
            grandSpend += total;

            const mEntry = monthMap.get(month) ?? {
              month,
              poIds: new Set<string>(),
              totalQty: 0,
              taxableAmount: 0,
              taxAmount: 0,
              grandTotal: 0,
              itemsMap: new Map(),
            };
            if (poId) mEntry.poIds.add(poId);
            mEntry.totalQty += qty;
            mEntry.taxableAmount += taxable;
            mEntry.taxAmount += tax;
            mEntry.grandTotal += total;

            const itemKey = `${itemName}::${itemType}::${sku}`;
            const iEntry = mEntry.itemsMap.get(itemKey) ?? {
              itemName,
              itemType,
              sku,
              poIds: new Set<string>(),
              quantity: 0,
              taxableAmount: 0,
              taxAmount: 0,
              lineTotal: 0,
            };
            if (poId) iEntry.poIds.add(poId);
            iEntry.quantity += qty;
            iEntry.taxableAmount += taxable;
            iEntry.taxAmount += tax;
            iEntry.lineTotal += total;
            mEntry.itemsMap.set(itemKey, iEntry);

            monthMap.set(month, mEntry);
          }

          const monthRows: ReportRow[] = Array.from(monthMap.values())
            .sort((a, b) => b.month.localeCompare(a.month))
            .map((m) => {
              const children = Array.from(m.itemsMap.values())
                .sort((a, b) => b.lineTotal - a.lineTotal)
                .map((i) => ({
                  itemName: i.itemName,
                  itemType: i.itemType,
                  sku: i.sku,
                  poCount: i.poIds.size,
                  quantity: i.quantity,
                  taxableAmount: i.taxableAmount,
                  taxAmount: i.taxAmount,
                  lineTotal: i.lineTotal,
                }));
              return {
                month: m.month,
                poCount: m.poIds.size,
                uniqueProducts: children.length,
                totalQty: m.totalQty,
                taxableAmount: m.taxableAmount,
                taxAmount: m.taxAmount,
                grandTotal: m.grandTotal,
                children,
              };
            });

          return {
            rows: monthRows.slice(p.offset, p.offset + p.limit),
            totalElements: monthRows.length,
            summary: [
              { label: 'Months', value: monthRows.length, format: 'number' },
              { label: 'Total Units Purchased', value: grandQty, format: 'number' },
              { label: 'Total Purchase Spend', value: grandSpend, format: 'currency' },
            ],
            columns: [
              { key: 'month', label: 'Month', format: 'text' },
              { key: 'poCount', label: 'POs', align: 'right', format: 'number' },
              { key: 'uniqueProducts', label: 'Unique Items', align: 'right', format: 'number' },
              { key: 'totalQty', label: 'Qty Purchased', align: 'right', format: 'number' },
              { key: 'taxableAmount', label: 'Taxable', align: 'right', format: 'currency' },
              { key: 'taxAmount', label: 'GST', align: 'right', format: 'currency' },
              { key: 'grandTotal', label: 'Total Spend', align: 'right', format: 'currency' },
            ],
            childColumns: [
              { key: 'itemName', label: 'Product / Spare', format: 'text' },
              { key: 'itemType', label: 'Type', format: 'text' },
              { key: 'sku', label: 'SKU', format: 'text' },
              { key: 'poCount', label: 'POs', align: 'right', format: 'number' },
              { key: 'quantity', label: 'Qty Purchased', align: 'right', format: 'number' },
              { key: 'taxableAmount', label: 'Taxable', align: 'right', format: 'currency' },
              { key: 'taxAmount', label: 'GST', align: 'right', format: 'currency' },
              { key: 'lineTotal', label: 'Total Spend', align: 'right', format: 'currency' },
            ],
          };
        }

        const [rows, agg] = await Promise.all([
          dbConfig.query(
            `SELECT po.code, po.po_date AS "poDate", po.supplier_name AS "supplierName",
                    po.taxable_amount::numeric AS "taxableAmount", po.tax_amount::numeric AS "taxAmount",
                    po.grand_total::numeric AS "grandTotal",
                    ${paidExpr} AS "amountPaid",
                    ${dueExpr} AS "balanceDue",
                    ${paymentStatusExpr} AS status
             FROM purchase_orders po WHERE ${where}
             ORDER BY po.po_date DESC
             LIMIT $6 OFFSET $7`,
            [...params, p.limit, p.offset],
          ) as Promise<ReportRow[]>,
          dbConfig.query(
            `SELECT COUNT(*)::int AS total,
                    COALESCE(SUM(po.grand_total),0)::numeric AS "totalSpend",
                    COALESCE(SUM(${paidExpr}),0)::numeric AS "totalPaid",
                    COALESCE(SUM(${dueExpr}),0)::numeric AS "totalDue"
             FROM purchase_orders po WHERE ${where}`,
            params,
          ) as Promise<Array<Record<string, number | string>>>,
        ]);
        const a = agg[0] ?? {};
        return {
          rows,
          totalElements: Number(a.total || 0),
          summary: [
            { label: 'Purchase Orders', value: Number(a.total || 0), format: 'number' },
            { label: 'Total Spend', value: Number(a.totalSpend || 0), format: 'currency' },
            { label: 'Total Paid', value: Number(a.totalPaid || 0), format: 'currency' },
            { label: 'Total Due', value: Number(a.totalDue || 0), format: 'currency' },
          ],
        };
      }

      case 'staff-spares-consumption': {
        const where = `t.organization_id = $1
          AND t.transfer_date >= $2 AND t.transfer_date <= $3
          AND ($4::text IS NULL OR COALESCE(sm.name,'') ILIKE $4 OR COALESCE(sp.name,'') ILIKE $4)
          AND ($5::text IS NULL OR t.transfer_type = $5)`;
        const params = [organizationId, p.fromDate, p.toDate, p.search, p.status];
        const [rows, agg] = await Promise.all([
          dbConfig.query(
            `SELECT t.transfer_date AS "createdDate", COALESCE(sm.name,'Staff') AS "staffName",
                    COALESCE(sp.name,'Spare Part') AS "spareName", t.transfer_type AS "transferType",
                    t.quantity, t.target_balance AS "targetBalance"
             FROM staff_spare_transfers t
             LEFT JOIN staff_members sm ON sm.staff_member_id = t.staff_member_id
             LEFT JOIN spare_parts sp ON sp.spare_part_id = t.spare_part_id
             WHERE ${where}
             ORDER BY t.transfer_date DESC
             LIMIT $6 OFFSET $7`,
            [...params, p.limit, p.offset],
          ) as Promise<ReportRow[]>,
          dbConfig.query(
            `SELECT COUNT(*)::int AS total, COALESCE(SUM(t.quantity),0)::int AS "totalQty"
             FROM staff_spare_transfers t
             LEFT JOIN staff_members sm ON sm.staff_member_id = t.staff_member_id
             LEFT JOIN spare_parts sp ON sp.spare_part_id = t.spare_part_id
             WHERE ${where}`,
            params,
          ) as Promise<Array<Record<string, number | string>>>,
        ]);
        const a = agg[0] ?? {};
        return {
          rows,
          totalElements: Number(a.total || 0),
          summary: [
            { label: 'Transfers', value: Number(a.total || 0), format: 'number' },
            { label: 'Total Units Moved', value: Number(a.totalQty || 0), format: 'number' },
          ],
        };
      }

      case 'staff-timesheet': {
        const fromIso = toIstIsoDate(p.fromDate);
        const toIso = toIstIsoDate(p.toDate);
        const where = `l.organization_id = $1 AND l.is_deleted = FALSE
          AND l.work_date >= $2 AND l.work_date <= $3
          AND ($4::text IS NULL OR COALESCE(sm.name,'') ILIKE $4)
          AND ($5::text IS NULL OR l.status = $5)`;
        const params = [organizationId, fromIso, toIso, p.search, p.status];
        const [rows, agg] = await Promise.all([
          dbConfig.query(
            `SELECT l.work_date AS "workDate", COALESCE(sm.name,'Staff') AS "staffName",
                    COALESCE(sm.staff_type,'Staff') AS "staffType",
                    l.gross_minutes AS "grossMinutes", l.total_break_minutes AS "totalBreakMinutes",
                    l.net_minutes AS "netMinutes", l.status
             FROM staff_attendance_logs l
             LEFT JOIN staff_members sm ON sm.staff_member_id = l.staff_member_id
             WHERE ${where}
             ORDER BY l.work_date DESC, sm.name ASC
             LIMIT $6 OFFSET $7`,
            [...params, p.limit, p.offset],
          ) as Promise<ReportRow[]>,
          dbConfig.query(
            `SELECT COUNT(*)::int AS total, COALESCE(SUM(l.net_minutes),0)::int AS "totalNetMinutes"
             FROM staff_attendance_logs l
             LEFT JOIN staff_members sm ON sm.staff_member_id = l.staff_member_id
             WHERE ${where}`,
            params,
          ) as Promise<Array<Record<string, number | string>>>,
        ]);
        const a = agg[0] ?? {};
        return {
          rows,
          totalElements: Number(a.total || 0),
          summary: [
            { label: 'Log Entries', value: Number(a.total || 0), format: 'number' },
            { label: 'Total Net Minutes', value: Number(a.totalNetMinutes || 0), format: 'number' },
          ],
        };
      }

      case 'product-customer-list': {
        const unionSql = `
          SELECT soi.item_name AS "productName",
                 COALESCE(NULLIF(soi.sku, ''), '—') AS sku,
                 so.customer_name AS "customerName",
                 COALESCE(NULLIF(so.customer_phone, ''), '—') AS "customerPhone",
                 CASE
                   WHEN COALESCE(c.customer_segment, '') = 'B2B'
                     OR COALESCE(TRIM(so.customer_gstin), '') <> ''
                     OR COALESCE(TRIM(c.gstin), '') <> ''
                     THEN 'B2B'
                   ELSE 'B2C'
                 END AS "customerType",
                 'Billed' AS source,
                 soi.quantity::numeric AS quantity,
                 soi.line_total::numeric AS "totalSpent",
                 TO_CHAR(TO_TIMESTAMP(so.order_date) AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') AS "lastDate"
          FROM sales_order_items soi
          INNER JOIN sales_orders so ON so.sales_order_id = soi.sales_order_id
          LEFT JOIN customers c ON c.customer_id = so.customer_id
          WHERE soi.organization_id = $1 AND so.is_deleted = FALSE AND so.status <> 'Draft'
            AND so.order_date >= $2 AND so.order_date <= $3
          UNION ALL
          SELECT cp.product_name AS "productName",
                 COALESCE(NULLIF(cp.sku, ''), '—') AS sku,
                 COALESCE(c.name, 'Customer') AS "customerName",
                 COALESCE(NULLIF(c.phone, ''), '—') AS "customerPhone",
                 CASE
                   WHEN COALESCE(c.customer_segment, '') = 'B2B'
                     OR COALESCE(TRIM(c.gstin), '') <> ''
                     THEN 'B2B'
                   ELSE 'B2C'
                 END AS "customerType",
                 'Existing' AS source,
                 cp.quantity::numeric AS quantity,
                 cp.price::numeric AS "totalSpent",
                 COALESCE(NULLIF(cp.purchase_date, ''), TO_CHAR(TO_TIMESTAMP(cp.created_date) AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD')) AS "lastDate"
          FROM customer_products cp
          INNER JOIN customers c ON c.customer_id = cp.customer_id
          WHERE cp.organization_id = $1 AND cp.is_deleted = FALSE AND c.is_deleted = FALSE
            AND cp.product_type = 'existing'
            AND cp.created_date >= $2 AND cp.created_date <= $3
          UNION ALL
          SELECT COALESCE(NULLIF(TRIM(item->>'name'), ''), 'Historical Item') AS "productName",
                 COALESCE(NULLIF(TRIM(item->>'hsn'), ''), '—') AS sku,
                 COALESCE(NULLIF(TRIM(inv.customer_name), ''), 'Customer') AS "customerName",
                 COALESCE(NULLIF(TRIM(inv.customer_phone), ''), '—') AS "customerPhone",
                 CASE
                   WHEN COALESCE(c.customer_segment, '') = 'B2B'
                     OR COALESCE(TRIM(c.gstin), '') <> ''
                     THEN 'B2B'
                   ELSE 'B2C'
                 END AS "customerType",
                 'Historical' AS source,
                 COALESCE((item->>'quantity')::numeric, 1) AS quantity,
                 COALESCE((item->>'lineTotal')::numeric, 0) AS "totalSpent",
                 TO_CHAR(TO_TIMESTAMP(inv.invoice_date) AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') AS "lastDate"
          FROM invoices inv
          CROSS JOIN LATERAL jsonb_array_elements(COALESCE(inv.historical_line_items, '[]'::jsonb)) AS item
          LEFT JOIN customers c ON c.customer_id = inv.customer_id
          WHERE inv.organization_id = $1
            AND inv.is_deleted = FALSE
            AND inv.source_type = 'legacy_import'
            AND inv.invoice_date >= $2 AND inv.invoice_date <= $3
        `;
        const where = `($4::text IS NULL OR "productName" ILIKE $4 OR sku ILIKE $4 OR "customerName" ILIKE $4 OR "customerPhone" ILIKE $4)
          AND ($5::text IS NULL OR source = $5)
          AND ($6::text IS NULL OR "customerType" = $6)
          AND ($7::text IS NULL OR "productName" = $7)`;
        const [productOptionsRows, rawRows] = await Promise.all([
          dbConfig.query(
            `SELECT DISTINCT "productName" FROM (${unionSql}) pc
             WHERE ($4::text IS NULL OR source = $4)
               AND ($5::text IS NULL OR "customerType" = $5)
             ORDER BY "productName" ASC`,
            [organizationId, p.fromDate, p.toDate, p.segment, p.status],
          ) as Promise<Array<{ productName: string }>>,
          dbConfig.query(
            `SELECT * FROM (${unionSql}) pc WHERE ${where}
             ORDER BY "productName" ASC, "lastDate" DESC`,
            [organizationId, p.fromDate, p.toDate, p.search, p.segment, p.status, p.itemName],
          ) as Promise<Array<Record<string, ReportCellValue>>>,
        ]);

        const grouped = new Map<
          string,
          {
            productName: string;
            sku: string;
            customerKeys: Set<string>;
            quantity: number;
            totalSpent: number;
            children: Array<Record<string, ReportCellValue>>;
          }
        >();
        let totalQty = 0;
        let totalValue = 0;

        for (const r of rawRows) {
          const productName = String(r.productName || 'Product');
          const sku = String(r.sku || '—');
          const key = `${productName}::${sku}`;
          const qty = Number(r.quantity || 0);
          const val = Number(r.totalSpent || 0);
          totalQty += qty;
          totalValue += val;

          const entry = grouped.get(key) ?? {
            productName,
            sku,
            customerKeys: new Set<string>(),
            quantity: 0,
            totalSpent: 0,
            children: [],
          };
          entry.customerKeys.add(`${String(r.customerName)}::${String(r.customerPhone)}`);
          entry.quantity += qty;
          entry.totalSpent += val;
          entry.children.push({
            customerName: r.customerName ?? 'Customer',
            customerPhone: r.customerPhone ?? '—',
            customerType: r.customerType ?? 'B2C',
            source: r.source ?? 'Billed',
            quantity: qty,
            totalSpent: val,
            lastDate: r.lastDate ?? '—',
          });
          grouped.set(key, entry);
        }

        const allProductRows: ReportRow[] = Array.from(grouped.values())
          .sort((a, b) => b.totalSpent - a.totalSpent)
          .map((g) => ({
            productName: g.productName,
            sku: g.sku,
            customersCount: g.customerKeys.size,
            quantity: g.quantity,
            totalSpent: g.totalSpent,
            children: g.children,
          }));

        return {
          rows: allProductRows.slice(p.offset, p.offset + p.limit),
          totalElements: allProductRows.length,
          summary: [
            { label: 'Products', value: allProductRows.length, format: 'number' },
            { label: 'Total Units', value: totalQty, format: 'number' },
            { label: 'Total Value', value: totalValue, format: 'currency' },
          ],
          filterOptions: {
            itemNames: productOptionsRows.map((row) => row.productName).filter(Boolean),
          },
          childColumns: [
            { key: 'customerName', label: 'Customer', format: 'text' },
            { key: 'customerPhone', label: 'Phone', format: 'text' },
            { key: 'customerType', label: 'Customer Type', format: 'status' },
            { key: 'source', label: 'Source', format: 'status' },
            { key: 'quantity', label: 'Qty', align: 'right', format: 'number' },
            { key: 'totalSpent', label: 'Total Value', align: 'right', format: 'currency' },
            { key: 'lastDate', label: 'Last Date', format: 'text' },
          ],
        };
      }

      case 'monthly-products-sold': {
        const baseWhere = `soi.organization_id = $1 AND so.is_deleted = FALSE AND so.status <> 'Draft'
          AND so.order_date >= $2 AND so.order_date <= $3`;
        const [itemOptionsRows, rawRows] = await Promise.all([
          dbConfig.query(
            `SELECT DISTINCT soi.item_name AS "itemName"
             FROM sales_order_items soi
             INNER JOIN sales_orders so ON so.sales_order_id = soi.sales_order_id
             WHERE ${baseWhere}
             ORDER BY soi.item_name ASC`,
            [organizationId, p.fromDate, p.toDate],
          ) as Promise<Array<{ itemName: string }>>,
          dbConfig.query(
            `SELECT TO_CHAR(TO_TIMESTAMP(so.order_date) AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM') AS month,
                    soi.item_name AS "itemName",
                    CASE soi.item_type
                      WHEN 'product' THEN 'Product'
                      WHEN 'spare_part' THEN 'Spare Part'
                      WHEN 'service' THEN 'Service'
                      ELSE INITCAP(REPLACE(soi.item_type, '_', ' '))
                    END AS "itemType",
                    so.sales_order_id AS "salesOrderId",
                    so.code AS "orderCode",
                    so.order_date AS "orderDate",
                    so.customer_name AS "customerName",
                    COALESCE(NULLIF(so.customer_phone, ''), '—') AS "customerPhone",
                    soi.quantity::numeric AS quantity,
                    soi.line_total::numeric AS revenue,
                    so.status AS status
             FROM sales_order_items soi
             INNER JOIN sales_orders so ON so.sales_order_id = soi.sales_order_id
             WHERE ${baseWhere}
               AND ($4::text IS NULL OR soi.item_name ILIKE $4 OR COALESCE(soi.sku,'') ILIKE $4 OR so.code ILIKE $4 OR so.customer_name ILIKE $4)
               AND ($5::text IS NULL OR soi.item_name = $5)
             ORDER BY month DESC, so.order_date DESC, so.code DESC`,
            [organizationId, p.fromDate, p.toDate, p.search, p.itemName],
          ) as Promise<Array<Record<string, ReportCellValue>>>,
        ]);

        const grouped = new Map<
          string,
          {
            month: string;
            itemName: string;
            itemType: string;
            orderIds: Set<string>;
            quantity: number;
            revenue: number;
            children: Array<Record<string, ReportCellValue>>;
          }
        >();

        let totalUnits = 0;
        let totalRevenue = 0;

        for (const r of rawRows) {
          const month = String(r.month || 'Unknown');
          const itemName = String(r.itemName || 'Item');
          const itemType = String(r.itemType || 'Product');
          const key = `${month}::${itemName}::${itemType}`;
          const qty = Number(r.quantity || 0);
          const rev = Number(r.revenue || 0);
          totalUnits += qty;
          totalRevenue += rev;

          const entry = grouped.get(key) ?? {
            month,
            itemName,
            itemType,
            orderIds: new Set<string>(),
            quantity: 0,
            revenue: 0,
            children: [],
          };
          if (r.salesOrderId) {
            entry.orderIds.add(String(r.salesOrderId));
          }
          entry.quantity += qty;
          entry.revenue += rev;
          entry.children.push({
            orderCode: r.orderCode ?? '—',
            orderDate: r.orderDate ?? null,
            customerName: r.customerName ?? 'Customer',
            customerPhone: r.customerPhone ?? '—',
            quantity: qty,
            revenue: rev,
            status: r.status ?? 'Completed',
          });
          grouped.set(key, entry);
        }

        const allMonthlyRows: ReportRow[] = Array.from(grouped.values())
          .sort((a, b) => b.month.localeCompare(a.month) || b.revenue - a.revenue)
          .map((g) => ({
            month: g.month,
            itemName: g.itemName,
            itemType: g.itemType,
            ordersCount: g.orderIds.size,
            quantity: g.quantity,
            revenue: g.revenue,
            children: g.children,
          }));

        return {
          rows: allMonthlyRows.slice(p.offset, p.offset + p.limit),
          totalElements: allMonthlyRows.length,
          summary: [
            { label: 'Product-Month Rows', value: allMonthlyRows.length, format: 'number' },
            { label: 'Total Units Sold', value: totalUnits, format: 'number' },
            { label: 'Total Revenue', value: totalRevenue, format: 'currency' },
          ],
          filterOptions: {
            itemNames: itemOptionsRows.map((row) => row.itemName).filter(Boolean),
          },
          childColumns: [
            { key: 'orderCode', label: 'Order / Invoice #', format: 'text' },
            { key: 'orderDate', label: 'Order Date', format: 'date' },
            { key: 'customerName', label: 'Customer', format: 'text' },
            { key: 'customerPhone', label: 'Phone', format: 'text' },
            { key: 'quantity', label: 'Qty Sold', align: 'right', format: 'number' },
            { key: 'revenue', label: 'Amount', align: 'right', format: 'currency' },
            { key: 'status', label: 'Status', format: 'status' },
          ],
        };
      }

      case 'referral-source-customers': {
        const sourceExpr = `CASE WHEN c.customer_source_type = 'referral' OR r.referral_id IS NOT NULL THEN 'Referral' ELSE COALESCE(src.name, 'Direct') END`;
        const referrerExpr = `COALESCE(NULLIF(TRIM(r.name), ''), '—')`;

        if (p.granularity === 'detail') {
          const where = `c.organization_id = $1 AND c.is_deleted = FALSE
            AND c.created_date >= $2 AND c.created_date <= $3
            AND ($4::text IS NULL OR c.name ILIKE $4 OR c.phone ILIKE $4 OR ${sourceExpr} ILIKE $4 OR COALESCE(r.name,'') ILIKE $4)`;
          const params = [organizationId, p.fromDate, p.toDate, p.search];
          const rawRows = (await dbConfig.query(
            `SELECT c.code, c.name, COALESCE(NULLIF(c.phone, ''), '—') AS phone,
                    ${sourceExpr} AS "sourceName",
                    ${referrerExpr} AS "referrerName",
                    c.created_date AS "createdDate"
             FROM customers c
             LEFT JOIN lead_sources src ON src.lead_source_id = c.customer_source_id
             LEFT JOIN referrals r ON r.referral_id = c.referral_id
             WHERE ${where}
             ORDER BY c.created_date DESC`,
            params,
          )) as Array<Record<string, ReportCellValue>>;

          const sourceMap = new Map<
            string,
            {
              sourceName: string;
              referrerName: string;
              customersCount: number;
              children: Array<Record<string, ReportCellValue>>;
            }
          >();

          for (const r of rawRows) {
            const sourceName = String(r.sourceName || 'Direct');
            const referrerName = String(r.referrerName || '—');
            const key = `${sourceName}::${referrerName}`;
            const entry = sourceMap.get(key) ?? {
              sourceName,
              referrerName,
              customersCount: 0,
              children: [],
            };
            entry.customersCount += 1;
            entry.children.push({
              code: r.code ?? '—',
              name: r.name ?? 'Customer',
              phone: r.phone ?? '—',
              createdDate: r.createdDate ?? null,
            });
            sourceMap.set(key, entry);
          }

          const allSourceRows: ReportRow[] = Array.from(sourceMap.values())
            .sort((a, b) => b.customersCount - a.customersCount || a.sourceName.localeCompare(b.sourceName))
            .map((g) => ({
              sourceName: g.sourceName,
              referrerName: g.referrerName,
              customersCount: g.customersCount,
              children: g.children,
            }));

          return {
            rows: allSourceRows.slice(p.offset, p.offset + p.limit),
            totalElements: allSourceRows.length,
            summary: [
              { label: 'Sources / Referrals', value: allSourceRows.length, format: 'number' },
              { label: 'Total Customers Added', value: rawRows.length, format: 'number' },
            ],
            columns: [
              { key: 'sourceName', label: 'Source (Walk-in / Website / etc.)', format: 'text' },
              { key: 'referrerName', label: 'Referral Person', format: 'text' },
              { key: 'customersCount', label: 'Total Added', align: 'right', format: 'number' },
            ],
            childColumns: [
              { key: 'code', label: 'Customer #', format: 'text' },
              { key: 'name', label: 'Customer Name', format: 'text' },
              { key: 'phone', label: 'Phone', format: 'text' },
              { key: 'createdDate', label: 'Onboarded', format: 'date' },
            ],
          };
        }

        const where = `c.organization_id = $1 AND c.is_deleted = FALSE
          AND c.created_date >= $2 AND c.created_date <= $3
          AND ($4::text IS NULL OR ${sourceExpr} ILIKE $4 OR COALESCE(r.name,'') ILIKE $4)`;
        const params = [organizationId, p.fromDate, p.toDate, p.search];
        const rawRows = (await dbConfig.query(
          `SELECT TO_CHAR(TO_TIMESTAMP(c.created_date) AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM') AS month,
                  CASE
                    WHEN (c.customer_source_type = 'referral' OR r.referral_id IS NOT NULL) AND NULLIF(TRIM(r.name), '') IS NOT NULL
                      THEN 'Referral — ' || TRIM(r.name)
                    ELSE ${sourceExpr}
                  END AS "sourceName",
                  COUNT(*)::int AS "customersCount"
           FROM customers c
           LEFT JOIN lead_sources src ON src.lead_source_id = c.customer_source_id
           LEFT JOIN referrals r ON r.referral_id = c.referral_id
           WHERE ${where}
           GROUP BY month, "sourceName"
           ORDER BY month DESC, "customersCount" DESC`,
          params,
        )) as Array<{ month: string; sourceName: string; customersCount: number }>;

        const monthMap = new Map<
          string,
          {
            month: string;
            customersCount: number;
            children: Array<Record<string, ReportCellValue>>;
          }
        >();
        let totalCustomers = 0;

        for (const r of rawRows) {
          const cnt = Number(r.customersCount || 0);
          totalCustomers += cnt;
          const entry = monthMap.get(r.month) ?? {
            month: r.month,
            customersCount: 0,
            children: [],
          };
          entry.customersCount += cnt;
          entry.children.push({
            sourceName: r.sourceName,
            customersCount: cnt,
          });
          monthMap.set(r.month, entry);
        }

        const allMonthRows: ReportRow[] = Array.from(monthMap.values()).map((m) => ({
          month: m.month,
          customersCount: m.customersCount,
          sourcesSummary: m.children
            .map((ch) => `${String(ch.sourceName)} (${Number(ch.customersCount)})`)
            .join(', '),
          children: m.children,
        }));

        return {
          rows: allMonthRows.slice(p.offset, p.offset + p.limit),
          totalElements: allMonthRows.length,
          summary: [
            { label: 'Months', value: allMonthRows.length, format: 'number' },
            { label: 'Customers Added', value: totalCustomers, format: 'number' },
          ],
          childColumns: [
            { key: 'sourceName', label: 'Referral / Source', format: 'text' },
            { key: 'customersCount', label: 'Customers Added', align: 'right', format: 'number' },
          ],
        };
      }

      case 'monthly-profit-loss': {
        const fromIso = toIstIsoDate(p.fromDate);
        const toIso = toIstIsoDate(p.toDate);
        const params = [organizationId, p.fromDate, p.toDate, fromIso, toIso];
        const [rows, detailRows] = await Promise.all([
          dbConfig.query(
            `WITH sales_m AS (
               SELECT TO_CHAR(TO_TIMESTAMP(order_date) AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM') AS month,
                      COALESCE(SUM(grand_total), 0)::numeric AS sales
               FROM sales_orders
               WHERE organization_id = $1 AND is_deleted = FALSE AND status <> 'Draft'
                 AND order_date >= $2 AND order_date <= $3
               GROUP BY month
             ),
             returns_m AS (
               SELECT TO_CHAR(TO_TIMESTAMP(return_date) AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM') AS month,
                      COALESCE(SUM(total_return_amount), 0)::numeric AS returns
               FROM sales_returns
               WHERE organization_id = $1 AND is_deleted = FALSE
                 AND return_date >= $2 AND return_date <= $3
               GROUP BY month
             ),
             purchase_m AS (
               SELECT TO_CHAR(TO_TIMESTAMP(po_date) AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM') AS month,
                      COALESCE(SUM(grand_total), 0)::numeric AS purchases
               FROM purchase_orders
               WHERE organization_id = $1 AND is_deleted = FALSE
                 AND po_date >= $2 AND po_date <= $3
               GROUP BY month
             ),
             expense_m AS (
               SELECT SUBSTRING(expense_date, 1, 7) AS month,
                      COALESCE(SUM(amount), 0)::numeric AS expenses
               FROM expenses
               WHERE organization_id = $1
                 AND expense_date >= $4 AND expense_date <= $5
               GROUP BY month
             ),
             months AS (
               SELECT month FROM sales_m
               UNION SELECT month FROM returns_m
               UNION SELECT month FROM purchase_m
               UNION SELECT month FROM expense_m
             )
             SELECT m.month,
                    COALESCE(s.sales, 0)::numeric AS "salesInvoiced",
                    COALESCE(r.returns, 0)::numeric AS "salesReturns",
                    COALESCE(pu.purchases, 0)::numeric AS "purchaseSpend",
                    COALESCE(ex.expenses, 0)::numeric AS "expensesTotal",
                    (COALESCE(s.sales, 0) - COALESCE(r.returns, 0) - COALESCE(pu.purchases, 0) - COALESCE(ex.expenses, 0))::numeric AS "netProfit",
                    CASE WHEN COALESCE(s.sales, 0) > 0
                      THEN ROUND(((COALESCE(s.sales, 0) - COALESCE(r.returns, 0) - COALESCE(pu.purchases, 0) - COALESCE(ex.expenses, 0)) / s.sales) * 100, 1)
                      ELSE 0
                    END::numeric AS "marginPct"
             FROM months m
             LEFT JOIN sales_m s ON s.month = m.month
             LEFT JOIN returns_m r ON r.month = m.month
             LEFT JOIN purchase_m pu ON pu.month = m.month
             LEFT JOIN expense_m ex ON ex.month = m.month
             ORDER BY m.month DESC`,
            params,
          ) as Promise<ReportRow[]>,
          dbConfig.query(
            `SELECT * FROM (
               SELECT TO_CHAR(TO_TIMESTAMP(order_date) AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM') AS month,
                      'Sale' AS "entryType",
                      code,
                      TO_CHAR(TO_TIMESTAMP(order_date) AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') AS "txDate",
                      customer_name AS party,
                      grand_total::numeric AS amount
               FROM sales_orders
               WHERE organization_id = $1 AND is_deleted = FALSE AND status <> 'Draft'
                 AND order_date >= $2 AND order_date <= $3
               UNION ALL
               SELECT TO_CHAR(TO_TIMESTAMP(return_date) AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM') AS month,
                      'Return' AS "entryType",
                      code,
                      TO_CHAR(TO_TIMESTAMP(return_date) AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') AS "txDate",
                      customer_name AS party,
                      total_return_amount::numeric AS amount
               FROM sales_returns
               WHERE organization_id = $1 AND is_deleted = FALSE
                 AND return_date >= $2 AND return_date <= $3
               UNION ALL
               SELECT TO_CHAR(TO_TIMESTAMP(po_date) AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM') AS month,
                      'Purchase' AS "entryType",
                      code,
                      TO_CHAR(TO_TIMESTAMP(po_date) AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') AS "txDate",
                      supplier_name AS party,
                      grand_total::numeric AS amount
               FROM purchase_orders
               WHERE organization_id = $1 AND is_deleted = FALSE
                 AND po_date >= $2 AND po_date <= $3
               UNION ALL
               SELECT SUBSTRING(expense_date, 1, 7) AS month,
                      'Expense' AS "entryType",
                      code,
                      expense_date AS "txDate",
                      expense_category || COALESCE(' — ' || NULLIF(TRIM(paid_to), ''), '') AS party,
                      amount::numeric AS amount
               FROM expenses
               WHERE organization_id = $1
                 AND expense_date >= $4 AND expense_date <= $5
             ) t
             ORDER BY "txDate" DESC, code DESC`,
            params,
          ) as Promise<Array<Record<string, ReportCellValue>>>,
        ]);

        const childrenByMonth = new Map<string, Array<Record<string, ReportCellValue>>>();
        for (const d of detailRows) {
          const m = String(d.month || 'Unknown');
          const list = childrenByMonth.get(m) ?? [];
          list.push({
            entryType: d.entryType ?? 'Sale',
            code: d.code ?? '—',
            txDate: d.txDate ?? '—',
            party: d.party ?? '—',
            amount: Number(d.amount || 0),
          });
          childrenByMonth.set(m, list);
        }

        const rowsWithChildren: ReportRow[] = rows.map((r) => ({
          ...r,
          children: childrenByMonth.get(String(r.month || '')) ?? [],
        }));

        const totals = rowsWithChildren.reduce<{
          sales: number;
          purchases: number;
          expenses: number;
          profit: number;
        }>(
          (acc, r) => ({
            sales: acc.sales + Number(r.salesInvoiced || 0),
            purchases: acc.purchases + Number(r.purchaseSpend || 0),
            expenses: acc.expenses + Number(r.expensesTotal || 0),
            profit: acc.profit + Number(r.netProfit || 0),
          }),
          { sales: 0, purchases: 0, expenses: 0, profit: 0 },
        );
        const paged = rowsWithChildren.slice(p.offset, p.offset + p.limit);
        return {
          rows: paged,
          totalElements: rowsWithChildren.length,
          summary: [
            { label: 'Total Sales', value: totals.sales, format: 'currency' },
            { label: 'Total Purchases', value: totals.purchases, format: 'currency' },
            { label: 'Total Expenses', value: totals.expenses, format: 'currency' },
            { label: 'Net Profit', value: totals.profit, format: 'currency' },
          ],
          childColumns: [
            { key: 'entryType', label: 'Type', format: 'status' },
            { key: 'code', label: 'Voucher / Doc #', format: 'text' },
            { key: 'txDate', label: 'Date', format: 'text' },
            { key: 'party', label: 'Party / Category', format: 'text' },
            { key: 'amount', label: 'Amount', align: 'right', format: 'currency' },
          ],
        };
      }

      case 'customer-master-directory': {
        const typeExpr = `CASE WHEN COALESCE(c.customer_segment, '') = 'B2B' OR COALESCE(TRIM(c.gstin), '') <> '' THEN 'B2B' ELSE 'B2C' END`;
        const statusExpr = `COALESCE(NULLIF(TRIM(c.status), ''), 'Active')`;
        const hasAmcExpr = `EXISTS (SELECT 1 FROM customer_amc_contracts a WHERE a.customer_id = c.customer_id AND a.organization_id = $1 AND a.is_deleted = FALSE)`;
        const hasWarrantyExpr = `EXISTS (SELECT 1 FROM customer_products cp WHERE cp.customer_id = c.customer_id AND cp.organization_id = $1 AND cp.is_deleted = FALSE AND COALESCE(cp.warranty_end_date,'') <> '')`;
        const hasProductExpr = `(
          EXISTS (SELECT 1 FROM customer_products cp WHERE cp.customer_id = c.customer_id AND cp.organization_id = $1 AND cp.is_deleted = FALSE AND cp.product_name = $7)
          OR EXISTS (
            SELECT 1 FROM sales_order_items soi
            INNER JOIN sales_orders so ON so.sales_order_id = soi.sales_order_id
            WHERE so.customer_id = c.customer_id AND so.organization_id = $1
              AND so.is_deleted = FALSE AND so.status <> 'Draft'
              AND soi.item_type = 'product' AND soi.item_name = $7
          )
        )`;

        const where = `c.organization_id = $1 AND c.is_deleted = FALSE
          AND c.created_date >= $2 AND c.created_date <= $3
          AND ($4::text IS NULL OR c.code ILIKE $4 OR c.name ILIKE $4 OR c.phone ILIKE $4)
          AND ($5::text IS NULL OR ${statusExpr} = $5)
          AND ($6::text IS NULL OR ${typeExpr} = $6)
          AND ($7::text IS NULL OR ${hasProductExpr})
          AND (
            $8::text IS NULL
            OR ($8 = 'AMC' AND ${hasAmcExpr})
            OR ($8 = 'Warranty' AND ${hasWarrantyExpr})
          )`;

        const productOptionsPromise = dbConfig.query(
          `SELECT DISTINCT name AS "itemName" FROM (
             SELECT cp.product_name AS name
             FROM customer_products cp
             WHERE cp.organization_id = $1 AND cp.is_deleted = FALSE AND COALESCE(TRIM(cp.product_name), '') <> ''
             UNION
             SELECT soi.item_name AS name
             FROM sales_order_items soi
             INNER JOIN sales_orders so ON so.sales_order_id = soi.sales_order_id
             WHERE soi.organization_id = $1 AND so.is_deleted = FALSE AND so.status <> 'Draft'
               AND soi.item_type = 'product' AND COALESCE(TRIM(soi.item_name), '') <> ''
           ) prod
           ORDER BY name ASC`,
          [organizationId],
        ) as Promise<Array<{ itemName: string }>>;

        const filterParams = [
          organizationId,
          p.fromDate,
          p.toDate,
          p.search,
          p.status,
          p.customerType,
          p.itemName,
          p.segment,
        ];

        if (p.granularity === 'month') {
          const [productOptionsRows, rawRows] = await Promise.all([
            productOptionsPromise,
            dbConfig.query(
              `SELECT TO_CHAR(TO_TIMESTAMP(c.created_date) AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM') AS month,
                      c.code, c.name, COALESCE(NULLIF(c.phone, ''), '—') AS phone,
                      ${typeExpr} AS "customerType",
                      ${statusExpr} AS status,
                      CASE
                        WHEN c.customer_source_type = 'referral' OR r.referral_id IS NOT NULL
                          THEN COALESCE('Referral — ' || NULLIF(TRIM(r.name), ''), 'Referral')
                        ELSE COALESCE(src.name, 'Direct')
                      END AS "sourceName",
                      (SELECT COUNT(*)::int FROM customer_amc_contracts a WHERE a.customer_id = c.customer_id AND a.organization_id = $1 AND a.is_deleted = FALSE) AS "amcCount",
                      (SELECT COUNT(*)::int FROM customer_products cp WHERE cp.customer_id = c.customer_id AND cp.organization_id = $1 AND cp.is_deleted = FALSE AND COALESCE(cp.warranty_end_date,'') <> '') AS "warrantyCount",
                      c.created_date AS "createdDate"
               FROM customers c
               LEFT JOIN lead_sources src ON src.lead_source_id = c.customer_source_id
               LEFT JOIN referrals r ON r.referral_id = c.referral_id
               WHERE ${where}
               ORDER BY c.created_date DESC`,
              filterParams,
            ) as Promise<Array<Record<string, ReportCellValue>>>,
          ]);

          const monthMap = new Map<
            string,
            {
              month: string;
              newCustomers: number;
              b2bCount: number;
              b2cCount: number;
              activeCount: number;
              amcCustomers: number;
              warrantyCustomers: number;
              children: Array<Record<string, ReportCellValue>>;
            }
          >();

          for (const r of rawRows) {
            const month = String(r.month || 'Unknown');
            const amcCount = Number(r.amcCount || 0);
            const warrantyCount = Number(r.warrantyCount || 0);
            const isB2b = String(r.customerType || 'B2C') === 'B2B';
            const isActive = String(r.status || 'Active').toLowerCase() === 'active';

            const entry = monthMap.get(month) ?? {
              month,
              newCustomers: 0,
              b2bCount: 0,
              b2cCount: 0,
              activeCount: 0,
              amcCustomers: 0,
              warrantyCustomers: 0,
              children: [],
            };
            entry.newCustomers += 1;
            if (isB2b) entry.b2bCount += 1;
            else entry.b2cCount += 1;
            if (isActive) entry.activeCount += 1;
            if (amcCount > 0) entry.amcCustomers += 1;
            if (warrantyCount > 0) entry.warrantyCustomers += 1;
            entry.children.push({
              code: r.code ?? '—',
              name: r.name ?? 'Customer',
              phone: r.phone ?? '—',
              customerType: r.customerType ?? 'B2C',
              status: r.status ?? 'Active',
              sourceName: r.sourceName ?? 'Direct',
              amcCount,
              warrantyCount,
              createdDate: r.createdDate ?? null,
            });
            monthMap.set(month, entry);
          }

          const monthRows: ReportRow[] = Array.from(monthMap.values()).sort((a, b) =>
            b.month.localeCompare(a.month),
          );

          return {
            rows: monthRows.slice(p.offset, p.offset + p.limit),
            totalElements: monthRows.length,
            summary: [
              { label: 'Months', value: monthRows.length, format: 'number' },
              { label: 'Total Customers', value: rawRows.length, format: 'number' },
            ],
            filterOptions: {
              itemNames: productOptionsRows.map((row) => row.itemName).filter(Boolean),
            },
            columns: [
              { key: 'month', label: 'Month', format: 'text' },
              { key: 'newCustomers', label: 'Customers Added', align: 'right', format: 'number' },
              { key: 'b2bCount', label: 'B2B', align: 'right', format: 'number' },
              { key: 'b2cCount', label: 'B2C', align: 'right', format: 'number' },
              { key: 'activeCount', label: 'Active', align: 'right', format: 'number' },
              { key: 'amcCustomers', label: 'With AMC', align: 'right', format: 'number' },
              { key: 'warrantyCustomers', label: 'With Warranty', align: 'right', format: 'number' },
            ],
            childColumns: [
              { key: 'code', label: 'Customer #', format: 'text' },
              { key: 'name', label: 'Name', format: 'text' },
              { key: 'phone', label: 'Phone', format: 'text' },
              { key: 'customerType', label: 'Type', format: 'status' },
              { key: 'status', label: 'Status', format: 'status' },
              { key: 'sourceName', label: 'Source', format: 'text' },
              { key: 'amcCount', label: 'AMCs', align: 'right', format: 'number' },
              { key: 'warrantyCount', label: 'Warranties', align: 'right', format: 'number' },
              { key: 'createdDate', label: 'Onboarded', format: 'date' },
            ],
          };
        }

        const [productOptionsRows, rows, agg] = await Promise.all([
          productOptionsPromise,
          dbConfig.query(
            `SELECT c.code, c.name, COALESCE(NULLIF(c.phone, ''), '—') AS phone,
                    ${typeExpr} AS "customerType",
                    ${statusExpr} AS status,
                    CASE
                      WHEN c.customer_source_type = 'referral' OR r.referral_id IS NOT NULL
                        THEN COALESCE('Referral — ' || NULLIF(TRIM(r.name), ''), 'Referral')
                      ELSE COALESCE(src.name, 'Direct')
                    END AS "sourceName",
                    (SELECT COUNT(*)::int FROM customer_amc_contracts a WHERE a.customer_id = c.customer_id AND a.organization_id = $1 AND a.is_deleted = FALSE) AS "amcCount",
                    (SELECT COUNT(*)::int FROM customer_products cp WHERE cp.customer_id = c.customer_id AND cp.organization_id = $1 AND cp.is_deleted = FALSE AND COALESCE(cp.warranty_end_date,'') <> '') AS "warrantyCount",
                    c.created_date AS "createdDate"
             FROM customers c
             LEFT JOIN lead_sources src ON src.lead_source_id = c.customer_source_id
             LEFT JOIN referrals r ON r.referral_id = c.referral_id
             WHERE ${where}
             ORDER BY c.created_date DESC
             LIMIT $9 OFFSET $10`,
            [...filterParams, p.limit, p.offset],
          ) as Promise<ReportRow[]>,
          dbConfig.query(
            `SELECT COUNT(*)::int AS total FROM customers c WHERE ${where}`,
            filterParams,
          ) as Promise<Array<{ total: number }>>,
        ]);
        const total = Number(agg[0]?.total || 0);
        return {
          rows,
          totalElements: total,
          summary: [{ label: 'Matching Customers', value: total, format: 'number' }],
          filterOptions: {
            itemNames: productOptionsRows.map((row) => row.itemName).filter(Boolean),
          },
        };
      }

      case 'monthly-services-worth': {
        const fromIso = toIstIsoDate(p.fromDate);
        const toIso = toIstIsoDate(p.toDate);
        const where = `csr.organization_id = $1
          AND csr.scheduled_date >= $2 AND csr.scheduled_date <= $3
          AND ($4::text IS NULL OR csr.service_type ILIKE $4 OR csr.service_category ILIKE $4 OR csr.request_number ILIKE $4 OR COALESCE(c.name,'') ILIKE $4)
          AND ($5::text IS NULL OR csr.service_type = $5)`;
        const rawRows = (await dbConfig.query(
          `SELECT SUBSTRING(csr.scheduled_date, 1, 7) AS month,
                  csr.service_type AS "serviceType",
                  csr.request_number AS "requestNumber",
                  csr.scheduled_date AS "scheduledDate",
                  COALESCE(c.name, 'Customer') AS "customerName",
                  COALESCE(NULLIF(TRIM(csr.technician_name), ''), 'Unassigned') AS "technicianName",
                  csr.status,
                  COALESCE(csr.total_charges, 0)::numeric AS "totalCharges",
                  COALESCE(csr.customer_paid_amount, 0)::numeric AS "collectedAmount"
           FROM customer_service_requests csr
           LEFT JOIN customers c ON c.customer_id = csr.customer_id
           WHERE ${where}
           ORDER BY csr.scheduled_date DESC, csr.request_number DESC`,
          [organizationId, fromIso, toIso, p.search, p.segment],
        )) as Array<Record<string, ReportCellValue>>;

        const grouped = new Map<
          string,
          {
            month: string;
            serviceType: string;
            totalCalls: number;
            completedCalls: number;
            totalWorth: number;
            collectedAmount: number;
            children: Array<Record<string, ReportCellValue>>;
          }
        >();

        let totalCalls = 0;
        let completedCalls = 0;
        let totalWorth = 0;
        let collectedAmount = 0;

        for (const r of rawRows) {
          const month = String(r.month || 'Unknown');
          const serviceType = String(r.serviceType || 'Service');
          const key = `${month}::${serviceType}`;
          const st = String(r.status || 'Scheduled');
          const charges = Number(r.totalCharges || 0);
          const collected = Number(r.collectedAmount || 0);

          totalCalls += 1;
          if (st === 'Completed') completedCalls += 1;
          totalWorth += charges;
          collectedAmount += collected;

          const entry = grouped.get(key) ?? {
            month,
            serviceType,
            totalCalls: 0,
            completedCalls: 0,
            totalWorth: 0,
            collectedAmount: 0,
            children: [],
          };
          entry.totalCalls += 1;
          if (st === 'Completed') entry.completedCalls += 1;
          entry.totalWorth += charges;
          entry.collectedAmount += collected;
          entry.children.push({
            requestNumber: r.requestNumber ?? '—',
            scheduledDate: r.scheduledDate ?? '—',
            customerName: r.customerName ?? 'Customer',
            technicianName: r.technicianName ?? 'Unassigned',
            status: st,
            totalCharges: charges,
            collectedAmount: collected,
          });
          grouped.set(key, entry);
        }

        const allRows: ReportRow[] = Array.from(grouped.values()).sort(
          (a, b) => b.month.localeCompare(a.month) || b.totalWorth - a.totalWorth,
        );

        return {
          rows: allRows.slice(p.offset, p.offset + p.limit),
          totalElements: allRows.length,
          summary: [
            { label: 'Total Calls', value: totalCalls, format: 'number' },
            { label: 'Completed', value: completedCalls, format: 'number' },
            { label: 'Total Service Worth', value: totalWorth, format: 'currency' },
            { label: 'Collected', value: collectedAmount, format: 'currency' },
          ],
          childColumns: [
            { key: 'requestNumber', label: 'Request #', format: 'text' },
            { key: 'scheduledDate', label: 'Scheduled Date', format: 'text' },
            { key: 'customerName', label: 'Customer', format: 'text' },
            { key: 'technicianName', label: 'Technician', format: 'text' },
            { key: 'status', label: 'Status', format: 'status' },
            { key: 'totalCharges', label: 'Charges', align: 'right', format: 'currency' },
            { key: 'collectedAmount', label: 'Collected', align: 'right', format: 'currency' },
          ],
        };
      }

      case 'amc-renewal-pipeline': {
        const todayIso = toIstIsoDate(unixSeconds());
        const plus90Iso = toIstIsoDate(unixSeconds() + 90 * 86400);
        const rawRows = (await dbConfig.query(
          `SELECT amc.contract_number AS "contractNumber",
                  COALESCE(c.name, 'Customer') AS "customerName",
                  COALESCE(NULLIF(c.phone, ''), '—') AS "customerPhone",
                  COALESCE(ap.name, 'AMC Plan') AS "planName",
                  amc.end_date AS "endDate",
                  GREATEST(0, (amc.end_date::date - $2::date))::int AS "daysLeft",
                  amc.grand_total::numeric AS "grandTotal",
                  amc.status,
                  EXISTS (
                    SELECT 1 FROM customer_amc_contracts newer
                    WHERE newer.organization_id = amc.organization_id
                      AND newer.is_deleted = FALSE
                      AND newer.customer_id = amc.customer_id
                      AND newer.amc_contract_id <> amc.amc_contract_id
                      AND (newer.start_date >= amc.end_date OR newer.created_date > amc.created_date)
                  ) AS "isRenewed"
           FROM customer_amc_contracts amc
           LEFT JOIN customers c ON c.customer_id = amc.customer_id
           LEFT JOIN amc_plans ap ON ap.amc_plan_id = amc.amc_plan_id
           WHERE amc.organization_id = $1
             AND amc.is_deleted = FALSE
             AND amc.created_date >= $4 AND amc.created_date <= $5
             AND COALESCE(NULLIF(TRIM(amc.end_date), ''), '') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
             AND ($3::text IS NULL OR amc.contract_number ILIKE $3 OR COALESCE(c.name,'') ILIKE $3 OR COALESCE(c.phone,'') ILIKE $3)
           ORDER BY amc.end_date DESC`,
          [organizationId, todayIso, p.search, p.fromDate, p.toDate],
        )) as Array<Record<string, unknown>>;

        const filtered: ReportRow[] = [];
        let upcomingCount = 0;
        let expiredCount = 0;
        let renewedCount = 0;
        let totalValue = 0;

        for (const r of rawRows) {
          const endDate = String(r.endDate || '');
          const status = String(r.status || 'Active');
          const isRenewed = Boolean(r.isRenewed);
          const val = Number(r.grandTotal || 0);
          const isUpcoming = status === 'Active' && endDate >= todayIso && endDate <= plus90Iso;
          const isExpiredNotRenewed =
            !isRenewed && (status === 'Expired' || (status === 'Active' && endDate < todayIso));

          const renewalStatus = isRenewed
            ? 'Renewed'
            : isExpiredNotRenewed
              ? 'Expired (Not Renewed)'
              : isUpcoming
                ? 'Upcoming (90d)'
                : 'Active';

          if (isUpcoming) upcomingCount += 1;
          if (isExpiredNotRenewed) expiredCount += 1;
          if (isRenewed) renewedCount += 1;

          if (p.segment && renewalStatus !== p.segment) continue;
          if (!p.segment && renewalStatus === 'Active') continue;

          totalValue += val;
          filtered.push({
            contractNumber: String(r.contractNumber || '—'),
            customerName: String(r.customerName || 'Customer'),
            customerPhone: String(r.customerPhone || '—'),
            planName: String(r.planName || 'AMC Plan'),
            endDate,
            daysLeft: Number(r.daysLeft || 0),
            grandTotal: val,
            renewalStatus,
          });
        }

        if (p.granularity === 'month') {
          const monthMap = new Map<
            string,
            {
              month: string;
              contracts: number;
              upcomingCount: number;
              expiredCount: number;
              renewedCount: number;
              totalValue: number;
              children: Array<Record<string, ReportCellValue>>;
            }
          >();
          for (const item of filtered) {
            const month = String(item.endDate || '').slice(0, 7) || 'Unknown';
            const rs = String(item.renewalStatus || '');
            const entry = monthMap.get(month) ?? {
              month,
              contracts: 0,
              upcomingCount: 0,
              expiredCount: 0,
              renewedCount: 0,
              totalValue: 0,
              children: [],
            };
            entry.contracts += 1;
            if (rs === 'Upcoming (90d)') entry.upcomingCount += 1;
            else if (rs === 'Expired (Not Renewed)') entry.expiredCount += 1;
            else if (rs === 'Renewed') entry.renewedCount += 1;
            entry.totalValue += Number(item.grandTotal || 0);
            entry.children.push(item as Record<string, ReportCellValue>);
            monthMap.set(month, entry);
          }
          const monthRows: ReportRow[] = Array.from(monthMap.values()).sort((a, b) =>
            b.month.localeCompare(a.month),
          );
          return {
            rows: monthRows.slice(p.offset, p.offset + p.limit),
            totalElements: monthRows.length,
            summary: [
              { label: 'Upcoming (90d)', value: upcomingCount, format: 'number' },
              { label: 'Expired (Not Renewed)', value: expiredCount, format: 'number' },
              { label: 'Renewed', value: renewedCount, format: 'number' },
              { label: 'Value', value: totalValue, format: 'currency' },
            ],
            columns: [
              { key: 'month', label: 'Expiry Month', format: 'text' },
              { key: 'contracts', label: 'Contracts', align: 'right', format: 'number' },
              { key: 'upcomingCount', label: 'Upcoming', align: 'right', format: 'number' },
              { key: 'expiredCount', label: 'Not Renewed', align: 'right', format: 'number' },
              { key: 'renewedCount', label: 'Renewed', align: 'right', format: 'number' },
              { key: 'totalValue', label: 'Value', align: 'right', format: 'currency' },
            ],
            childColumns: [
              { key: 'contractNumber', label: 'Contract #', format: 'text' },
              { key: 'customerName', label: 'Customer', format: 'text' },
              { key: 'customerPhone', label: 'Phone', format: 'text' },
              { key: 'planName', label: 'Plan', format: 'text' },
              { key: 'endDate', label: 'Expiry Date', format: 'text' },
              { key: 'grandTotal', label: 'Value', align: 'right', format: 'currency' },
              { key: 'renewalStatus', label: 'Renewal Status', format: 'status' },
            ],
          };
        }

        return {
          rows: filtered.slice(p.offset, p.offset + p.limit),
          totalElements: filtered.length,
          summary: [
            { label: 'Upcoming (90d)', value: upcomingCount, format: 'number' },
            { label: 'Expired (Not Renewed)', value: expiredCount, format: 'number' },
            { label: 'Renewed', value: renewedCount, format: 'number' },
            { label: 'Matching Value', value: totalValue, format: 'currency' },
          ],
        };
      }

      case 'warranty-conversion': {
        const todayIso = toIstIsoDate(unixSeconds());
        const plus90Iso = toIstIsoDate(unixSeconds() + 90 * 86400);
        const rawRows = (await dbConfig.query(
          `SELECT * FROM (
             SELECT COALESCE(c.name, 'Customer') AS "customerName",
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
             INNER JOIN customers c ON c.customer_id = cp.customer_id AND c.is_deleted = FALSE
             WHERE cp.organization_id = $1
               AND cp.is_deleted = FALSE
               AND COALESCE(NULLIF(TRIM(cp.warranty_end_date), ''), '') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
             UNION ALL
             SELECT COALESCE(NULLIF(TRIM(so.customer_name), ''), 'Guest Customer') AS "customerName",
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
          [organizationId, p.search],
        )) as Array<Record<string, unknown>>;

        const filtered: ReportRow[] = [];
        let notConvertedCount = 0;
        let convertedCount = 0;
        let expiringSoonCount = 0;
        let activeCount = 0;

        for (const r of rawRows) {
          const endDate = String(r.warrantyEndDate || '');
          const hasAmc = Boolean(r.hasAmc);
          const hasPaidService = Boolean(r.hasPaidService);
          const serviceRequired = r.serviceRequired !== false;
          const conversionStatus =
            endDate >= todayIso
              ? endDate <= plus90Iso
                ? 'Expiring Soon'
                : 'Active'
              : hasAmc
                ? 'Converted to AMC'
                : hasPaidService
                  ? 'Paid Service'
                  : !serviceRequired
                    ? 'Warranty Ended (No Service Plan)'
                    : 'Not Converted';

          if (conversionStatus === 'Not Converted') notConvertedCount += 1;
          else if (conversionStatus === 'Converted to AMC' || conversionStatus === 'Paid Service') convertedCount += 1;
          else if (conversionStatus === 'Expiring Soon') expiringSoonCount += 1;
          else activeCount += 1;

          if (p.segment) {
            if (p.segment === 'Converted to AMC' && conversionStatus !== 'Converted to AMC' && conversionStatus !== 'Paid Service') {
              continue;
            }
            if (p.segment !== 'Converted to AMC' && conversionStatus !== p.segment) {
              continue;
            }
          }

          filtered.push({
            customerName: String(r.customerName || 'Customer'),
            customerPhone: String(r.customerPhone || '—'),
            productName: String(r.productName || 'Product'),
            serialNumber: String(r.serialNumber || '—'),
            warrantyEndDate: endDate,
            conversionStatus,
          });
        }

        if (p.granularity === 'month') {
          const monthMap = new Map<
            string,
            {
              month: string;
              total: number;
              notConverted: number;
              converted: number;
              expiringSoon: number;
              children: Array<Record<string, ReportCellValue>>;
            }
          >();
          for (const item of filtered) {
            const month = String(item.warrantyEndDate || '').slice(0, 7) || 'Unknown';
            const cs = String(item.conversionStatus || '');
            const entry = monthMap.get(month) ?? {
              month,
              total: 0,
              notConverted: 0,
              converted: 0,
              expiringSoon: 0,
              children: [],
            };
            entry.total += 1;
            if (cs === 'Not Converted') entry.notConverted += 1;
            else if (cs === 'Converted to AMC' || cs === 'Paid Service') entry.converted += 1;
            else if (cs === 'Expiring Soon') entry.expiringSoon += 1;
            entry.children.push(item as Record<string, ReportCellValue>);
            monthMap.set(month, entry);
          }
          const monthRows: ReportRow[] = Array.from(monthMap.values()).sort((a, b) =>
            b.month.localeCompare(a.month),
          );
          return {
            rows: monthRows.slice(p.offset, p.offset + p.limit),
            totalElements: monthRows.length,
            summary: [
              { label: 'Not Converted', value: notConvertedCount, format: 'number' },
              { label: 'Converted (AMC/Paid)', value: convertedCount, format: 'number' },
              { label: 'Expiring Soon (90d)', value: expiringSoonCount, format: 'number' },
              { label: 'Active', value: activeCount, format: 'number' },
            ],
            columns: [
              { key: 'month', label: 'Warranty End Month', format: 'text' },
              { key: 'total', label: 'Total', align: 'right', format: 'number' },
              { key: 'notConverted', label: 'Not Converted', align: 'right', format: 'number' },
              { key: 'converted', label: 'Converted', align: 'right', format: 'number' },
              { key: 'expiringSoon', label: 'Expiring Soon', align: 'right', format: 'number' },
            ],
            childColumns: [
              { key: 'customerName', label: 'Customer', format: 'text' },
              { key: 'customerPhone', label: 'Phone', format: 'text' },
              { key: 'productName', label: 'Product', format: 'text' },
              { key: 'serialNumber', label: 'Serial #', format: 'text' },
              { key: 'warrantyEndDate', label: 'Warranty End', format: 'text' },
              { key: 'conversionStatus', label: 'Conversion Status', format: 'status' },
            ],
          };
        }

        return {
          rows: filtered.slice(p.offset, p.offset + p.limit),
          totalElements: filtered.length,
          summary: [
            { label: 'Not Converted', value: notConvertedCount, format: 'number' },
            { label: 'Converted (AMC/Paid)', value: convertedCount, format: 'number' },
            { label: 'Expiring Soon (90d)', value: expiringSoonCount, format: 'number' },
            { label: 'Active', value: activeCount, format: 'number' },
          ],
        };
      }

      case 'technician-performance': {
        const fromIso = toIstIsoDate(p.fromDate);
        const toIso = toIstIsoDate(p.toDate);
        const where = `csr.organization_id = $1
          AND csr.scheduled_date >= $2 AND csr.scheduled_date <= $3
          AND ($4::text IS NULL OR COALESCE(csr.technician_name,'') ILIKE $4 OR csr.request_number ILIKE $4 OR COALESCE(c.name,'') ILIKE $4)`;
        const rawRows = (await dbConfig.query(
          `SELECT COALESCE(NULLIF(TRIM(csr.technician_name), ''), 'Unassigned') AS "technicianName",
                  csr.request_number AS "serviceNumber",
                  csr.scheduled_date AS "scheduledDate",
                  COALESCE(c.name, 'Customer') AS "customerName",
                  COALESCE(csr.service_type, 'Service') AS "serviceType",
                  csr.status,
                  COALESCE(csr.total_charges, 0)::numeric AS "totalCharges",
                  COALESCE(csr.customer_paid_amount, 0)::numeric AS "collectedAmount"
           FROM customer_service_requests csr
           LEFT JOIN customers c ON c.customer_id = csr.customer_id
           WHERE ${where}
           ORDER BY csr.scheduled_date DESC, csr.request_number DESC`,
          [organizationId, fromIso, toIso, p.search],
        )) as Array<Record<string, ReportCellValue>>;

        const techMap = new Map<
          string,
          {
            technicianName: string;
            assignedCalls: number;
            completedCalls: number;
            totalCharges: number;
            collectedAmount: number;
            children: Array<Record<string, ReportCellValue>>;
          }
        >();

        let totalCompleted = 0;
        let totalWorth = 0;

        for (const r of rawRows) {
          const technicianName = String(r.technicianName || 'Unassigned');
          const status = String(r.status || 'Scheduled');
          const charges = Number(r.totalCharges || 0);
          const collected = Number(r.collectedAmount || 0);
          const isCompleted = status === 'Completed';

          if (isCompleted) totalCompleted += 1;
          totalWorth += charges;

          const entry = techMap.get(technicianName) ?? {
            technicianName,
            assignedCalls: 0,
            completedCalls: 0,
            totalCharges: 0,
            collectedAmount: 0,
            children: [],
          };
          entry.assignedCalls += 1;
          if (isCompleted) entry.completedCalls += 1;
          entry.totalCharges += charges;
          entry.collectedAmount += collected;
          entry.children.push({
            serviceNumber: r.serviceNumber ?? '—',
            scheduledDate: r.scheduledDate ?? '—',
            customerName: r.customerName ?? 'Customer',
            serviceType: r.serviceType ?? 'Service',
            status,
            totalCharges: charges,
            collectedAmount: collected,
          });
          techMap.set(technicianName, entry);
        }

        const allTechRows: ReportRow[] = Array.from(techMap.values()).sort(
          (a, b) => b.completedCalls - a.completedCalls || b.totalCharges - a.totalCharges,
        );

        return {
          rows: allTechRows.slice(p.offset, p.offset + p.limit),
          totalElements: allTechRows.length,
          summary: [
            { label: 'Technicians', value: allTechRows.length, format: 'number' },
            { label: 'Completed Jobs', value: totalCompleted, format: 'number' },
            { label: 'Total Service Worth', value: totalWorth, format: 'currency' },
          ],
          childColumns: [
            { key: 'serviceNumber', label: 'Service #', format: 'text' },
            { key: 'scheduledDate', label: 'Scheduled Date', format: 'text' },
            { key: 'customerName', label: 'Customer', format: 'text' },
            { key: 'serviceType', label: 'Service Type', format: 'text' },
            { key: 'status', label: 'Status', format: 'status' },
            { key: 'totalCharges', label: 'Charges', align: 'right', format: 'currency' },
            { key: 'collectedAmount', label: 'Collected', align: 'right', format: 'currency' },
          ],
        };
      }
    }
  }
}
