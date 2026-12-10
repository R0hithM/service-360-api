import { randomUUID } from 'node:crypto';
import { EntityManager } from 'typeorm';
import { dbConfig } from '../../config/db';
import { ApiError } from '../../models/api-error';
import { GstFilingBundle } from '../../models/entities/gst-filing-bundle';
import { GstFilingBundleItem } from '../../models/entities/gst-filing-bundle-item';
import { OrganizationInvoiceSettings } from '../../models/entities/organization-invoice-settings';
import { unixSeconds } from '../../utils/unix-time';
import { escapeCsvCell } from '../reports/reports.service';
import type {
  CreateGstBundleInput,
  GstBundlesQuery,
  GstExportQuery,
  GstInvoicesQuery,
  UpdateGstBundleInput,
} from './gst-filing.schema';

export interface GstInvoiceRowDto {
  salesOrderId: string;
  code: string;
  orderDate: number;
  customerName: string;
  customerPhone: string;
  customerGstin: string | null;
  segment: 'B2B' | 'B2C';
  taxableAmount: number;
  cgstAmount: number;
  sgstAmount: number;
  igstAmount: number;
  taxAmount: number;
  grandTotal: number;
  amountPaid: number;
  balanceDue: number;
  dueStatus: 'Due' | 'Completed';
  filingStatus: 'Unfiled' | 'Draft' | 'Filed';
  bundleId: string | null;
  bundleCode: string | null;
  bundleTitle: string | null;
}

export interface GstMonthSummaryDto {
  month: string;
  totalInvoices: number;
  b2bInvoices: number;
  b2bTax: number;
  b2cInvoices: number;
  b2cTax: number;
  taxableAmount: number;
  taxAmount: number;
  grandTotal: number;
  filedInvoices: number;
  unfiledInvoices: number;
  dueInvoices: number;
  children: GstInvoiceRowDto[];
}

export interface GstB2cRateRowDto {
  gstRate: number;
  invoiceCount: number;
  taxableAmount: number;
  cgstAmount: number;
  sgstAmount: number;
  igstAmount: number;
  taxAmount: number;
  grandTotal: number;
}

export interface GstInvoicesSummaryDto {
  totalInvoices: number;
  b2bCount: number;
  b2cCount: number;
  dueCount: number;
  unfiledCount: number;
  filedCount: number;
  taxableAmount: number;
  cgstAmount: number;
  sgstAmount: number;
  igstAmount: number;
  taxAmount: number;
  grandTotal: number;
  totalDueAmount: number;
}

export interface GstBundleDto {
  bundleId: string;
  bundleCode: string;
  title: string;
  segment: 'B2B' | 'B2C' | 'MIXED';
  returnPeriod: string;
  filingStatus: 'Draft' | 'Filed';
  filingDate: number | null;
  arnReference: string | null;
  notes: string | null;
  invoiceCount: number;
  taxableAmount: number;
  cgstAmount: number;
  sgstAmount: number;
  igstAmount: number;
  taxAmount: number;
  grandTotal: number;
  createdDate: number;
  updatedDate: number;
}

function toIstIsoDate(unixSec: number): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(unixSec * 1000));
}

function toIstMonth(unixSec: number): string {
  return toIstIsoDate(unixSec).slice(0, 7);
}

function mapBundleRow(b: GstFilingBundle): GstBundleDto {
  return {
    bundleId: b.bundleId,
    bundleCode: b.bundleCode,
    title: b.title,
    segment: (b.segment as 'B2B' | 'B2C' | 'MIXED') || 'B2C',
    returnPeriod: b.returnPeriod,
    filingStatus: (b.filingStatus as 'Draft' | 'Filed') || 'Filed',
    filingDate: b.filingDate ?? null,
    arnReference: b.arnReference ?? null,
    notes: b.notes ?? null,
    invoiceCount: Number(b.invoiceCount || 0),
    taxableAmount: Number(b.taxableAmount || 0),
    cgstAmount: Number(b.cgstAmount || 0),
    sgstAmount: Number(b.sgstAmount || 0),
    igstAmount: Number(b.igstAmount || 0),
    taxAmount: Number(b.taxAmount || 0),
    grandTotal: Number(b.grandTotal || 0),
    createdDate: Number(b.createdDate || 0),
    updatedDate: Number(b.updatedDate || 0),
  };
}

export class GstFilingService {
  private static async getOrgGstStartDate(organizationId: string): Promise<number | null> {
    const rows = (await dbConfig.query(
      `SELECT gst_start_date AS "gstStartDate"
       FROM organization_invoice_settings
       WHERE organization_id = $1
       LIMIT 1`,
      [organizationId],
    )) as Array<{ gstStartDate: string | number | null }>;
    const raw = rows[0]?.gstStartDate;
    if (raw === null || raw === undefined) return null;
    const n = Number(raw);
    return Number.isFinite(n) && n >= 0 ? n : null;
  }

  private static async queryGstInvoicesRaw(
    organizationId: string,
    opts: {
      fromDate: number;
      toDate: number;
      segment: 'all' | 'B2B' | 'B2C';
      dueStatus: 'all' | 'Due' | 'Completed';
      filingStatus: 'all' | 'Unfiled' | 'Draft' | 'Filed';
      search: string | null;
      gstStartDate: number | null;
      bundleId?: string;
      salesOrderIds?: string[];
    },
  ): Promise<GstInvoiceRowDto[]> {
    const segExpr = `CASE WHEN COALESCE(TRIM(so.customer_gstin), '') <> '' THEN 'B2B' ELSE 'B2C' END`;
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
    const dueStatusExpr = `CASE WHEN ${dueExpr} > 0 THEN 'Due' ELSE 'Completed' END`;
    const filingStatusExpr = `COALESCE(gb.filing_status, 'Unfiled')`;

    const effectiveFrom =
      opts.gstStartDate !== null ? Math.max(opts.fromDate, opts.gstStartDate) : opts.fromDate;

    const params: unknown[] = [
      organizationId,
      effectiveFrom,
      opts.toDate,
      opts.segment === 'all' ? null : opts.segment,
      opts.dueStatus === 'all' ? null : opts.dueStatus,
      opts.filingStatus === 'all' ? null : opts.filingStatus,
      opts.search,
    ];

    let extraClause = '';
    if (opts.bundleId) {
      params.push(opts.bundleId);
      extraClause += ` AND gb.bundle_id = $${params.length}`;
    }
    if (opts.salesOrderIds && opts.salesOrderIds.length > 0) {
      params.push(opts.salesOrderIds);
      extraClause += ` AND so.sales_order_id = ANY($${params.length}::uuid[])`;
    }

    const sql = `
      SELECT so.sales_order_id AS "salesOrderId",
             so.code,
             so.order_date AS "orderDate",
             so.customer_name AS "customerName",
             COALESCE(NULLIF(so.customer_phone, ''), '—') AS "customerPhone",
             NULLIF(TRIM(so.customer_gstin), '') AS "customerGstin",
             ${segExpr} AS segment,
             so.taxable_amount::numeric AS "taxableAmount",
             so.cgst_amount::numeric AS "cgstAmount",
             so.sgst_amount::numeric AS "sgstAmount",
             so.igst_amount::numeric AS "igstAmount",
             so.tax_amount::numeric AS "taxAmount",
             so.grand_total::numeric AS "grandTotal",
             ${paidExpr}::numeric AS "amountPaid",
             ${dueExpr}::numeric AS "balanceDue",
             ${dueStatusExpr} AS "dueStatus",
             ${filingStatusExpr} AS "filingStatus",
             gb.bundle_id AS "bundleId",
             gb.bundle_code AS "bundleCode",
             gb.title AS "bundleTitle"
      FROM sales_orders so
      ${invJoin}
      LEFT JOIN gst_filing_bundle_items gbi
        ON gbi.organization_id = so.organization_id
        AND gbi.sales_order_id = so.sales_order_id
        AND gbi.is_deleted = FALSE
      LEFT JOIN gst_filing_bundles gb
        ON gb.bundle_id = gbi.bundle_id
        AND gb.organization_id = so.organization_id
        AND gb.is_deleted = FALSE
      WHERE so.organization_id = $1
        AND so.is_deleted = FALSE
        AND so.status <> 'Draft'
        AND so.tax_amount > 0
        AND so.order_date >= $2
        AND so.order_date <= $3
        AND ($4::text IS NULL OR ${segExpr} = $4)
        AND ($5::text IS NULL OR ${dueStatusExpr} = $5)
        AND ($6::text IS NULL OR ${filingStatusExpr} = $6)
        AND ($7::text IS NULL OR so.code ILIKE $7 OR so.customer_name ILIKE $7 OR COALESCE(so.customer_gstin,'') ILIKE $7 OR COALESCE(so.customer_phone,'') ILIKE $7)
        ${extraClause}
      ORDER BY so.order_date DESC, so.code DESC
    `;

    const rows = (await dbConfig.query(sql, params)) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      salesOrderId: String(r.salesOrderId),
      code: String(r.code || '—'),
      orderDate: Number(r.orderDate || 0),
      customerName: String(r.customerName || 'Customer'),
      customerPhone: String(r.customerPhone || '—'),
      customerGstin: r.customerGstin ? String(r.customerGstin) : null,
      segment: r.segment === 'B2B' ? 'B2B' : 'B2C',
      taxableAmount: Number(r.taxableAmount || 0),
      cgstAmount: Number(r.cgstAmount || 0),
      sgstAmount: Number(r.sgstAmount || 0),
      igstAmount: Number(r.igstAmount || 0),
      taxAmount: Number(r.taxAmount || 0),
      grandTotal: Number(r.grandTotal || 0),
      amountPaid: Number(r.amountPaid || 0),
      balanceDue: Number(r.balanceDue || 0),
      dueStatus: r.dueStatus === 'Due' ? 'Due' : 'Completed',
      filingStatus:
        r.filingStatus === 'Filed' ? 'Filed' : r.filingStatus === 'Draft' ? 'Draft' : 'Unfiled',
      bundleId: r.bundleId ? String(r.bundleId) : null,
      bundleCode: r.bundleCode ? String(r.bundleCode) : null,
      bundleTitle: r.bundleTitle ? String(r.bundleTitle) : null,
    }));
  }

  static async listInvoices(organizationId: string, query: GstInvoicesQuery) {
    const nowSec = unixSeconds();
    const toDate = query.toDate && query.toDate > 0 ? query.toDate : nowSec;
    const fromDate =
      query.fromDate !== undefined && query.fromDate >= 0
        ? query.fromDate
        : Math.max(0, toDate - 90 * 86400 + 1);
    const search = query.search?.trim() ? `%${query.search.trim()}%` : null;
    const gstStartDate = await this.getOrgGstStartDate(organizationId);

    const allRows = await this.queryGstInvoicesRaw(organizationId, {
      fromDate,
      toDate,
      segment: query.segment,
      dueStatus: query.dueStatus,
      filingStatus: query.filingStatus,
      search,
      gstStartDate,
    });

    const summary: GstInvoicesSummaryDto = {
      totalInvoices: allRows.length,
      b2bCount: 0,
      b2cCount: 0,
      dueCount: 0,
      unfiledCount: 0,
      filedCount: 0,
      taxableAmount: 0,
      cgstAmount: 0,
      sgstAmount: 0,
      igstAmount: 0,
      taxAmount: 0,
      grandTotal: 0,
      totalDueAmount: 0,
    };

    const monthMap = new Map<string, GstMonthSummaryDto>();

    for (const r of allRows) {
      if (r.segment === 'B2B') summary.b2bCount += 1;
      else summary.b2cCount += 1;
      if (r.dueStatus === 'Due') {
        summary.dueCount += 1;
        summary.totalDueAmount += r.balanceDue;
      }
      if (r.filingStatus === 'Filed') summary.filedCount += 1;
      else if (r.filingStatus === 'Unfiled') summary.unfiledCount += 1;

      summary.taxableAmount += r.taxableAmount;
      summary.cgstAmount += r.cgstAmount;
      summary.sgstAmount += r.sgstAmount;
      summary.igstAmount += r.igstAmount;
      summary.taxAmount += r.taxAmount;
      summary.grandTotal += r.grandTotal;

      const month = toIstMonth(r.orderDate);
      const mEntry = monthMap.get(month) ?? {
        month,
        totalInvoices: 0,
        b2bInvoices: 0,
        b2bTax: 0,
        b2cInvoices: 0,
        b2cTax: 0,
        taxableAmount: 0,
        taxAmount: 0,
        grandTotal: 0,
        filedInvoices: 0,
        unfiledInvoices: 0,
        dueInvoices: 0,
        children: [],
      };
      mEntry.totalInvoices += 1;
      if (r.segment === 'B2B') {
        mEntry.b2bInvoices += 1;
        mEntry.b2bTax += r.taxAmount;
      } else {
        mEntry.b2cInvoices += 1;
        mEntry.b2cTax += r.taxAmount;
      }
      mEntry.taxableAmount += r.taxableAmount;
      mEntry.taxAmount += r.taxAmount;
      mEntry.grandTotal += r.grandTotal;
      if (r.filingStatus === 'Filed') mEntry.filedInvoices += 1;
      else mEntry.unfiledInvoices += 1;
      if (r.dueStatus === 'Due') mEntry.dueInvoices += 1;
      mEntry.children.push(r);
      monthMap.set(month, mEntry);
    }

    const monthlySummary = Array.from(monthMap.values()).sort((a, b) =>
      b.month.localeCompare(a.month),
    );

    // GSTR-1 Table 7 B2C rate-wise summary (computed from line items of matching B2C invoices)
    const b2cIds = allRows.filter((r) => r.segment === 'B2C').map((r) => r.salesOrderId);
    let b2cRateSummary: GstB2cRateRowDto[] = [];
    if (b2cIds.length > 0) {
      const rateRows = (await dbConfig.query(
        `SELECT soi.gst_rate::numeric AS "gstRate",
                COUNT(DISTINCT soi.sales_order_id)::int AS "invoiceCount",
                COALESCE(SUM(soi.taxable_amount), 0)::numeric AS "taxableAmount",
                COALESCE(SUM(CASE WHEN so.igst_amount > 0 THEN 0 ELSE soi.tax_amount / 2.0 END), 0)::numeric AS "cgstAmount",
                COALESCE(SUM(CASE WHEN so.igst_amount > 0 THEN 0 ELSE soi.tax_amount / 2.0 END), 0)::numeric AS "sgstAmount",
                COALESCE(SUM(CASE WHEN so.igst_amount > 0 THEN soi.tax_amount ELSE 0 END), 0)::numeric AS "igstAmount",
                COALESCE(SUM(soi.tax_amount), 0)::numeric AS "taxAmount",
                COALESCE(SUM(soi.line_total), 0)::numeric AS "grandTotal"
         FROM sales_order_items soi
         INNER JOIN sales_orders so ON so.sales_order_id = soi.sales_order_id
         WHERE soi.organization_id = $1
           AND soi.sales_order_id = ANY($2::uuid[])
           AND soi.tax_amount > 0
         GROUP BY soi.gst_rate
         ORDER BY soi.gst_rate ASC`,
        [organizationId, b2cIds],
      )) as Array<Record<string, unknown>>;
      b2cRateSummary = rateRows.map((rr) => ({
        gstRate: Number(rr.gstRate || 0),
        invoiceCount: Number(rr.invoiceCount || 0),
        taxableAmount: Number(rr.taxableAmount || 0),
        cgstAmount: Number(rr.cgstAmount || 0),
        sgstAmount: Number(rr.sgstAmount || 0),
        igstAmount: Number(rr.igstAmount || 0),
        taxAmount: Number(rr.taxAmount || 0),
        grandTotal: Number(rr.grandTotal || 0),
      }));
    }

    const totalElements = allRows.length;
    const totalPages = Math.max(1, Math.ceil(totalElements / query.limit));
    const offset = (query.page - 1) * query.limit;

    return {
      gstStartDate,
      rows: allRows.slice(offset, offset + query.limit),
      totalElements,
      totalPages,
      page: query.page,
      limit: query.limit,
      summary,
      monthlySummary,
      b2cRateSummary,
    };
  }

  static async listBundles(organizationId: string, query: GstBundlesQuery): Promise<GstBundleDto[]> {
    const qb = dbConfig
      .getRepository(GstFilingBundle)
      .createQueryBuilder('b')
      .where('b.organizationId = :organizationId AND b.isDeleted = false', { organizationId });

    if (query.filingStatus !== 'all') {
      qb.andWhere('b.filingStatus = :filingStatus', { filingStatus: query.filingStatus });
    }
    if (query.segment !== 'all') {
      qb.andWhere('b.segment = :segment', { segment: query.segment });
    }
    if (query.returnPeriod) {
      qb.andWhere('b.returnPeriod = :returnPeriod', { returnPeriod: query.returnPeriod });
    }

    const bundles = await qb.orderBy('b.returnPeriod', 'DESC').addOrderBy('b.createdDate', 'DESC').getMany();
    return bundles.map(mapBundleRow);
  }

  static async getBundleDetail(organizationId: string, bundleId: string) {
    const bundle = await dbConfig.getRepository(GstFilingBundle).findOne({
      where: { bundleId, organizationId, isDeleted: false },
    });
    if (!bundle) {
      throw new ApiError('GstFiling.notFound', 'GST filing bundle not found');
    }

    const invoices = await this.queryGstInvoicesRaw(organizationId, {
      fromDate: 0,
      toDate: 4102444799,
      segment: 'all',
      dueStatus: 'all',
      filingStatus: 'all',
      search: null,
      gstStartDate: null,
      bundleId,
    });

    return {
      bundle: mapBundleRow(bundle),
      invoices,
    };
  }

  private static async recomputeBundleTotals(
    manager: EntityManager,
    organizationId: string,
    bundle: GstFilingBundle,
  ) {
    const aggRows = (await manager.query(
      `SELECT COUNT(*)::int AS "invoiceCount",
              COALESCE(SUM(so.taxable_amount), 0)::numeric AS "taxableAmount",
              COALESCE(SUM(so.cgst_amount), 0)::numeric AS "cgstAmount",
              COALESCE(SUM(so.sgst_amount), 0)::numeric AS "sgstAmount",
              COALESCE(SUM(so.igst_amount), 0)::numeric AS "igstAmount",
              COALESCE(SUM(so.tax_amount), 0)::numeric AS "taxAmount",
              COALESCE(SUM(so.grand_total), 0)::numeric AS "grandTotal",
              COUNT(*) FILTER (WHERE COALESCE(TRIM(so.customer_gstin), '') <> '')::int AS "b2bCount",
              COUNT(*) FILTER (WHERE COALESCE(TRIM(so.customer_gstin), '') = '')::int AS "b2cCount"
       FROM gst_filing_bundle_items gbi
       INNER JOIN sales_orders so ON so.sales_order_id = gbi.sales_order_id
       WHERE gbi.organization_id = $1
         AND gbi.bundle_id = $2
         AND gbi.is_deleted = FALSE
         AND so.is_deleted = FALSE`,
      [organizationId, bundle.bundleId],
    )) as Array<Record<string, number | string>>;

    const agg = aggRows[0] ?? {};
    const b2bCount = Number(agg.b2bCount || 0);
    const b2cCount = Number(agg.b2cCount || 0);
    bundle.invoiceCount = Number(agg.invoiceCount || 0);
    bundle.taxableAmount = Number(agg.taxableAmount || 0);
    bundle.cgstAmount = Number(agg.cgstAmount || 0);
    bundle.sgstAmount = Number(agg.sgstAmount || 0);
    bundle.igstAmount = Number(agg.igstAmount || 0);
    bundle.taxAmount = Number(agg.taxAmount || 0);
    bundle.grandTotal = Number(agg.grandTotal || 0);
    if (b2bCount > 0 && b2cCount > 0) bundle.segment = 'MIXED';
    else if (b2bCount > 0) bundle.segment = 'B2B';
    else if (b2cCount > 0) bundle.segment = 'B2C';
  }

  static async createBundle(
    organizationId: string,
    actorId: string | null,
    input: CreateGstBundleInput,
  ): Promise<GstBundleDto> {
    const uniqueOrderIds = Array.from(new Set(input.salesOrderIds));
    const nowSec = unixSeconds();

    const saved = await dbConfig.transaction(async (manager) => {
      // Verify all selected orders belong to this org, are non-Draft, and have tax_amount > 0
      const validOrders = (await manager.query(
        `SELECT sales_order_id AS "salesOrderId", code
         FROM sales_orders
         WHERE organization_id = $1
           AND sales_order_id = ANY($2::uuid[])
           AND is_deleted = FALSE
           AND status <> 'Draft'
           AND tax_amount > 0`,
        [organizationId, uniqueOrderIds],
      )) as Array<{ salesOrderId: string; code: string }>;

      if (validOrders.length !== uniqueOrderIds.length) {
        throw new ApiError(
          'GstFiling.invalidOrders',
          'Some selected invoices are invalid, Draft, or not GST-applicable (tax_amount <= 0).',
        );
      }

      // Check for already-filed / already-bundled invoices
      const existingItems = (await manager.query(
        `SELECT gbi.sales_order_id AS "salesOrderId", gb.bundle_code AS "bundleCode"
         FROM gst_filing_bundle_items gbi
         INNER JOIN gst_filing_bundles gb ON gb.bundle_id = gbi.bundle_id
         WHERE gbi.organization_id = $1
           AND gbi.sales_order_id = ANY($2::uuid[])
           AND gbi.is_deleted = FALSE
           AND gb.is_deleted = FALSE`,
        [organizationId, uniqueOrderIds],
      )) as Array<{ salesOrderId: string; bundleCode: string }>;

      if (existingItems.length > 0) {
        const codes = Array.from(new Set(existingItems.map((e) => e.bundleCode))).join(', ');
        throw new ApiError(
          'GstFiling.alreadyBundled',
          `Some selected invoices are already included in bundle(s): ${codes}`,
        );
      }

      const suffix = randomUUID().slice(0, 6).toUpperCase();
      const bundleCode = `GST-${input.returnPeriod.replace('-', '')}-${input.segment}-${suffix}`;
      const bundleRepo = manager.getRepository(GstFilingBundle);
      const itemRepo = manager.getRepository(GstFilingBundleItem);

      const bundle = bundleRepo.create({
        organizationId,
        bundleCode,
        title: input.title,
        segment: input.segment,
        returnPeriod: input.returnPeriod,
        filingStatus: input.filingStatus,
        filingDate: input.filingStatus === 'Filed' ? (input.filingDate ?? nowSec) : (input.filingDate ?? null),
        arnReference: input.arnReference?.trim() || null,
        notes: input.notes?.trim() || null,
        isDeleted: false,
        createdDate: nowSec,
        updatedDate: nowSec,
        createdBy: actorId,
        updatedBy: actorId,
      });
      await bundleRepo.save(bundle);

      const items = uniqueOrderIds.map((salesOrderId) =>
        itemRepo.create({
          organizationId,
          bundleId: bundle.bundleId,
          salesOrderId,
          isDeleted: false,
          createdDate: nowSec,
        }),
      );
      await itemRepo.save(items);

      await this.recomputeBundleTotals(manager, organizationId, bundle);
      await bundleRepo.save(bundle);
      return bundle;
    });

    return mapBundleRow(saved);
  }

  static async updateBundle(
    organizationId: string,
    bundleId: string,
    actorId: string | null,
    input: UpdateGstBundleInput,
  ): Promise<GstBundleDto> {
    const nowSec = unixSeconds();

    const updated = await dbConfig.transaction(async (manager) => {
      const bundleRepo = manager.getRepository(GstFilingBundle);
      const itemRepo = manager.getRepository(GstFilingBundleItem);

      const bundle = await bundleRepo.findOne({
        where: { bundleId, organizationId, isDeleted: false },
      });
      if (!bundle) {
        throw new ApiError('GstFiling.notFound', 'GST filing bundle not found');
      }

      if (input.title !== undefined) bundle.title = input.title;
      if (input.returnPeriod !== undefined) bundle.returnPeriod = input.returnPeriod;
      if (input.filingStatus !== undefined) {
        bundle.filingStatus = input.filingStatus;
        if (input.filingStatus === 'Filed' && !bundle.filingDate && input.filingDate === undefined) {
          bundle.filingDate = nowSec;
        }
      }
      if (input.filingDate !== undefined) bundle.filingDate = input.filingDate;
      if (input.arnReference !== undefined) bundle.arnReference = input.arnReference?.trim() || null;
      if (input.notes !== undefined) bundle.notes = input.notes?.trim() || null;

      const rawRemove = new Set(input.removeSalesOrderIds ?? []);
      const rawAdd = new Set(input.addSalesOrderIds ?? []);
      const removeIds = Array.from(rawRemove).filter((id) => !rawAdd.has(id));
      const addIds = Array.from(rawAdd).filter((id) => !rawRemove.has(id));

      if (removeIds.length > 0) {
        await manager.query(
          `UPDATE gst_filing_bundle_items
           SET is_deleted = TRUE
           WHERE organization_id = $1
             AND bundle_id = $2
             AND sales_order_id = ANY($3::uuid[])
             AND is_deleted = FALSE`,
          [organizationId, bundleId, removeIds],
        );
      }

      if (addIds.length > 0) {
        const validOrders = (await manager.query(
          `SELECT sales_order_id AS "salesOrderId"
           FROM sales_orders
           WHERE organization_id = $1
             AND sales_order_id = ANY($2::uuid[])
             AND is_deleted = FALSE
             AND status <> 'Draft'
             AND tax_amount > 0`,
          [organizationId, addIds],
        )) as Array<{ salesOrderId: string }>;

        if (validOrders.length !== addIds.length) {
          throw new ApiError(
            'GstFiling.invalidOrders',
            'Some added invoices are invalid, Draft, or not GST-applicable.',
          );
        }

        const conflicts = (await manager.query(
          `SELECT gbi.sales_order_id AS "salesOrderId", gb.bundle_code AS "bundleCode"
           FROM gst_filing_bundle_items gbi
           INNER JOIN gst_filing_bundles gb ON gb.bundle_id = gbi.bundle_id
           WHERE gbi.organization_id = $1
             AND gbi.sales_order_id = ANY($2::uuid[])
             AND gbi.is_deleted = FALSE
             AND gb.is_deleted = FALSE`,
          [organizationId, addIds],
        )) as Array<{ salesOrderId: string; bundleCode: string }>;

        if (conflicts.length > 0) {
          throw new ApiError(
            'GstFiling.alreadyBundled',
            `Some invoices are already in bundle(s): ${conflicts.map((c) => c.bundleCode).join(', ')}`,
          );
        }

        const newItems = addIds.map((salesOrderId) =>
          itemRepo.create({
            organizationId,
            bundleId,
            salesOrderId,
            isDeleted: false,
            createdDate: nowSec,
          }),
        );
        await itemRepo.save(newItems);
      }

      await this.recomputeBundleTotals(manager, organizationId, bundle);
      bundle.updatedDate = nowSec;
      bundle.updatedBy = actorId;
      await bundleRepo.save(bundle);
      return bundle;
    });

    return mapBundleRow(updated);
  }

  static async deleteBundle(
    organizationId: string,
    bundleId: string,
    actorId: string | null,
  ): Promise<void> {
    const nowSec = unixSeconds();
    await dbConfig.transaction(async (manager) => {
      const bundleRepo = manager.getRepository(GstFilingBundle);
      const bundle = await bundleRepo.findOne({
        where: { bundleId, organizationId, isDeleted: false },
      });
      if (!bundle) {
        throw new ApiError('GstFiling.notFound', 'GST filing bundle not found');
      }
      bundle.isDeleted = true;
      bundle.updatedDate = nowSec;
      bundle.updatedBy = actorId;
      await bundleRepo.save(bundle);

      await manager.query(
        `UPDATE gst_filing_bundle_items
         SET is_deleted = TRUE
         WHERE organization_id = $1 AND bundle_id = $2 AND is_deleted = FALSE`,
        [organizationId, bundleId],
      );
    });
  }

  static async updateGstSettings(
    organizationId: string,
    gstStartDate: number | null,
  ): Promise<{ gstStartDate: number | null }> {
    const repo = dbConfig.getRepository(OrganizationInvoiceSettings);
    let settings = await repo.findOne({ where: { organizationId } });
    if (!settings) {
      const nowSec = unixSeconds();
      settings = repo.create({
        organizationId,
        gstStartDate,
        createdDate: nowSec,
        updatedDate: nowSec,
      });
    } else {
      settings.gstStartDate = gstStartDate;
      settings.updatedDate = unixSeconds();
    }
    await repo.save(settings);
    return { gstStartDate: settings.gstStartDate ?? null };
  }

  static async exportCsv(
    organizationId: string,
    query: GstExportQuery,
  ): Promise<{ filename: string; csv: string }> {
    const nowSec = unixSeconds();
    const toDate = query.toDate && query.toDate > 0 ? query.toDate : nowSec;
    const fromDate =
      query.fromDate !== undefined && query.fromDate >= 0 ? query.fromDate : 0;
    const search = query.search?.trim() ? `%${query.search.trim()}%` : null;
    const gstStartDate =
      query.bundleId || query.salesOrderIds
        ? null
        : await this.getOrgGstStartDate(organizationId);
    const salesOrderIds = query.salesOrderIds
      ? query.salesOrderIds
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
      : undefined;

    const rows = await this.queryGstInvoicesRaw(organizationId, {
      fromDate,
      toDate,
      segment: query.segment,
      dueStatus: query.dueStatus,
      filingStatus: query.filingStatus,
      search,
      gstStartDate,
      bundleId: query.bundleId,
      salesOrderIds,
    });

    const headers = [
      'Invoice #',
      'Invoice Date',
      'Segment',
      'Customer Name',
      'Phone',
      'Customer GSTIN',
      'Taxable Value',
      'CGST',
      'SGST',
      'IGST',
      'Total GST',
      'Grand Total',
      'Paid',
      'Balance Due',
      'Due Status',
      'Filing Status',
      'Bundle #',
    ];

    const body = rows.map((r) =>
      [
        r.code,
        toIstIsoDate(r.orderDate),
        r.segment,
        r.customerName,
        r.customerPhone,
        r.customerGstin || '',
        r.taxableAmount.toFixed(2),
        r.cgstAmount.toFixed(2),
        r.sgstAmount.toFixed(2),
        r.igstAmount.toFixed(2),
        r.taxAmount.toFixed(2),
        r.grandTotal.toFixed(2),
        r.amountPaid.toFixed(2),
        r.balanceDue.toFixed(2),
        r.dueStatus,
        r.filingStatus,
        r.bundleCode || '',
      ]
        .map((cell) => escapeCsvCell(cell))
        .join(','),
    );

    const csv = [headers.map((h) => escapeCsvCell(h)).join(','), ...body].join('\r\n');
    const filename = `gst-filing-${toIstIsoDate(nowSec)}.csv`;
    return { filename, csv };
  }
}
