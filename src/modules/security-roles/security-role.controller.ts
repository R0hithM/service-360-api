import { Body, Delete, Get, Hidden, Path, Post, Put, Query, Route, Security, Tags } from 'tsoa';
import { Service } from 'typedi';
import { SecurityRoleService } from './security-role.service';
import {
  CreateSecurityRoleInput,
  PermissionCatalogItemDto,
  SecurityRoleDto,
  SecurityRoleOptionDto,
  UpdateSecurityRoleInput,
  UpdateSecurityRolePermissionsInput,
} from './security-roles.schema';

@Route('api/security-roles')
@Tags('Security Roles')
@Security('token')
@Service()
export class SecurityRoleController {
  constructor(private readonly service: SecurityRoleService) {}

  /** Lists all security roles (6 permanent + custom) with user counts and permissions. */
  @Get('/')
  public async list(@Hidden() @Query() organizationId = ''): Promise<SecurityRoleDto[]> {
    return this.service.list(organizationId);
  }

  /** Lightweight active security role options for dropdowns (e.g., Register New User). */
  @Get('/options')
  public async options(@Hidden() @Query() organizationId = ''): Promise<SecurityRoleOptionDto[]> {
    return this.service.listOptions(organizationId);
  }

  /** Returns the full micro-level permission catalog grouped by module. */
  @Get('/permissions-catalog')
  public async permissionsCatalog(): Promise<PermissionCatalogItemDto[]> {
    return this.service.listPermissionsCatalog();
  }

  /** Creates a custom security role with selected permissions. */
  @Post('/')
  public async create(
    @Body() body: CreateSecurityRoleInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<SecurityRoleDto> {
    return this.service.create(organizationId, userId, body);
  }

  /** Replaces permissions assigned to a security role (permanent or custom). */
  @Put('/{id}/permissions')
  public async updatePermissions(
    @Path() id: string,
    @Body() body: UpdateSecurityRolePermissionsInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<SecurityRoleDto> {
    return this.service.updatePermissions(organizationId, id, userId, body.permissions);
  }

  /** Updates a security role's metadata (name changes blocked on permanent roles). */
  @Put('/{id}')
  public async update(
    @Path() id: string,
    @Body() body: UpdateSecurityRoleInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<SecurityRoleDto> {
    return this.service.update(organizationId, id, userId, body);
  }

  /** Deletes a custom (non-permanent) security role. */
  @Delete('/{id}')
  public async remove(
    @Path() id: string,
    @Hidden() @Query() organizationId = '',
  ): Promise<{ success: boolean }> {
    return this.service.remove(organizationId, id);
  }
}
