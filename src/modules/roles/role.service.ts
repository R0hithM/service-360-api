import { Service } from 'typedi';
import { QueryFailedError } from 'typeorm';
import { ApiError } from '../../models/api-error';
import { Role } from '../../models/entities/role';
import { unixSeconds } from '../../utils/unix-time';
import { RoleRepository } from './role.repository';
import { CreateRoleInput, RoleDto, UpdateRoleInput } from './roles.schema';

function isUniqueNameViolation(error: unknown): boolean {
  if (!(error instanceof QueryFailedError)) {
    return false;
  }
  const driverError = error.driverError as { code?: string; constraint?: string };
  return driverError.code === '23505' && driverError.constraint === 'uq_roles_organization_id_name';
}

function duplicateNameError(scope: string, name: string): ApiError {
  return new ApiError(scope, `A role named "${name}" already exists in this organization`);
}

@Service()
export class RoleService {
  constructor(private readonly roleRepository: RoleRepository) {}

  /** All roles for the organization (system + custom), ordered by name — no pagination. */
  async list(organizationId: string): Promise<RoleDto[]> {
    const roles = await this.roleRepository.listForOrganization(organizationId);
    return roles.map((role) => this.toDto(role));
  }

  /** Creates a custom (non-system) role. `isSystem` is never taken from the payload. */
  async create(input: CreateRoleInput, organizationId: string, userId: string): Promise<RoleDto> {
    const existing = await this.roleRepository.findByNameForOrganization(
      organizationId,
      input.name,
    );
    if (existing) {
      throw duplicateNameError('Roles.create', input.name);
    }

    try {
      const role = await this.roleRepository.create({
        organizationId,
        name: input.name,
        description: input.description ?? null,
        isActive: input.isActive ?? true,
        createdBy: userId,
        updatedBy: userId,
        now: unixSeconds(),
      });
      return this.toDto(role);
    } catch (error: unknown) {
      // Race-safe fallback in case two requests pass the pre-check together.
      if (isUniqueNameViolation(error)) {
        throw duplicateNameError('Roles.create', input.name);
      }
      throw error;
    }
  }

  /** Edits a custom role. System roles are rejected — they are maintained in the database. */
  async update(
    roleId: string,
    input: UpdateRoleInput,
    organizationId: string,
    userId: string,
  ): Promise<RoleDto> {
    const role = await this.roleRepository.findByIdForOrganization(roleId, organizationId);
    if (!role) {
      throw new ApiError('Roles.update', 'Role not found for this organization');
    }
    if (role.isSystem) {
      throw new ApiError('Roles.update', 'System roles cannot be edited');
    }

    if (input.name !== undefined && input.name !== role.name) {
      const existing = await this.roleRepository.findByNameForOrganization(
        organizationId,
        input.name,
      );
      if (existing) {
        throw duplicateNameError('Roles.update', input.name);
      }
      role.name = input.name;
    }
    if (input.description !== undefined) {
      role.description = input.description ?? null;
    }
    if (input.isActive !== undefined) {
      role.isActive = input.isActive;
    }

    role.updatedBy = userId;
    role.updatedDate = unixSeconds();

    try {
      return this.toDto(await this.roleRepository.save(role));
    } catch (error: unknown) {
      if (isUniqueNameViolation(error)) {
        throw duplicateNameError('Roles.update', role.name);
      }
      throw error;
    }
  }

  private toDto(role: Role): RoleDto {
    return {
      id: role.roleId,
      name: role.name,
      description: role.description,
      isSystem: role.isSystem,
      isActive: role.isActive,
      createdAt: role.createdDate,
      updatedAt: role.updatedDate,
    };
  }
}
