import { Body, Delete, Get, Hidden, Path, Post, Put, Query, Route, Security, Tags } from 'tsoa';
import { Service } from 'typedi';
import { PAGINATION } from '../../config/constants';
import { StaffService } from './staff.service';
import {
  CreateStaffInput,
  StaffDetailDto,
  StaffListResult,
  StaffOption,
  StaffSortBy,
  StaffSortOrder,
  StaffStats,
  StaffType,
  UpdateStaffInput,
} from './staff.schema';

@Route('api/staff')
@Tags('Staff')
@Security('token')
@Service()
export class StaffController {
  constructor(private readonly staffService: StaffService) {}

  /**
   * Paginated, filterable staff list for the caller's organization. Hides
   * soft-deleted staff.
   */
  @Get('/')
  public async list(
    @Query() page?: number,
    @Query() limit?: number,
    @Query() search?: string,
    @Query() staffType?: StaffType,
    @Query() roleId?: string,
    @Query() isActive?: boolean,
    @Query() sortBy?: StaffSortBy,
    @Query() sortOrder?: StaffSortOrder,
    @Hidden() @Query() organizationId = '',
  ): Promise<StaffListResult> {
    return this.staffService.list({
      organizationId,
      page: page ?? PAGINATION.DEFAULT_PAGE,
      limit: limit ?? PAGINATION.DEFAULT_LIMIT,
      search,
      staffType,
      roleId,
      isActive,
      sortBy: sortBy ?? 'createdAt',
      sortOrder: sortOrder ?? 'desc',
    });
  }

  /** Aggregate staff KPIs: total, active/inactive, per-type counts, recency. */
  @Get('/stats')
  public async stats(@Hidden() @Query() organizationId = ''): Promise<StaffStats> {
    return this.staffService.stats(organizationId);
  }

  /**
   * Lightweight, unpaginated dropdown options for the caller's organization.
   * Returns only active, non-deleted staff with the minimal fields needed to
   * populate a select, ordered by name.
   */
  @Get('/options')
  public async options(
    @Query() search?: string,
    @Query() staffType?: StaffType,
    @Query() roleId?: string,
    @Query() forErpRegistration?: boolean,
    @Hidden() @Query() organizationId = '',
  ): Promise<StaffOption[]> {
    return this.staffService.listOptions({
      organizationId,
      search,
      staffType,
      roleId,
      forErpRegistration,
    });
  }

  /** Fetch a single non-deleted staff member. */
  @Get('/{id}')
  public async getById(
    @Path() id: string,
    @Hidden() @Query() organizationId = '',
  ): Promise<StaffDetailDto> {
    return this.staffService.getById(id, organizationId);
  }

  /** Creates a staff member after validating the role. */
  @Post('/')
  public async create(
    @Body() body: CreateStaffInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<StaffDetailDto> {
    return this.staffService.create(body, organizationId, userId);
  }

  /** Partial profile edit; validates a changed role before patching. */
  @Put('/{id}')
  public async update(
    @Path() id: string,
    @Body() body: UpdateStaffInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<StaffDetailDto> {
    return this.staffService.update(id, body, organizationId, userId);
  }

  /** Soft delete — hides the staff member from all list endpoints. */
  @Delete('/{id}')
  public async softDelete(
    @Path() id: string,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<{ success: boolean }> {
    return this.staffService.softDelete(id, organizationId, userId);
  }
}
