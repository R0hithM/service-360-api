import { Service } from 'typedi';
import type { EntityManager } from 'typeorm';
import { dbConfig } from '../../../config/db';
import { unixSeconds } from '../../../utils/unix-time';

export type StorageCategoryKey =
  | 'organization_logo'
  | 'user_profile'
  | 'product_image'
  | 'customer_attachment'
  | 'invoice_pdf'
  | 'quotation_pdf'
  | 'other_document';

export interface OrgUsageSnapshotDto {
  organizationId: string;
  totalUsers: number;
  activeUsers: number;
  disabledUsers: number;
  totalCustomers: number;
  totalLeads: number;
  totalProducts: number;
  totalInventoryRecords: number;
  totalInvoices: number;
  totalQuotations: number;
  totalServiceRequests: number;
  databaseSizeBytes: number;
  customerDbBytes: number;
  invoiceDbBytes: number;
  productDbBytes: number;
  serviceDbBytes: number;
  otherDbBytes: number;
  fileStorageBytes: number;
  fileCount: number;
  calculatedAt: number;
}

function mapMediaCategory(entityType?: string | null, category?: string | null): StorageCategoryKey {
  const et = String(entityType || '').toLowerCase();
  const cat = String(category || '').toLowerCase();
  if (et.includes('logo') || cat.includes('logo')) return 'organization_logo';
  if (et.includes('user') || et.includes('staff') || cat.includes('profile') || cat.includes('avatar')) {
    return 'user_profile';
  }
  if (et.includes('product') || et.includes('spare')) return 'product_image';
  if (et.includes('customer') || et.includes('lead')) return 'customer_attachment';
  if (et.includes('invoice') || et.includes('billing') || et.includes('sale') || et.includes('purchase')) {
    return 'invoice_pdf';
  }
  if (et.includes('quotation') || et.includes('quote')) return 'quotation_pdf';
  return 'other_document';
}

export function estimateDataUriBytes(value?: string | null): number {
  if (!value || typeof value !== 'string') return 0;
  const trimmed = value.trim();
  if (!trimmed.startsWith('data:')) return 0;
  const commaIdx = trimmed.indexOf(',');
  if (commaIdx < 0) return 0;
  const header = trimmed.slice(0, commaIdx).toLowerCase();
  const payload = trimmed.slice(commaIdx + 1);
  if (header.includes(';base64')) {
    const clean = payload.replace(/\s+/g, '');
    const padding = clean.endsWith('==') ? 2 : clean.endsWith('=') ? 1 : 0;
    return Math.max(0, Math.floor((clean.length * 3) / 4) - padding);
  }
  try {
    return Buffer.byteLength(decodeURIComponent(payload), 'utf8');
  } catch {
    return Buffer.byteLength(payload, 'utf8');
  }
}

@Service()
export class OrganizationUsageAggregatorService {
  private static inFlightRecalc: Promise<void> | null = null;

  private async queryOrgByteMap(
    manager: EntityManager,
    existingTables: Set<string>,
    table: string,
    extraWhere = '',
  ): Promise<Map<string, number>> {
    const out = new Map<string, number>();
    if (!existingTables.has(table)) return out;
    const whereClause = extraWhere ? `WHERE ${extraWhere}` : '';
    const rows = (await manager.query(
      `SELECT organization_id AS "organizationId", COALESCE(SUM(pg_column_size(t.*)), 0)::bigint AS bytes
       FROM ${table} t
       ${whereClause}
       GROUP BY organization_id`,
    )) as Array<{ organizationId: string; bytes: string | number }>;
    for (const r of rows) {
      if (r.organizationId) out.set(r.organizationId, Number(r.bytes || 0));
    }
    return out;
  }

  private async queryOrgCountMap(
    manager: EntityManager,
    existingTables: Set<string>,
    table: string,
    extraWhere = '',
  ): Promise<Map<string, number>> {
    const out = new Map<string, number>();
    if (!existingTables.has(table)) return out;
    const whereClause = extraWhere ? `WHERE ${extraWhere}` : '';
    const rows = (await manager.query(
      `SELECT organization_id AS "organizationId", COUNT(*)::int AS cnt
       FROM ${table}
       ${whereClause}
       GROUP BY organization_id`,
    )) as Array<{ organizationId: string; cnt: string | number }>;
    for (const r of rows) {
      if (r.organizationId) out.set(r.organizationId, Number(r.cnt || 0));
    }
    return out;
  }

  public async getPhysicalDatabaseBytes(): Promise<number> {
    try {
      const rows = (await dbConfig.query(
        `SELECT pg_database_size(current_database())::bigint AS bytes`,
      )) as Array<{ bytes: string | number }>;
      return Number(rows[0]?.bytes || 0);
    } catch {
      return 0;
    }
  }

  public async ensureFreshSnapshots(maxAgeSeconds = 300): Promise<void> {
    try {
      const rows = (await dbConfig.query(
        `SELECT
           (SELECT COUNT(*)::int FROM organizations) AS org_count,
           (SELECT COUNT(*)::int FROM organization_usage_snapshots) AS snap_count,
           (SELECT MIN(calculated_at) FROM organization_usage_snapshots) AS oldest_calc`,
      )) as Array<{ org_count: number; snap_count: number; oldest_calc: string | number | null }>;
      const row = rows[0];
      const orgCount = Number(row?.org_count ?? 0);
      const snapCount = Number(row?.snap_count ?? 0);
      const oldestCalc = row?.oldest_calc ? Number(row.oldest_calc) : 0;
      const now = unixSeconds();

      if (orgCount > 0 && (snapCount < orgCount || now - oldestCalc > maxAgeSeconds)) {
        await this.recalculateAll();
      }
    } catch {
      // Non-blocking fallback
    }
  }

  public async recalculateAll(): Promise<void> {
    if (OrganizationUsageAggregatorService.inFlightRecalc) {
      return OrganizationUsageAggregatorService.inFlightRecalc;
    }
    OrganizationUsageAggregatorService.inFlightRecalc = this.doRecalculateAll().finally(() => {
      OrganizationUsageAggregatorService.inFlightRecalc = null;
    });
    return OrganizationUsageAggregatorService.inFlightRecalc;
  }

  private async doRecalculateAll(): Promise<void> {
    await dbConfig.transaction(async (manager) => {
      await manager.query(`SELECT pg_advisory_xact_lock(hashtext('superadmin_org_usage_recalc'))`);
      const now = unixSeconds();

      const orgs = (await manager.query(
        `SELECT organization_id AS "organizationId" FROM organizations`,
      )) as Array<{ organizationId: string }>;
      if (orgs.length === 0) return;

      const tableRows = (await manager.query(
        `SELECT tablename FROM pg_tables WHERE schemaname = 'public'`,
      )) as Array<{ tablename: string }>;
      const existingTables = new Set(tableRows.map((t) => t.tablename));

      const [
        userCounts,
        activeUserCounts,
        disabledUserCounts,
        customerCounts,
        leadCounts,
        productCounts,
        spareCounts,
        invoiceCounts,
        quotationCounts,
        serviceCounts,
        // Logical DB byte sizes
        customersBytes,
        leadsBytes,
        custProductsBytes,
        custNotesBytes,
        invoicesBytes,
        salesBytes,
        purchasesBytes,
        quotationsBytes,
        creditNotesBytes,
        paymentsBytes,
        productsBytes,
        sparesBytes,
        stockAdjBytes,
        invTxBytes,
        servicesBytes,
        complaintsBytes,
        amcBytes,
        usersBytes,
        staffBytes,
        suppliersBytes,
        expensesBytes,
        sessionsBytes,
        loginLogsBytes,
        mediaRows,
        brandingRows,
      ] = await Promise.all([
        this.queryOrgCountMap(manager, existingTables, 'users'),
        this.queryOrgCountMap(manager, existingTables, 'users', 'is_active = TRUE'),
        this.queryOrgCountMap(manager, existingTables, 'users', 'is_active = FALSE'),
        this.queryOrgCountMap(manager, existingTables, 'customers', 'is_deleted = FALSE'),
        this.queryOrgCountMap(manager, existingTables, 'leads', 'is_deleted = FALSE'),
        this.queryOrgCountMap(manager, existingTables, 'products'),
        this.queryOrgCountMap(manager, existingTables, 'spare_parts'),
        this.queryOrgCountMap(manager, existingTables, 'invoices', 'is_deleted = FALSE'),
        this.queryOrgCountMap(manager, existingTables, 'quotations', 'is_deleted = FALSE'),
        this.queryOrgCountMap(manager, existingTables, 'customer_service_requests', 'is_deleted = FALSE'),

        this.queryOrgByteMap(manager, existingTables, 'customers', 'is_deleted = FALSE'),
        this.queryOrgByteMap(manager, existingTables, 'leads', 'is_deleted = FALSE'),
        this.queryOrgByteMap(manager, existingTables, 'customer_products', 'is_deleted = FALSE'),
        this.queryOrgByteMap(manager, existingTables, 'customer_notes'),
        this.queryOrgByteMap(manager, existingTables, 'invoices', 'is_deleted = FALSE'),
        this.queryOrgByteMap(manager, existingTables, 'sales_orders', 'is_deleted = FALSE'),
        this.queryOrgByteMap(manager, existingTables, 'purchase_orders', 'is_deleted = FALSE'),
        this.queryOrgByteMap(manager, existingTables, 'quotations', 'is_deleted = FALSE'),
        this.queryOrgByteMap(manager, existingTables, 'credit_notes', 'is_deleted = FALSE'),
        this.queryOrgByteMap(manager, existingTables, 'payment_transactions', 'is_deleted = FALSE'),
        this.queryOrgByteMap(manager, existingTables, 'products'),
        this.queryOrgByteMap(manager, existingTables, 'spare_parts'),
        this.queryOrgByteMap(manager, existingTables, 'stock_adjustments'),
        this.queryOrgByteMap(manager, existingTables, 'inventory_transactions'),
        this.queryOrgByteMap(manager, existingTables, 'customer_service_requests', 'is_deleted = FALSE'),
        this.queryOrgByteMap(manager, existingTables, 'complaints', 'is_deleted = FALSE'),
        this.queryOrgByteMap(manager, existingTables, 'customer_amc_contracts', 'is_deleted = FALSE'),
        this.queryOrgByteMap(manager, existingTables, 'users'),
        this.queryOrgByteMap(manager, existingTables, 'staff_members', 'is_deleted = FALSE'),
        this.queryOrgByteMap(manager, existingTables, 'suppliers'),
        this.queryOrgByteMap(manager, existingTables, 'expenses'),
        this.queryOrgByteMap(manager, existingTables, 'user_sessions'),
        this.queryOrgByteMap(manager, existingTables, 'login_activity_logs'),

        existingTables.has('media_assets')
          ? (manager.query(
              `SELECT DISTINCT ON (storage_key)
                 organization_id AS "organizationId",
                 entity_type AS "entityType",
                 category,
                 COALESCE(size_bytes, 0)::bigint AS "sizeBytes"
               FROM media_assets
               WHERE is_deleted = FALSE`,
            ) as Promise<
              Array<{ organizationId: string; entityType: string; category: string | null; sizeBytes: string | number }>
            >)
          : Promise.resolve([]),
        existingTables.has('organization_invoice_settings')
          ? (manager.query(
              `SELECT
                 organization_id AS "organizationId",
                 logo_url AS "logoUrl",
                 signature_url AS "signatureUrl",
                 stamp_url AS "stampUrl",
                 custom_upi_qr_url AS "customUpiQrUrl"
               FROM organization_invoice_settings
               WHERE logo_url LIKE 'data:%'
                  OR signature_url LIKE 'data:%'
                  OR stamp_url LIKE 'data:%'
                  OR custom_upi_qr_url LIKE 'data:%'`,
            ) as Promise<
              Array<{
                organizationId: string;
                logoUrl: string | null;
                signatureUrl: string | null;
                stampUrl: string | null;
                customUpiQrUrl: string | null;
              }>
            >)
          : Promise.resolve([]),
      ]);

    const sumMaps = (maps: Array<Map<string, number>>, orgId: string) =>
      maps.reduce((acc, m) => acc + (m.get(orgId) ?? 0), 0);

    // Aggregate file storage by org & category
    const fileMap = new Map<string, Map<StorageCategoryKey, { count: number; bytes: number }>>();
    const ensureOrgFileMap = (orgId: string) => {
      let m = fileMap.get(orgId);
      if (!m) {
        m = new Map();
        fileMap.set(orgId, m);
      }
      return m;
    };

    for (const r of mediaRows) {
      if (!r.organizationId) continue;
      const cat = mapMediaCategory(r.entityType, r.category);
      const orgM = ensureOrgFileMap(r.organizationId);
      const cur = orgM.get(cat) ?? { count: 0, bytes: 0 };
      cur.count += 1;
      cur.bytes += Number(r.sizeBytes || 0);
      orgM.set(cat, cur);
    }

    for (const b of brandingRows) {
      if (!b.organizationId) continue;
      const orgM = ensureOrgFileMap(b.organizationId);
      const logoBytes = estimateDataUriBytes(b.logoUrl);
      if (logoBytes > 0) {
        const cur = orgM.get('organization_logo') ?? { count: 0, bytes: 0 };
        cur.count += 1;
        cur.bytes += logoBytes;
        orgM.set('organization_logo', cur);
      }
      const docBytes =
        estimateDataUriBytes(b.signatureUrl) +
        estimateDataUriBytes(b.stampUrl) +
        estimateDataUriBytes(b.customUpiQrUrl);
      if (docBytes > 0) {
        const docCount = [b.signatureUrl, b.stampUrl, b.customUpiQrUrl].filter(
          (u) => estimateDataUriBytes(u) > 0,
        ).length;
        const cur = orgM.get('other_document') ?? { count: 0, bytes: 0 };
        cur.count += docCount;
        cur.bytes += docBytes;
        orgM.set('other_document', cur);
      }
    }

    for (const { organizationId } of orgs) {
        const customerDbBytes = sumMaps(
          [customersBytes, leadsBytes, custProductsBytes, custNotesBytes],
          organizationId,
        );
        const invoiceDbBytes = sumMaps(
          [invoicesBytes, salesBytes, purchasesBytes, quotationsBytes, creditNotesBytes, paymentsBytes],
          organizationId,
        );
        const productDbBytes = sumMaps([productsBytes, sparesBytes, stockAdjBytes, invTxBytes], organizationId);
        const serviceDbBytes = sumMaps([servicesBytes, complaintsBytes, amcBytes], organizationId);
        const otherDbBytes = sumMaps(
          [usersBytes, staffBytes, suppliersBytes, expensesBytes, sessionsBytes, loginLogsBytes],
          organizationId,
        );
        const databaseSizeBytes =
          customerDbBytes + invoiceDbBytes + productDbBytes + serviceDbBytes + otherDbBytes;

        const orgFiles = fileMap.get(organizationId);
        let fileStorageBytes = 0;
        let fileCount = 0;
        if (orgFiles) {
          for (const [, v] of orgFiles) {
            fileStorageBytes += v.bytes;
            fileCount += v.count;
          }
        }

        const prodCnt = productCounts.get(organizationId) ?? 0;
        const spareCnt = spareCounts.get(organizationId) ?? 0;

        await manager.query(
          `INSERT INTO organization_usage_snapshots (
             organization_id, total_users, active_users, disabled_users,
             total_customers, total_leads, total_products, total_inventory_records,
             total_invoices, total_quotations, total_service_requests,
             database_size_bytes, customer_db_bytes, invoice_db_bytes,
             product_db_bytes, service_db_bytes, other_db_bytes,
             file_storage_bytes, file_count, calculated_at
           ) VALUES (
             $1, $2, $3, $4,
             $5, $6, $7, $8,
             $9, $10, $11,
             $12, $13, $14,
             $15, $16, $17,
             $18, $19, $20
           )
           ON CONFLICT (organization_id) DO UPDATE SET
             total_users = EXCLUDED.total_users,
             active_users = EXCLUDED.active_users,
             disabled_users = EXCLUDED.disabled_users,
             total_customers = EXCLUDED.total_customers,
             total_leads = EXCLUDED.total_leads,
             total_products = EXCLUDED.total_products,
             total_inventory_records = EXCLUDED.total_inventory_records,
             total_invoices = EXCLUDED.total_invoices,
             total_quotations = EXCLUDED.total_quotations,
             total_service_requests = EXCLUDED.total_service_requests,
             database_size_bytes = EXCLUDED.database_size_bytes,
             customer_db_bytes = EXCLUDED.customer_db_bytes,
             invoice_db_bytes = EXCLUDED.invoice_db_bytes,
             product_db_bytes = EXCLUDED.product_db_bytes,
             service_db_bytes = EXCLUDED.service_db_bytes,
             other_db_bytes = EXCLUDED.other_db_bytes,
             file_storage_bytes = EXCLUDED.file_storage_bytes,
             file_count = EXCLUDED.file_count,
             calculated_at = EXCLUDED.calculated_at`,
          [
            organizationId,
            userCounts.get(organizationId) ?? 0,
            activeUserCounts.get(organizationId) ?? 0,
            disabledUserCounts.get(organizationId) ?? 0,
            customerCounts.get(organizationId) ?? 0,
            leadCounts.get(organizationId) ?? 0,
            prodCnt,
            prodCnt + spareCnt,
            invoiceCounts.get(organizationId) ?? 0,
            quotationCounts.get(organizationId) ?? 0,
            serviceCounts.get(organizationId) ?? 0,
            databaseSizeBytes,
            customerDbBytes,
            invoiceDbBytes,
            productDbBytes,
            serviceDbBytes,
            otherDbBytes,
            fileStorageBytes,
            fileCount,
            now,
          ],
        );

        if (orgFiles) {
          for (const [cat, stats] of orgFiles) {
            await manager.query(
              `INSERT INTO organization_storage_breakdown (
                 organization_id, storage_category, file_count, storage_size_bytes, calculated_at
               ) VALUES ($1, $2, $3, $4, $5)
               ON CONFLICT (organization_id, storage_category) DO UPDATE SET
                 file_count = EXCLUDED.file_count,
                 storage_size_bytes = EXCLUDED.storage_size_bytes,
                 calculated_at = EXCLUDED.calculated_at`,
              [organizationId, cat, stats.count, stats.bytes, now],
            );
          }
        }
        await manager.query(
          `DELETE FROM organization_storage_breakdown
           WHERE organization_id = $1 AND calculated_at < $2`,
          [organizationId, now],
        );
      }
    });
  }

  public async getStorageOverview() {
    await this.ensureFreshSnapshots();
    const [physicalDatabaseBytes, orgRows, categoryRows] = await Promise.all([
      this.getPhysicalDatabaseBytes(),
      dbConfig.query(
        `SELECT
           o.organization_id AS "organizationId",
           o.name AS "organizationName",
           o.slug AS "organizationCode",
           COALESCE(o.status, CASE WHEN o.is_active THEN 'active' ELSE 'inactive' END) AS status,
           COALESCE(s.database_size_bytes, 0)::bigint AS "databaseSizeBytes",
           COALESCE(s.customer_db_bytes, 0)::bigint AS "customerDbBytes",
           COALESCE(s.invoice_db_bytes, 0)::bigint AS "invoiceDbBytes",
           COALESCE(s.product_db_bytes, 0)::bigint AS "productDbBytes",
           COALESCE(s.service_db_bytes, 0)::bigint AS "serviceDbBytes",
           COALESCE(s.other_db_bytes, 0)::bigint AS "otherDbBytes",
           COALESCE(s.file_storage_bytes, 0)::bigint AS "fileStorageBytes",
           COALESCE(s.file_count, 0)::int AS "fileCount",
           COALESCE(s.calculated_at, 0)::bigint AS "calculatedAt"
         FROM organizations o
         LEFT JOIN organization_usage_snapshots s ON s.organization_id = o.organization_id
         ORDER BY COALESCE(s.database_size_bytes, 0) + COALESCE(s.file_storage_bytes, 0) DESC`,
      ),
      dbConfig.query(
        `SELECT
           storage_category AS category,
           COALESCE(SUM(file_count), 0)::int AS "fileCount",
           COALESCE(SUM(storage_size_bytes), 0)::bigint AS "storageSizeBytes"
         FROM organization_storage_breakdown
         GROUP BY storage_category
         ORDER BY "storageSizeBytes" DESC`,
      ),
    ]);

    const organizations = orgRows.map((r: any) => ({
      ...r,
      databaseSizeBytes: Number(r.databaseSizeBytes || 0),
      customerDbBytes: Number(r.customerDbBytes || 0),
      invoiceDbBytes: Number(r.invoiceDbBytes || 0),
      productDbBytes: Number(r.productDbBytes || 0),
      serviceDbBytes: Number(r.serviceDbBytes || 0),
      otherDbBytes: Number(r.otherDbBytes || 0),
      fileStorageBytes: Number(r.fileStorageBytes || 0),
      fileCount: Number(r.fileCount || 0),
      calculatedAt: Number(r.calculatedAt || 0),
    }));

    const logicalTenantDatabaseBytes = organizations.reduce(
      (sum: number, o: any) => sum + o.databaseSizeBytes,
      0,
    );
    const totalFileStorageBytes = organizations.reduce(
      (sum: number, o: any) => sum + o.fileStorageBytes,
      0,
    );
    const totalFiles = organizations.reduce((sum: number, o: any) => sum + o.fileCount, 0);

    return {
      physicalDatabaseBytes,
      logicalTenantDatabaseBytes,
      sharedAndIndexOverheadBytes: Math.max(0, physicalDatabaseBytes - logicalTenantDatabaseBytes),
      totalFileStorageBytes,
      totalStorageBytes: logicalTenantDatabaseBytes + totalFileStorageBytes,
      totalFiles,
      fileCategories: categoryRows.map((c: any) => ({
        category: c.category,
        fileCount: Number(c.fileCount || 0),
        storageSizeBytes: Number(c.storageSizeBytes || 0),
      })),
      organizations,
    };
  }
}
