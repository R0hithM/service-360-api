import { randomUUID } from 'crypto';
import { Service } from 'typedi';
import { dbConfig } from '../../../config/db';
import { ApiError } from '../../../models/api-error';
import { SuperAdmin } from '../../../models/entities/super-admin';
import { SuperAdminAuditLog } from '../../../models/entities/super-admin-audit-log';
import { hashPassword, verifyPassword } from '../../../utils/password';
import { unixSeconds } from '../../../utils/unix-time';
import { signSuperAdminToken } from '../superadmin.middleware';

@Service()
export class SuperAdminAuthService {
  async login(
    identifier: string,
    password: string,
    ipAddress?: string | null,
  ) {
    const normalized = identifier.trim().toLowerCase();
    const repo = dbConfig.getRepository(SuperAdmin);
    const admin = await repo.findOne({
      where: [{ email: normalized }, { username: normalized }],
    });

    if (!admin) {
      throw new ApiError('SuperAdmin.login', 'Invalid credentials', 401);
    }
    if (admin.status !== 'active') {
      throw new ApiError('SuperAdmin.login', 'Super Admin account is inactive or suspended', 403);
    }

    const ok = await verifyPassword(password, admin.passwordHash);
    if (!ok) {
      throw new ApiError('SuperAdmin.login', 'Invalid credentials', 401);
    }

    const now = unixSeconds();
    admin.lastLoginAt = now;
    admin.updatedAt = now;
    await repo.save(admin);

    const sessionId = randomUUID();
    const token = signSuperAdminToken({
      sub: admin.superAdminId,
      username: admin.username,
      email: admin.email,
      sessionId,
    });

    await dbConfig.getRepository(SuperAdminAuditLog).save(
      dbConfig.getRepository(SuperAdminAuditLog).create({
        superAdminId: admin.superAdminId,
        action: 'superadmin.login',
        targetType: 'super_admin',
        targetId: admin.superAdminId,
        result: 'success',
        metadata: { sessionId },
        ipAddress: ipAddress ?? null,
        createdAt: now,
      }),
    );

    return {
      token,
      superAdmin: {
        superAdminId: admin.superAdminId,
        username: admin.username,
        email: admin.email,
        fullName: admin.fullName,
        status: admin.status,
        lastLoginAt: admin.lastLoginAt,
      },
    };
  }

  async getProfile(superAdminId: string) {
    const admin = await dbConfig.getRepository(SuperAdmin).findOne({
      where: { superAdminId },
    });
    if (!admin) {
      throw new ApiError('SuperAdmin.me', 'Super Admin not found', 404);
    }
    return {
      superAdminId: admin.superAdminId,
      username: admin.username,
      email: admin.email,
      fullName: admin.fullName,
      status: admin.status,
      lastLoginAt: admin.lastLoginAt,
      createdAt: admin.createdAt,
    };
  }

  async updateProfile(
    superAdminId: string,
    input: { fullName?: string; email?: string },
    ipAddress?: string | null,
  ) {
    const repo = dbConfig.getRepository(SuperAdmin);
    const admin = await repo.findOne({ where: { superAdminId } });
    if (!admin) {
      throw new ApiError('SuperAdmin.profile', 'Super Admin not found', 404);
    }

    const now = unixSeconds();
    if (input.fullName?.trim()) admin.fullName = input.fullName.trim();
    if (input.email?.trim()) admin.email = input.email.trim().toLowerCase();
    admin.updatedAt = now;
    await repo.save(admin);

    await dbConfig.getRepository(SuperAdminAuditLog).save(
      dbConfig.getRepository(SuperAdminAuditLog).create({
        superAdminId,
        action: 'superadmin.profile_update',
        targetType: 'super_admin',
        targetId: superAdminId,
        result: 'success',
        metadata: { fields: Object.keys(input) },
        ipAddress: ipAddress ?? null,
        createdAt: now,
      }),
    );

    return this.getProfile(superAdminId);
  }

  async changePassword(
    superAdminId: string,
    currentPassword: string,
    newPassword: string,
    ipAddress?: string | null,
  ) {
    const repo = dbConfig.getRepository(SuperAdmin);
    const admin = await repo.findOne({ where: { superAdminId } });
    if (!admin) {
      throw new ApiError('SuperAdmin.changePassword', 'Super Admin not found', 404);
    }
    const ok = await verifyPassword(currentPassword, admin.passwordHash);
    if (!ok) {
      throw new ApiError('SuperAdmin.changePassword', 'Current password is incorrect', 400);
    }
    if (newPassword.length < 10) {
      throw new ApiError('SuperAdmin.changePassword', 'New password must be at least 10 characters', 400);
    }

    const now = unixSeconds();
    admin.passwordHash = await hashPassword(newPassword);
    admin.updatedAt = now;
    await repo.save(admin);

    await dbConfig.getRepository(SuperAdminAuditLog).save(
      dbConfig.getRepository(SuperAdminAuditLog).create({
        superAdminId,
        action: 'superadmin.password_change',
        targetType: 'super_admin',
        targetId: superAdminId,
        result: 'success',
        metadata: null,
        ipAddress: ipAddress ?? null,
        createdAt: now,
      }),
    );

    return { changed: true };
  }

  async logout(superAdminId: string, sessionId: string, ipAddress?: string | null) {
    await dbConfig.getRepository(SuperAdminAuditLog).save(
      dbConfig.getRepository(SuperAdminAuditLog).create({
        superAdminId,
        action: 'superadmin.logout',
        targetType: 'super_admin',
        targetId: superAdminId,
        result: 'success',
        metadata: { sessionId },
        ipAddress: ipAddress ?? null,
        createdAt: unixSeconds(),
      }),
    );
    return { loggedOut: true };
  }
}
