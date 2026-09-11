import { Service } from 'typedi';
import { dbConfig } from '../../config/db';
import { MasterAuditLog } from '../../models/entities/master-audit-log';

@Service()
export class MasterAuditRepository {
  listByRecord(
    organizationId: string,
    masterTable: string,
    recordId: string,
  ): Promise<MasterAuditLog[]> {
    return dbConfig.getRepository(MasterAuditLog).find({
      where: { organizationId, masterTable, recordId },
      order: { performedDate: 'DESC' },
    });
  }
}
