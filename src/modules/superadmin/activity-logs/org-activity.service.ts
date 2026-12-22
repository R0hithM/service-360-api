import { Service } from 'typedi';
import { dbConfig } from '../../../config/db';
import { unixSeconds } from '../../../utils/unix-time';

export interface LogOrgActivityInput {
  organizationId: string;
  userId?: string | null;
  actorName?: string | null;
  activityType: string;
  description: string;
  referenceId?: string | null;
}

@Service()
export class OrganizationActivityService {
  /**
   * Non-blocking logger for organization-level business & security actions.
   */
  static async log(input: LogOrgActivityInput): Promise<void> {
    try {
      await dbConfig.query(
        `INSERT INTO organization_activity_logs (
           organization_id, user_id, actor_name, activity_type, description, reference_id, created_at
         ) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          input.organizationId,
          input.userId ?? null,
          input.actorName ?? null,
          input.activityType,
          input.description,
          input.referenceId ?? null,
          unixSeconds(),
        ],
      );
    } catch (err) {
      console.warn('[OrganizationActivityService.log] non-fatal error:', err);
    }
  }

  async list(filter: {
    organizationId?: string;
    userId?: string;
    activityType?: string;
    fromTs?: number;
    toTs?: number;
    search?: string;
    page?: number;
    limit?: number;
  }) {
    const page = Math.max(1, filter.page ?? 1);
    const limit = Math.min(100, Math.max(1, filter.limit ?? 25));

    const params: unknown[] = [];
    const where: string[] = ['1 = 1'];

    if (filter.organizationId && filter.organizationId !== 'all') {
      params.push(filter.organizationId);
      where.push(`a.organization_id = $${params.length}`);
    }
    if (filter.userId && filter.userId !== 'all') {
      params.push(filter.userId);
      where.push(`a.user_id = $${params.length}`);
    }
    if (filter.activityType && filter.activityType !== 'all') {
      params.push(filter.activityType);
      where.push(`a.activity_type = $${params.length}`);
    }
    if (filter.fromTs) {
      params.push(filter.fromTs);
      where.push(`a.created_at >= $${params.length}`);
    }
    if (filter.toTs) {
      params.push(filter.toTs);
      where.push(`a.created_at <= $${params.length}`);
    }
    if (filter.search?.trim()) {
      params.push(`%${filter.search.trim()}%`);
      const p = `$${params.length}`;
      where.push(
        `(a.description ILIKE ${p} OR COALESCE(a.actor_name, '') ILIKE ${p} OR COALESCE(o.name, '') ILIKE ${p} OR a.activity_type ILIKE ${p})`,
      );
    }

    const whereSql = where.join(' AND ');
    const countRows = await dbConfig.query(
      `SELECT COUNT(*)::int AS total
       FROM organization_activity_logs a
       LEFT JOIN organizations o ON o.organization_id = a.organization_id
       WHERE ${whereSql}`,
      params,
    );
    const total = Number(countRows[0]?.total ?? 0);

    const rows = await dbConfig.query(
      `SELECT
         a.activity_id AS "activityId",
         a.organization_id AS "organizationId",
         o.name AS "organizationName",
         a.user_id AS "userId",
         COALESCE(a.actor_name, u.full_name, 'System') AS "actorName",
         a.activity_type AS "activityType",
         a.description,
         a.reference_id AS "referenceId",
         a.created_at AS "createdAt"
       FROM organization_activity_logs a
       LEFT JOIN organizations o ON o.organization_id = a.organization_id
       LEFT JOIN users u ON u.user_id = a.user_id
       WHERE ${whereSql}
       ORDER BY a.created_at DESC
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, limit, (page - 1) * limit],
    );

    return {
      items: rows.map((r: any) => ({
        ...r,
        createdAt: Number(r.createdAt || 0),
      })),
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit) || 1,
      },
    };
  }
}
