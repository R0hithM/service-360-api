import { Service } from 'typedi';
import { ApiError } from '../../models/api-error';
import { SecurityRoleRepository } from './security-role.repository';
import {
  CreateSecurityRoleInput,
  PermissionCatalogItemDto,
  SecurityRoleDto,
  SecurityRoleOptionDto,
  UpdateSecurityRoleInput,
} from './security-roles.schema';

@Service()
export class SecurityRoleService {
  constructor(private readonly repo: SecurityRoleRepository) {}

  list(organizationId: string): Promise<SecurityRoleDto[]> {
    return this.repo.list(organizationId);
  }

  listOptions(organizationId: string): Promise<SecurityRoleOptionDto[]> {
    return this.repo.listOptions(organizationId);
  }

  listPermissionsCatalog(): Promise<PermissionCatalogItemDto[]> {
    return this.repo.listPermissionsCatalog();
  }

  async create(
    organizationId: string,
    userId: string,
    input: CreateSecurityRoleInput,
  ): Promise<SecurityRoleDto> {
    const existing = await this.repo.findByName(organizationId, input.name);
    if (existing) {
      throw new ApiError('SecurityRoles.create', 'A security role with this name already exists');
    }
    return this.repo.createCustomRole(organizationId, userId, input);
  }

  async updatePermissions(
    organizationId: string,
    securityRoleId: string,
    userId: string,
    permissions: string[],
  ): Promise<SecurityRoleDto> {
    const role = await this.repo.findById(organizationId, securityRoleId);
    if (!role) {
      throw new ApiError('SecurityRoles.updatePermissions', 'Security role not found');
    }
    return this.repo.replacePermissions(organizationId, securityRoleId, userId, permissions);
  }

  async update(
    organizationId: string,
    securityRoleId: string,
    userId: string,
    input: UpdateSecurityRoleInput,
  ): Promise<SecurityRoleDto> {
    const role = await this.repo.findById(organizationId, securityRoleId);
    if (!role) {
      throw new ApiError('SecurityRoles.update', 'Security role not found');
    }
    if (role.isPermanent && input.name && input.name !== role.name) {
      throw new ApiError('SecurityRoles.update', 'Permanent security roles cannot be renamed');
    }
    if (input.name && input.name !== role.name) {
      const dup = await this.repo.findByName(organizationId, input.name);
      if (dup) {
        throw new ApiError('SecurityRoles.update', 'A security role with this name already exists');
      }
    }
    return this.repo.updateCustomRole(organizationId, securityRoleId, userId, input);
  }

  async remove(organizationId: string, securityRoleId: string): Promise<{ success: boolean }> {
    const role = await this.repo.findById(organizationId, securityRoleId);
    if (!role) {
      throw new ApiError('SecurityRoles.delete', 'Security role not found');
    }
    if (role.isPermanent) {
      throw new ApiError('SecurityRoles.delete', 'Permanent security roles cannot be deleted');
    }
    const deleted = await this.repo.deleteCustomRole(organizationId, securityRoleId);
    return { success: deleted };
  }
}
