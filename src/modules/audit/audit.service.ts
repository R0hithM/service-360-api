import { Service } from 'typedi';
import { dbConfig } from '../../config/db';
import { AuditLog } from '../../models/entities/audit-log';
import { logger } from '../../utils/logger';
import { unixSeconds } from '../../utils/unix-time';
import type {
  AuditFilterOptionsDto,
  AuditListFilter,
  AuditListResult,
  AuditLogDto,
  AuditOverviewDto,
  AuditSeverity,
  AuditStatus,
  RecordAuditLogInput,
} from './audit.schema';

function mapRow(row: Record<string, unknown>): AuditLogDto {
  return {
    id: String(row.id ?? row.audit_log_id),
    organizationId: String(row.organizationId ?? row.organization_id),
    actorUserId: (row.actorUserId ?? row.actor_user_id ?? null) as string | null,
    actorName: String(row.actorName ?? row.actor_name ?? 'System'),
    actorRole: (row.actorRole ?? row.actor_role ?? null) as string | null,
    staffId: (row.staffId ?? row.staff_id ?? null) as string | null,
    module: String(row.module ?? ''),
    action: String(row.action ?? ''),
    entityType: String(row.entityType ?? row.entity_type ?? ''),
    entityId: (row.entityId ?? row.entity_id ?? null) as string | null,
    entityLabel: (row.entityLabel ?? row.entity_label ?? null) as string | null,
    description: String(row.description ?? ''),
    severity: (row.severity ?? 'info') as AuditSeverity,
    status: (row.status ?? 'Success') as AuditStatus,
    oldValue: (row.oldValue ?? row.old_value ?? null) as Record<string, unknown> | null,
    newValue: (row.newValue ?? row.new_value ?? null) as Record<string, unknown> | null,
    ipAddress: (row.ipAddress ?? row.ip_address ?? null) as string | null,
    userAgent: (row.userAgent ?? row.user_agent ?? null) as string | null,
    createdDate: Number(row.createdDate ?? row.created_date ?? 0),
  };
}

function buildWhereClause(organizationId: string, filter: AuditListFilter) {
  const conditions: string[] = ['organization_id = $1'];
  const params: unknown[] = [organizationId];

  if (filter.module && filter.module !== 'All') {
    params.push(filter.module);
    conditions.push(`LOWER(module) = LOWER($${params.length})`);
  }
  if (filter.action && filter.action !== 'All') {
    params.push(filter.action);
    conditions.push(`LOWER(action) = LOWER($${params.length})`);
  }
  if (filter.actorUserId && filter.actorUserId !== 'All') {
    params.push(filter.actorUserId);
    conditions.push(`actor_user_id = $${params.length}`);
  }
  if (filter.staffId && filter.staffId !== 'All') {
    params.push(filter.staffId);
    conditions.push(`staff_id = $${params.length}`);
  }
  if (filter.severity && filter.severity !== 'All') {
    params.push(filter.severity);
    conditions.push(`LOWER(severity) = LOWER($${params.length})`);
  }
  if (filter.status && filter.status !== 'All') {
    params.push(filter.status);
    conditions.push(`LOWER(status) = LOWER($${params.length})`);
  }
  if (filter.entityType) {
    params.push(filter.entityType);
    conditions.push(`LOWER(entity_type) = LOWER($${params.length})`);
  }
  if (filter.entityId) {
    params.push(filter.entityId);
    const idx = params.length;
    conditions.push(`(entity_id = $${idx} OR entity_label = $${idx})`);
  }
  if (typeof filter.fromDate === 'number' && Number.isFinite(filter.fromDate)) {
    params.push(Math.floor(filter.fromDate));
    conditions.push(`created_date >= $${params.length}`);
  }
  if (typeof filter.toDate === 'number' && Number.isFinite(filter.toDate)) {
    params.push(Math.floor(filter.toDate));
    conditions.push(`created_date <= $${params.length}`);
  }
  if (filter.search && filter.search.trim().length > 0) {
    params.push(`%${filter.search.trim()}%`);
    const idx = params.length;
    conditions.push(
      `(description ILIKE $${idx} OR COALESCE(entity_label, '') ILIKE $${idx} OR COALESCE(entity_id, '') ILIKE $${idx} OR actor_name ILIKE $${idx} OR module ILIKE $${idx})`,
    );
  }

  return { whereSql: conditions.join(' AND '), params };
}

@Service()
export class AuditService {
  private tableReady = false;

  private async ensureTable(): Promise<void> {
    if (this.tableReady) return;
    await dbConfig.query(`
      CREATE TABLE IF NOT EXISTS audit_logs (
        audit_log_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        organization_id UUID NOT NULL,
        actor_user_id UUID NULL,
        actor_name VARCHAR(150) NOT NULL,
        actor_role VARCHAR(100) NULL,
        staff_id UUID NULL,
        module VARCHAR(60) NOT NULL,
        action VARCHAR(40) NOT NULL,
        entity_type VARCHAR(60) NOT NULL,
        entity_id VARCHAR(120) NULL,
        entity_label VARCHAR(255) NULL,
        description TEXT NOT NULL,
        severity VARCHAR(20) NOT NULL DEFAULT 'info',
        status VARCHAR(20) NOT NULL DEFAULT 'Success',
        old_value JSONB NULL,
        new_value JSONB NULL,
        ip_address VARCHAR(64) NULL,
        user_agent VARCHAR(255) NULL,
        created_date BIGINT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_audit_logs_org_created ON audit_logs (organization_id, created_date DESC);
      CREATE INDEX IF NOT EXISTS idx_audit_logs_org_module_action ON audit_logs (organization_id, module, action);
      CREATE INDEX IF NOT EXISTS idx_audit_logs_org_actor ON audit_logs (organization_id, actor_user_id);
    `);
    this.tableReady = true;
  }

  async recordAuditLog(input: RecordAuditLogInput): Promise<void> {
    try {
      await this.ensureTable();
      await dbConfig.query(
        `INSERT INTO audit_logs (
           organization_id, actor_user_id, actor_name, actor_role, staff_id,
           module, action, entity_type, entity_id, entity_label, description,
           severity, status, old_value, new_value, ip_address, user_agent, created_date
         ) VALUES (
           $1, $2, $3, $4, $5,
           $6, $7, $8, $9, $10, $11,
           $12, $13, $14::jsonb, $15::jsonb, $16, $17, $18
         )`,
        [
          input.organizationId,
          input.actorUserId ?? null,
          (input.actorName || 'System').slice(0, 150),
          input.actorRole ? input.actorRole.slice(0, 100) : null,
          input.staffId ?? null,
          input.module.slice(0, 60),
          input.action.slice(0, 40),
          input.entityType.slice(0, 60),
          input.entityId ? String(input.entityId).slice(0, 120) : null,
          input.entityLabel ? input.entityLabel.slice(0, 255) : null,
          input.description,
          input.severity ?? 'info',
          input.status ?? 'Success',
          input.oldValue ? JSON.stringify(input.oldValue) : null,
          input.newValue ? JSON.stringify(input.newValue) : null,
          input.ipAddress ? input.ipAddress.slice(0, 64) : null,
          input.userAgent ? input.userAgent.slice(0, 255) : null,
          input.createdDate ?? unixSeconds(),
        ],
      );
    } catch (err: unknown) {
      logger.warn('AuditService.recordAuditLog failed', {
        organizationId: input.organizationId,
        module: input.module,
        action: input.action,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  private async enrichProductNames(organizationId: string, logs: AuditLogDto[]): Promise<AuditLogDto[]> {
    const ids = new Set<string>();
    const collect = (obj: Record<string, unknown> | null) => {
      if (!obj || !Array.isArray(obj.products)) return;
      for (const item of obj.products) {
        if (item && typeof item === 'object') {
          const pid = (item as Record<string, unknown>).productId;
          if (typeof pid === 'string' && /^[0-9a-f-]{36}$/i.test(pid)) ids.add(pid);
        }
      }
    };
    logs.forEach((l) => {
      collect(l.oldValue);
      collect(l.newValue);
    });
    // Resolve raw UUID entityIds on Services to request_number (e.g. SR-10009)
    const srIds = new Set<string>();
    for (const l of logs) {
      if (
        l.module === 'Services' &&
        l.entityId &&
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(l.entityId)
      ) {
        srIds.add(l.entityId);
      }
    }
    let srMap = new Map<string, string>();
    if (srIds.size > 0) {
      try {
        const srRows = (await dbConfig.query(
          `SELECT service_request_id AS id, request_number AS code FROM customer_service_requests WHERE organization_id = $1 AND service_request_id = ANY($2::uuid[])`,
          [organizationId, Array.from(srIds)],
        )) as Array<{ id: string; code: string }>;
        srMap = new Map(srRows.map((r) => [r.id, r.code]));
      } catch {
        // non-blocking
      }
    }

    const withSrCodes =
      srMap.size > 0
        ? logs.map((l) => {
            const code = l.entityId ? srMap.get(l.entityId) : undefined;
            if (!code) return l;
            return {
              ...l,
              entityLabel: code,
              description: l.description.replace(l.entityId!, code),
            };
          })
        : logs;

    if (ids.size === 0) return withSrCodes;

    try {
      const rows = (await dbConfig.query(
        `SELECT product_id AS id, name FROM products WHERE organization_id = $1 AND product_id = ANY($2::uuid[])`,
        [organizationId, Array.from(ids)],
      )) as Array<{ id: string; name: string }>;
      const nameMap = new Map(rows.map((r) => [r.id, r.name]));

      const apply = (obj: Record<string, unknown> | null) => {
        if (!obj || !Array.isArray(obj.products)) return obj;
        return {
          ...obj,
          products: obj.products.map((item) => {
            if (!item || typeof item !== 'object') return item;
            const rec = item as Record<string, unknown>;
            const pid = typeof rec.productId === 'string' ? rec.productId : null;
            return pid && nameMap.has(pid) && !rec.productName
              ? { ...rec, productName: nameMap.get(pid) }
              : item;
          }),
        };
      };

      return withSrCodes.map((l) => ({
        ...l,
        oldValue: apply(l.oldValue),
        newValue: apply(l.newValue),
      }));
    } catch {
      return withSrCodes;
    }
  }

  async listAuditLogs(
    organizationId: string,
    filter: AuditListFilter = {},
  ): Promise<AuditListResult> {
    await this.ensureTable();
    const page = Math.max(1, Math.trunc(Number(filter.page) || 1));
    const limit = Math.min(Math.max(1, Math.trunc(Number(filter.limit) || 25)), 100);
    const offset = (page - 1) * limit;
    const { whereSql, params } = buildWhereClause(organizationId, filter);

    const countRows = (await dbConfig.query(
      `SELECT COUNT(*)::int AS total FROM audit_logs WHERE ${whereSql}`,
      params,
    )) as Array<{ total: number }>;
    const totalElements = Number(countRows[0]?.total ?? 0);

    const rows = (await dbConfig.query(
      `SELECT
         audit_log_id AS id,
         organization_id AS "organizationId",
         actor_user_id AS "actorUserId",
         actor_name AS "actorName",
         actor_role AS "actorRole",
         staff_id AS "staffId",
         module,
         action,
         entity_type AS "entityType",
         entity_id AS "entityId",
         entity_label AS "entityLabel",
         description,
         severity,
         status,
         old_value AS "oldValue",
         new_value AS "newValue",
         ip_address AS "ipAddress",
         user_agent AS "userAgent",
         created_date AS "createdDate"
       FROM audit_logs
       WHERE ${whereSql}
       ORDER BY created_date DESC
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, limit, offset],
    )) as Array<Record<string, unknown>>;

    const mapped = await this.enrichProductNames(organizationId, rows.map(mapRow));
    return {
      items: mapped,
      page,
      limit,
      totalElements,
      totalPages: Math.max(1, Math.ceil(totalElements / limit)),
    };
  }

  async getOverview(
    organizationId: string,
    filter: AuditListFilter = {},
  ): Promise<AuditOverviewDto> {
    await this.ensureTable();
    const { whereSql, params } = buildWhereClause(organizationId, filter);
    const now = new Date();
    const startOfToday = Math.floor(
      new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime() / 1000,
    );

    const rows = (await dbConfig.query(
      `SELECT
         COUNT(*)::int AS total,
         COUNT(*) FILTER (WHERE created_date >= $${params.length + 1})::int AS "todayCount",
         COUNT(*) FILTER (WHERE LOWER(status) = 'failed' OR LOWER(severity) IN ('destructive', 'warning'))::int AS "failedOrAlertCount",
         COUNT(DISTINCT actor_name)::int AS "uniqueActors"
       FROM audit_logs
       WHERE ${whereSql}`,
      [...params, startOfToday],
    )) as Array<{
      total: number;
      todayCount: number;
      failedOrAlertCount: number;
      uniqueActors: number;
    }>;

    const r = rows[0];
    return {
      total: Number(r?.total ?? 0),
      todayCount: Number(r?.todayCount ?? 0),
      failedOrAlertCount: Number(r?.failedOrAlertCount ?? 0),
      uniqueActors: Number(r?.uniqueActors ?? 0),
    };
  }

  async getFilterOptions(organizationId: string): Promise<AuditFilterOptionsDto> {
    await this.ensureTable();
    const [modules, actions, actors] = await Promise.all([
      dbConfig.query(
        `SELECT DISTINCT module FROM audit_logs WHERE organization_id = $1 ORDER BY module ASC`,
        [organizationId],
      ) as Promise<Array<{ module: string }>>,
      dbConfig.query(
        `SELECT DISTINCT action FROM audit_logs WHERE organization_id = $1 ORDER BY action ASC`,
        [organizationId],
      ) as Promise<Array<{ action: string }>>,
      dbConfig.query(
        `SELECT DISTINCT
           actor_user_id AS "actorUserId",
           staff_id AS "staffId",
           actor_name AS name,
           actor_role AS role
         FROM audit_logs
         WHERE organization_id = $1
         ORDER BY actor_name ASC`,
        [organizationId],
      ) as Promise<
        Array<{
          actorUserId: string | null;
          staffId: string | null;
          name: string;
          role: string | null;
        }>
      >,
    ]);

    return {
      modules: modules.map((m) => m.module),
      actions: actions.map((a) => a.action),
      actors,
    };
  }

  async getById(organizationId: string, id: string): Promise<AuditLogDto | null> {
    await this.ensureTable();
    const rows = (await dbConfig.query(
      `SELECT
         audit_log_id AS id,
         organization_id AS "organizationId",
         actor_user_id AS "actorUserId",
         actor_name AS "actorName",
         actor_role AS "actorRole",
         staff_id AS "staffId",
         module,
         action,
         entity_type AS "entityType",
         entity_id AS "entityId",
         entity_label AS "entityLabel",
         description,
         severity,
         status,
         old_value AS "oldValue",
         new_value AS "newValue",
         ip_address AS "ipAddress",
         user_agent AS "userAgent",
         created_date AS "createdDate"
       FROM audit_logs
       WHERE organization_id = $1 AND audit_log_id = $2
       LIMIT 1`,
      [organizationId, id],
    )) as Array<Record<string, unknown>>;

    return rows[0] ? mapRow(rows[0]) : null;
  }
}
