import { Service } from 'typedi';
import { dbConfig } from '../../../config/db';
import { ApiError } from '../../../models/api-error';
import { Organization } from '../../../models/entities/organization';
import { OrganizationUsageLimit } from '../../../models/entities/organization-usage-limit';
import { SuperAdminAuditLog } from '../../../models/entities/super-admin-audit-log';
import { unixSeconds } from '../../../utils/unix-time';
import { OrganizationUsageAggregatorService } from './usage-aggregator.service';

export type LimitWarningLevel = 'normal' | 'warning_70' | 'high_80' | 'critical_90' | 'limit_reached';

export function computeUsageMetric(used: number, limit: number | null | undefined) {
  if (!limit || limit <= 0) {
    return {
      used,
      limit: null as number | null,
      percentage: null as number | null,
      warningLevel: 'normal' as LimitWarningLevel,
    };
  }
  const pct = Math.min(999, Math.round((used / limit) * 100));
  let warningLevel: LimitWarningLevel = 'normal';
  if (pct >= 100) warningLevel = 'limit_reached';
  else if (pct >= 90) warningLevel = 'critical_90';
  else if (pct >= 80) warningLevel = 'high_80';
  else if (pct >= 70) warningLevel = 'warning_70';

  return { used, limit, percentage: pct, warningLevel };
}

export interface UpdateUsageLimitsInput {
  maxUsers?: number | null;
  maxCustomers?: number | null;
  maxInvoices?: number | null;
  maxDatabaseBytes?: number | null;
  maxFileStorageBytes?: number | null;
  enforceLimits?: boolean;
}

@Service()
export class OrganizationUsageLimitsService {
  constructor(private readonly aggregator: OrganizationUsageAggregatorService) {}

  async listAll() {
    await this.aggregator.ensureFreshSnapshots();
    const rows = (await dbConfig.query(
      `SELECT
         o.organization_id AS "organizationId",
         o.name AS "organizationName",
         o.slug AS "organizationCode",
         COALESCE(o.plan_name, 'Standard') AS "planName",
         COALESCE(o.status, CASE WHEN o.is_active THEN 'active' ELSE 'inactive' END) AS status,
         COALESCE(s.total_users, 0)::int AS "totalUsers",
         COALESCE(s.total_customers, 0)::int AS "totalCustomers",
         COALESCE(s.total_invoices, 0)::int AS "totalInvoices",
         COALESCE(s.database_size_bytes, 0)::bigint AS "databaseSizeBytes",
         COALESCE(s.file_storage_bytes, 0)::bigint AS "fileStorageBytes",
         l.max_users AS "maxUsers",
         l.max_customers AS "maxCustomers",
         l.max_invoices AS "maxInvoices",
         l.max_database_bytes AS "maxDatabaseBytes",
         l.max_file_storage_bytes AS "maxFileStorageBytes",
         COALESCE(l.enforce_limits, FALSE) AS "enforceLimits",
         l.updated_at AS "updatedAt"
       FROM organizations o
       LEFT JOIN organization_usage_snapshots s ON s.organization_id = o.organization_id
       LEFT JOIN organization_usage_limits l ON l.organization_id = o.organization_id
       ORDER BY o.name ASC`,
    )) as Array<any>;

    return rows.map((r) => {
      const users = computeUsageMetric(Number(r.totalUsers || 0), r.maxUsers ? Number(r.maxUsers) : null);
      const customers = computeUsageMetric(
        Number(r.totalCustomers || 0),
        r.maxCustomers ? Number(r.maxCustomers) : null,
      );
      const invoices = computeUsageMetric(
        Number(r.totalInvoices || 0),
        r.maxInvoices ? Number(r.maxInvoices) : null,
      );
      const database = computeUsageMetric(
        Number(r.databaseSizeBytes || 0),
        r.maxDatabaseBytes ? Number(r.maxDatabaseBytes) : null,
      );
      const fileStorage = computeUsageMetric(
        Number(r.fileStorageBytes || 0),
        r.maxFileStorageBytes ? Number(r.maxFileStorageBytes) : null,
      );

      const levels: LimitWarningLevel[] = [
        users.warningLevel,
        customers.warningLevel,
        invoices.warningLevel,
        database.warningLevel,
        fileStorage.warningLevel,
      ];
      const rank: Record<LimitWarningLevel, number> = {
        normal: 0,
        warning_70: 1,
        high_80: 2,
        critical_90: 3,
        limit_reached: 4,
      };
      const highestWarning = levels.reduce<LimitWarningLevel>(
        (best, cur) => (rank[cur] > rank[best] ? cur : best),
        'normal',
      );

      return {
        organizationId: r.organizationId,
        organizationName: r.organizationName,
        organizationCode: r.organizationCode,
        planName: r.planName,
        status: r.status,
        enforceLimits: Boolean(r.enforceLimits),
        updatedAt: r.updatedAt ? Number(r.updatedAt) : null,
        highestWarning,
        metrics: {
          users,
          customers,
          invoices,
          database,
          fileStorage,
        },
      };
    });
  }

  async getForOrganization(organizationId: string) {
    await this.aggregator.ensureFreshSnapshots();
    const all = await this.listAll();
    const found = all.find((x) => x.organizationId === organizationId);
    if (!found) {
      throw new ApiError('SuperAdmin.usageLimits', 'Organization not found', 404);
    }
    return found;
  }

  async updateForOrganization(
    organizationId: string,
    superAdminId: string,
    input: UpdateUsageLimitsInput,
    ipAddress?: string | null,
  ) {
    const org = await dbConfig.getRepository(Organization).findOne({ where: { organizationId } });
    if (!org) {
      throw new ApiError('SuperAdmin.usageLimits', 'Organization not found', 404);
    }

    const now = unixSeconds();

    await dbConfig.transaction(async (manager) => {
      const repo = manager.getRepository(OrganizationUsageLimit);
      const auditRepo = manager.getRepository(SuperAdminAuditLog);

      await manager.query(
        `INSERT INTO organization_usage_limits (organization_id, enforce_limits, updated_by, updated_at)
         VALUES ($1, FALSE, $2, $3)
         ON CONFLICT (organization_id) DO NOTHING`,
        [organizationId, superAdminId, now],
      );

      const row = await repo.findOne({
        where: { organizationId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!row) {
        throw new ApiError('SuperAdmin.usageLimits', 'Usage limit record not found', 404);
      }

      const cleanPos = (v: number | null | undefined) =>
        v === null ? null : v !== undefined && Number(v) > 0 ? Math.floor(Number(v)) : null;

      if (input.maxUsers !== undefined) row.maxUsers = cleanPos(input.maxUsers);
      if (input.maxCustomers !== undefined) row.maxCustomers = cleanPos(input.maxCustomers);
      if (input.maxInvoices !== undefined) row.maxInvoices = cleanPos(input.maxInvoices);
      if (input.maxDatabaseBytes !== undefined) row.maxDatabaseBytes = cleanPos(input.maxDatabaseBytes);
      if (input.maxFileStorageBytes !== undefined) {
        row.maxFileStorageBytes = cleanPos(input.maxFileStorageBytes);
      }
      if (typeof input.enforceLimits === 'boolean') row.enforceLimits = input.enforceLimits;
      row.updatedBy = superAdminId;
      row.updatedAt = now;

      await repo.save(row);

      await auditRepo.save(
        auditRepo.create({
          superAdminId,
          action: 'organization.usage_limits.updated',
          targetType: 'organization',
          targetId: organizationId,
          result: 'success',
          metadata: {
            maxUsers: row.maxUsers,
            maxCustomers: row.maxCustomers,
            maxInvoices: row.maxInvoices,
            maxDatabaseBytes: row.maxDatabaseBytes,
            maxFileStorageBytes: row.maxFileStorageBytes,
            enforceLimits: row.enforceLimits,
          },
          ipAddress: ipAddress ?? null,
          createdAt: now,
        }),
      );
    });

    return this.getForOrganization(organizationId);
  }

  static async assertWithinLimit(
    organizationId: string,
    resource: 'users' | 'customers' | 'invoices' | 'file_storage',
    incomingBytes = 0,
  ): Promise<void> {
    if (!organizationId || !dbConfig.isInitialized) return;

    const limitRows = (await dbConfig.query(
      `SELECT
         max_users AS "maxUsers",
         max_customers AS "maxCustomers",
         max_invoices AS "maxInvoices",
         max_database_bytes AS "maxDatabaseBytes",
         max_file_storage_bytes AS "maxFileStorageBytes",
         enforce_limits AS "enforceLimits"
       FROM organization_usage_limits
       WHERE organization_id = $1`,
      [organizationId],
    )) as Array<{
      maxUsers: number | null;
      maxCustomers: number | null;
      maxInvoices: number | null;
      maxDatabaseBytes: string | number | null;
      maxFileStorageBytes: string | number | null;
      enforceLimits: boolean;
    }>;

    const lim = limitRows[0];
    if (!lim || !lim.enforceLimits) return;

    if (resource === 'users' && lim.maxUsers && lim.maxUsers > 0) {
      const cntRows = (await dbConfig.query(
        `SELECT COUNT(*)::int AS cnt FROM users WHERE organization_id = $1`,
        [organizationId],
      )) as Array<{ cnt: number }>;
      if (Number(cntRows[0]?.cnt ?? 0) >= Number(lim.maxUsers)) {
        throw new ApiError(
          'UsageLimit.exceeded',
          `User limit reached (${lim.maxUsers} max users for this organization).`,
          403,
        );
      }
    } else if (resource === 'customers' && lim.maxCustomers && lim.maxCustomers > 0) {
      const cntRows = (await dbConfig.query(
        `SELECT COUNT(*)::int AS cnt FROM customers WHERE organization_id = $1 AND is_deleted = FALSE`,
        [organizationId],
      )) as Array<{ cnt: number }>;
      if (Number(cntRows[0]?.cnt ?? 0) >= Number(lim.maxCustomers)) {
        throw new ApiError(
          'UsageLimit.exceeded',
          `Customer limit reached (${lim.maxCustomers} max customers for this organization).`,
          403,
        );
      }
    } else if (resource === 'invoices' && lim.maxInvoices && lim.maxInvoices > 0) {
      const cntRows = (await dbConfig.query(
        `SELECT COUNT(*)::int AS cnt FROM invoices WHERE organization_id = $1 AND is_deleted = FALSE`,
        [organizationId],
      )) as Array<{ cnt: number }>;
      if (Number(cntRows[0]?.cnt ?? 0) >= Number(lim.maxInvoices)) {
        throw new ApiError(
          'UsageLimit.exceeded',
          `Invoice limit reached (${lim.maxInvoices} max invoices for this organization).`,
          403,
        );
      }
    } else if (
      resource === 'file_storage' &&
      lim.maxFileStorageBytes &&
      Number(lim.maxFileStorageBytes) > 0
    ) {
      const sizeRows = (await dbConfig.query(
        `SELECT COALESCE(SUM(size_bytes), 0)::bigint AS bytes
         FROM media_assets
         WHERE organization_id = $1 AND is_deleted = FALSE`,
        [organizationId],
      )) as Array<{ bytes: string | number }>;
      const usedBytes = Number(sizeRows[0]?.bytes ?? 0);
      const maxBytes = Number(lim.maxFileStorageBytes);
      if (usedBytes + Math.max(0, incomingBytes) > maxBytes) {
        throw new ApiError(
          'UsageLimit.exceeded',
          'File storage limit reached for this organization.',
          403,
        );
      }
    }

    if (resource !== 'file_storage' && lim.maxDatabaseBytes && Number(lim.maxDatabaseBytes) > 0) {
      const snapRows = (await dbConfig.query(
        `SELECT COALESCE(database_size_bytes, 0)::bigint AS bytes
         FROM organization_usage_snapshots
         WHERE organization_id = $1`,
        [organizationId],
      )) as Array<{ bytes: string | number }>;
      if (Number(snapRows[0]?.bytes ?? 0) >= Number(lim.maxDatabaseBytes)) {
        throw new ApiError(
          'UsageLimit.exceeded',
          'Database storage limit reached for this organization.',
          403,
        );
      }
    }
  }
}
