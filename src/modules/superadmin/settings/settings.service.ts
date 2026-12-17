import { Service } from 'typedi';
import { dbConfig } from '../../../config/db';
import { SuperAdminAuditLog } from '../../../models/entities/super-admin-audit-log';
import { SuperAdminSetting } from '../../../models/entities/super-admin-setting';
import { unixSeconds } from '../../../utils/unix-time';

@Service()
export class SuperAdminSettingsService {
  async getSettings() {
    const repo = dbConfig.getRepository(SuperAdminSetting);
    let row = await repo.findOne({ where: {} });
    if (!row) {
      row = repo.create({
        sessionTimeoutMinutes: 60,
        auditRetentionDays: 365,
        activityRetentionDays: 180,
        notifyFailedLogins: true,
        notifyNewOrgs: true,
        dashboardDefaultRange: '7d',
        updatedAt: unixSeconds(),
        updatedBy: null,
      });
      row = await repo.save(row);
    }
    return row;
  }

  async updateSettings(
    superAdminId: string,
    input: Partial<{
      sessionTimeoutMinutes: number;
      auditRetentionDays: number;
      activityRetentionDays: number;
      notifyFailedLogins: boolean;
      notifyNewOrgs: boolean;
      dashboardDefaultRange: string;
    }>,
    ipAddress?: string | null,
  ) {
    const repo = dbConfig.getRepository(SuperAdminSetting);
    const current = await this.getSettings();
    const now = unixSeconds();

    if (input.sessionTimeoutMinutes !== undefined) current.sessionTimeoutMinutes = input.sessionTimeoutMinutes;
    if (input.auditRetentionDays !== undefined) current.auditRetentionDays = input.auditRetentionDays;
    if (input.activityRetentionDays !== undefined) current.activityRetentionDays = input.activityRetentionDays;
    if (input.notifyFailedLogins !== undefined) current.notifyFailedLogins = input.notifyFailedLogins;
    if (input.notifyNewOrgs !== undefined) current.notifyNewOrgs = input.notifyNewOrgs;
    if (input.dashboardDefaultRange !== undefined) current.dashboardDefaultRange = input.dashboardDefaultRange;
    current.updatedAt = now;
    current.updatedBy = superAdminId;

    const saved = await repo.save(current);

    await dbConfig.getRepository(SuperAdminAuditLog).save(
      dbConfig.getRepository(SuperAdminAuditLog).create({
        superAdminId,
        action: 'settings.update',
        targetType: 'super_admin_settings',
        targetId: saved.settingId,
        result: 'success',
        metadata: { ...input },
        ipAddress: ipAddress ?? null,
        createdAt: now,
      }),
    );

    return saved;
  }
}
