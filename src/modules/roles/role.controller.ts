import { Body, Get, Hidden, Path, Post, Put, Query, Route, Security, Tags } from 'tsoa';
import { Service } from 'typedi';
import { RoleService } from './role.service';
import { CreateRoleInput, RoleDto, UpdateRoleInput } from './roles.schema';

@Route('api/roles')
@Tags('Roles')
@Security('token')
@Service()
export class RoleController {
  constructor(private readonly roleService: RoleService) {}

  /**
   * All roles for the caller's organization (system + custom), ordered by
   * name — no pagination.
   */
  @Get('/')
  public async list(@Hidden() @Query() organizationId = ''): Promise<RoleDto[]> {
    return this.roleService.list(organizationId);
  }

  /**
   * Creates a custom (non-system) role. `isSystem` is never accepted in the
   * payload — system roles are seeded at organization creation or set
   * manually in the database.
   */
  @Post('/')
  public async create(
    @Body() body: CreateRoleInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<RoleDto> {
    return this.roleService.create(body, organizationId, userId);
  }

  /** Edits a custom role (name, description, active flag). System roles are not editable. */
  @Put('/{id}')
  public async update(
    @Path() id: string,
    @Body() body: UpdateRoleInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<RoleDto> {
    return this.roleService.update(id, body, organizationId, userId);
  }
}
