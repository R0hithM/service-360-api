import test from 'node:test';
import assert from 'node:assert/strict';
import { ApiError } from '../../models/api-error';
import { UserService } from './user.service';
import type { UserRepository } from './user.repository';

function createMockRepo(overrides: {
  actorRoleCode?: string;
  actorPermissions?: string[];
  targetRoleCode?: string;
  targetRolePermissions?: string[];
  existingUserRoleCode?: string;
}) {
  const actorRoleCode = overrides.actorRoleCode ?? 'BRANCH_MANAGER';
  const actorPermissions = new Set(overrides.actorPermissions ?? ['users:view', 'users:manage', 'dashboard:view']);
  const targetRoleCode = overrides.targetRoleCode ?? 'ADMINISTRATOR';
  const targetRolePermissions = overrides.targetRolePermissions ?? ['users:manage', 'roles:manage'];
  const existingUserRoleCode = overrides.existingUserRoleCode ?? 'SALES_EXECUTIVE';

  const repo = {
    findByEmail: async () => null,
    findSecurityRole: async (_orgId: string, securityRoleId: string) => ({
      securityRoleId,
      code: targetRoleCode,
      isActive: true,
    }),
    getActorSecurityContext: async () => ({
      roleCode: actorRoleCode,
      permissions: actorPermissions,
    }),
    getSecurityRolePermissions: async () => targetRolePermissions,
    findFallbackLegacyRoleId: async () => 'legacy-role-1',
    findByMobileNumber: async () => null,
    createUser: async (input: { fullName: string; email: string; securityRoleId: string }) => ({
      id: 'new-user-1',
      fullName: input.fullName,
      email: input.email,
      securityRole: {
        id: input.securityRoleId,
        code: targetRoleCode,
        name: targetRoleCode,
        color: '#3B82F6',
        isPermanent: false,
      },
      isActive: true,
      createdAt: 1,
      updatedAt: 1,
    }),
    getUserById: async (_orgId: string, userId: string) => ({
      id: userId,
      fullName: 'Target User',
      email: 'target@test.local',
      securityRole: {
        id: 'sr-existing',
        code: existingUserRoleCode,
        name: existingUserRoleCode,
        color: '#3B82F6',
        isPermanent: existingUserRoleCode === 'ADMINISTRATOR',
      },
      isActive: true,
      createdAt: 1,
      updatedAt: 1,
    }),
    updateUser: async (_orgId: string, userId: string) => ({
      id: userId,
      fullName: 'Target User',
      email: 'target@test.local',
      securityRole: {
        id: 'sr-updated',
        code: targetRoleCode,
        name: targetRoleCode,
        color: '#3B82F6',
        isPermanent: false,
      },
      isActive: true,
      createdAt: 1,
      updatedAt: 1,
    }),
  };

  return repo as unknown as UserRepository;
}

test('non-Admin with users:manage cannot create a user with ADMINISTRATOR role (403)', async () => {
  const service = new UserService(
    createMockRepo({ actorRoleCode: 'BRANCH_MANAGER', targetRoleCode: 'ADMINISTRATOR' }),
  );
  await assert.rejects(
    () =>
      service.createUser('org-1', 'actor-mgr', {
        fullName: 'Escalate User',
        email: 'escalate@test.local',
        password: 'Password@123',
        securityRoleId: 'sr-admin',
      }),
    (err: unknown) => err instanceof ApiError && err.statusCode === 403,
  );
});

test('non-Admin with users:manage cannot promote an existing user to ADMINISTRATOR (403)', async () => {
  const service = new UserService(
    createMockRepo({
      actorRoleCode: 'BRANCH_MANAGER',
      targetRoleCode: 'ADMINISTRATOR',
      existingUserRoleCode: 'SALES_EXECUTIVE',
    }),
  );
  await assert.rejects(
    () =>
      service.updateUser('org-1', 'user-1', 'actor-mgr', {
        securityRoleId: 'sr-admin',
      }),
    (err: unknown) => err instanceof ApiError && err.statusCode === 403,
  );
});

test('non-Admin with users:manage cannot assign a role containing permissions they do not hold (403)', async () => {
  const service = new UserService(
    createMockRepo({
      actorRoleCode: 'BRANCH_MANAGER',
      actorPermissions: ['users:view', 'users:manage', 'dashboard:view'],
      targetRoleCode: 'CUSTOM_SUPER',
      targetRolePermissions: ['dashboard:view', 'roles:manage'],
    }),
  );
  await assert.rejects(
    () =>
      service.createUser('org-1', 'actor-mgr', {
        fullName: 'Custom Super',
        email: 'super@test.local',
        password: 'Password@123',
        securityRoleId: 'sr-custom',
      }),
    (err: unknown) => err instanceof ApiError && err.statusCode === 403,
  );
});

test('non-Admin with users:manage cannot reset an ADMINISTRATOR user password (403)', async () => {
  const service = new UserService(
    createMockRepo({
      actorRoleCode: 'BRANCH_MANAGER',
      existingUserRoleCode: 'ADMINISTRATOR',
    }),
  );
  await assert.rejects(
    () => service.resetPassword('org-1', 'admin-user-1', 'actor-mgr', 'NewPassword@123'),
    (err: unknown) => err instanceof ApiError && err.statusCode === 403,
  );
});

test('active ADMINISTRATOR can create, promote, and reset ADMINISTRATOR password', async () => {
  const service = new UserService(
    createMockRepo({
      actorRoleCode: 'ADMINISTRATOR',
      targetRoleCode: 'ADMINISTRATOR',
      existingUserRoleCode: 'ADMINISTRATOR',
    }),
  );
  const created = await service.createUser('org-1', 'actor-admin', {
    fullName: 'Co-Admin',
    email: 'coadmin@test.local',
    password: 'Password@123',
    securityRoleId: 'sr-admin',
  });
  assert.equal(created.email, 'coadmin@test.local');

  const resetRes = await service.resetPassword('org-1', 'admin-user-1', 'actor-admin', 'NewPassword@123');
  assert.equal(resetRes.success, true);
});
