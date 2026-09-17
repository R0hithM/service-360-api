import { Service } from 'typedi';
import { dbConfig } from '../../config/db';
import { MasterAuditLog } from '../../models/entities/master-audit-log';

/** master_audit_log row enriched with the performing user's name (null when unknown/deleted). */
export interface MasterAuditLogWithUser extends MasterAuditLog {
  performedByFullName: string | null;
}

@Service()
export class MasterAuditRepository {
  async listByRecord(
    organizationId: string,
    masterTable: string,
    recordId: string,
  ): Promise<MasterAuditLogWithUser[]> {
    const rows = await dbConfig
      .getRepository(MasterAuditLog)
      .createQueryBuilder('a')
      .select([
        'a.audit_id AS audit_id',
        'a.organization_id AS organization_id',
        'a.master_table AS master_table',
        'a.record_id AS record_id',
        'a.action AS action',
        'a.field_changes AS field_changes',
        'a.performed_by AS performed_by',
        'a.performed_date AS performed_date',
      ])
      .leftJoin('users', 'u', 'u.user_id = a.performed_by')
      .addSelect('u.full_name AS performed_by_full_name')
      .where('a.organization_id = :organizationId', { organizationId })
      .andWhere('a.master_table = :masterTable', { masterTable })
      .andWhere('a.record_id = :recordId', { recordId })
      .orderBy('a.performed_date', 'DESC')
      .getRawMany<{
        audit_id: string;
        organization_id: string;
        master_table: string;
        record_id: string;
        action: 'INSERT' | 'UPDATE' | 'DELETE';
        field_changes: unknown;
        performed_by: string | null;
        performed_date: string | number;
        performed_by_full_name: string | null;
      }>();

    return rows.map((r) => ({
      auditId: r.audit_id,
      organizationId: r.organization_id,
      masterTable: r.master_table,
      recordId: r.record_id,
      action: r.action,
      fieldChanges: (r.field_changes ?? null) as MasterAuditLog['fieldChanges'],
      performedBy: r.performed_by ?? null,
      performedDate: Number(r.performed_date),
      performedByFullName: r.performed_by_full_name ?? null,
    }));
  }
}
