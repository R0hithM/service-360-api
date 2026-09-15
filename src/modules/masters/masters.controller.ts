import { Body, Delete, Get, Hidden, Path, Post, Put, Query, Route, Security, Tags } from 'tsoa';
import { Service } from 'typedi';
import { PAGINATION } from '../../config/constants';
import { MasterService } from './master.service';
import { SimpleMasterResourceKey } from './masters.config';
import {
  CreateSimpleMasterInput,
  MasterAuditRecord,
  MasterCounts,
  MasterOption,
  MasterOptionOrderBy,
  MasterTableCount,
  SimpleMasterListResult,
  SimpleMasterRecord,
  UpdateSimpleMasterInput,
} from './masters.schema';

@Route('api/masters')
@Tags('Masters (common)')
@Security('token')
@Service()
export class MastersController {
  constructor(private readonly masterService: MasterService) {}

  /**
   * Aggregate row counts for every master table in the caller's organization.
   * Returns one entry per table with no active/inactive or other filters.
   */
  @Get('counts')
  public async allCounts(
    @Hidden() @Query() organizationId = '',
  ): Promise<MasterTableCount[]> {
    return this.masterService.allCounts(organizationId);
  }

  @Get('{resource}')
  public async list(
    @Path() resource: SimpleMasterResourceKey,
    @Query() page?: number,
    @Query() limit?: number,
    @Query() search?: string,
    @Query() isActive?: boolean,
    @Hidden() @Query() organizationId = '',
  ): Promise<SimpleMasterListResult> {
    return this.masterService.list(resource, organizationId, {
      page: page ?? PAGINATION.DEFAULT_PAGE,
      limit: limit ?? PAGINATION.DEFAULT_LIMIT,
      search,
      isActive,
    }) as Promise<SimpleMasterListResult>;
  }

  @Get('{resource}/counts')
  public async counts(
    @Path() resource: SimpleMasterResourceKey,
    @Hidden() @Query() organizationId = '',
  ): Promise<MasterCounts> {
    return this.masterService.counts(resource, organizationId);
  }

  /**
   * Lightweight, unpaginated dropdown options for a master resource. Returns
   * only active rows with the minimal fields needed to populate a select.
   */
  @Get('{resource}/options')
  public async options(
    @Path() resource: SimpleMasterResourceKey,
    @Query() search?: string,
    @Query() orderBy?: MasterOptionOrderBy,
    @Hidden() @Query() organizationId = '',
  ): Promise<MasterOption[]> {
    return this.masterService.listOptions(resource, organizationId, search, orderBy);
  }

  @Get('{resource}/{id}/audit')
  public async getAudit(
    @Path() resource: SimpleMasterResourceKey,
    @Path() id: string,
    @Hidden() @Query() organizationId = '',
  ): Promise<MasterAuditRecord[]> {
    return this.masterService.getAudit(resource, organizationId, id);
  }

  @Get('{resource}/{id}')
  public async getById(
    @Path() resource: SimpleMasterResourceKey,
    @Path() id: string,
    @Hidden() @Query() organizationId = '',
  ): Promise<SimpleMasterRecord> {
    return this.masterService.getById(resource, organizationId, id) as Promise<SimpleMasterRecord>;
  }

  @Post('{resource}')
  public async create(
    @Path() resource: SimpleMasterResourceKey,
    @Body() body: CreateSimpleMasterInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<SimpleMasterRecord> {
    return this.masterService.create(resource, organizationId, userId, body) as Promise<SimpleMasterRecord>;
  }

  @Put('{resource}/{id}')
  public async update(
    @Path() resource: SimpleMasterResourceKey,
    @Path() id: string,
    @Body() body: UpdateSimpleMasterInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<SimpleMasterRecord> {
    return this.masterService.update(resource, organizationId, userId, id, body) as Promise<SimpleMasterRecord>;
  }

  @Delete('{resource}/{id}')
  public async softDelete(
    @Path() resource: SimpleMasterResourceKey,
    @Path() id: string,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<{ success: boolean }> {
    const success = await this.masterService.softDelete(resource, organizationId, userId, id);
    return { success };
  }
}
