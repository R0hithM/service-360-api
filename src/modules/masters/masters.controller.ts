import { Body, Delete, Get, Hidden, Path, Post, Put, Query, Route, Security, Tags } from 'tsoa';
import { Service } from 'typedi';
import { PAGINATION } from '../../config/constants';
import { MasterService } from './master.service';
import { MasterResourceKey } from './masters.config';
import {
  CreateMasterInput,
  MasterAuditRecord,
  MasterListResult,
  MasterRecord,
  UpdateMasterInput,
} from './masters.schema';

@Route('api/masters')
@Tags('Masters')
@Security('token')
@Service()
export class MastersController {
  constructor(private readonly masterService: MasterService) {}

  @Get('{resource}')
  public async list(
    @Path() resource: MasterResourceKey,
    @Query() page?: number,
    @Query() limit?: number,
    @Query() search?: string,
    @Query() isActive?: boolean,
    @Hidden() @Query() organizationId = '',
  ): Promise<MasterListResult> {
    return this.masterService.list(resource, organizationId, {
      page: page ?? PAGINATION.DEFAULT_PAGE,
      limit: limit ?? PAGINATION.DEFAULT_LIMIT,
      search,
      isActive,
    });
  }

  @Get('{resource}/{id}/audit')
  public async getAudit(
    @Path() resource: MasterResourceKey,
    @Path() id: string,
    @Hidden() @Query() organizationId = '',
  ): Promise<MasterAuditRecord[]> {
    return this.masterService.getAudit(resource, organizationId, id);
  }

  @Get('{resource}/{id}')
  public async getById(
    @Path() resource: MasterResourceKey,
    @Path() id: string,
    @Hidden() @Query() organizationId = '',
  ): Promise<MasterRecord> {
    return this.masterService.getById(resource, organizationId, id);
  }

  @Post('{resource}')
  public async create(
    @Path() resource: MasterResourceKey,
    @Body() body: CreateMasterInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<MasterRecord> {
    return this.masterService.create(resource, organizationId, userId, body);
  }

  @Put('{resource}/{id}')
  public async update(
    @Path() resource: MasterResourceKey,
    @Path() id: string,
    @Body() body: UpdateMasterInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<MasterRecord> {
    return this.masterService.update(resource, organizationId, userId, id, body);
  }

  @Delete('{resource}/{id}')
  public async softDelete(
    @Path() resource: MasterResourceKey,
    @Path() id: string,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<{ success: boolean }> {
    const success = await this.masterService.softDelete(resource, organizationId, userId, id);
    return { success };
  }
}
