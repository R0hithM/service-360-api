import { Body, Delete, Get, Hidden, Path, Post, Put, Query, Route, Security, Tags } from 'tsoa';
import { Service } from 'typedi';
import { PAGINATION } from '../../config/constants';
import { LeadService } from './lead.service';
import {
  CreateLeadInput,
  FollowUpPreset,
  LeadDetailDto,
  LeadListResult,
  LeadSortBy,
  LeadSortOrder,
  LeadStats,
  UpdateLeadInput,
} from './leads.schema';

@Route('api/leads')
@Tags('Leads')
@Security('token')
@Service()
export class LeadController {
  constructor(private readonly leadService: LeadService) {}

  /**
   * Paginated, filterable lead list for the caller's organization. Hides
   * deleted leads and (by default) converted leads.
   */
  @Get('/')
  public async list(
    @Query() page?: number,
    @Query() limit?: number,
    @Query() search?: string,
    @Query() statusId?: string,
    @Query() sourceId?: string,
    @Query() productId?: string,
    @Query() followUpFrom?: number,
    @Query() followUpTo?: number,
    @Query() followUpPreset?: FollowUpPreset,
    @Query() excludeConverted?: boolean,
    @Query() sortBy?: LeadSortBy,
    @Query() sortOrder?: LeadSortOrder,
    @Hidden() @Query() organizationId = '',
  ): Promise<LeadListResult> {
    return this.leadService.list({
      organizationId,
      page: page ?? PAGINATION.DEFAULT_PAGE,
      limit: limit ?? PAGINATION.DEFAULT_LIMIT,
      search,
      statusId,
      sourceId,
      productId,
      followUpFrom,
      followUpTo,
      followUpPreset,
      excludeConverted: excludeConverted ?? true,
      sortBy: sortBy ?? 'createdAt',
      sortOrder: sortOrder ?? 'desc',
    });
  }

  /** Aggregate list KPIs: total, counts per status, and missed follow-ups. */
  @Get('/stats')
  public async stats(@Hidden() @Query() organizationId = ''): Promise<LeadStats> {
    return this.leadService.stats(organizationId);
  }

  /** Creates a lead (staff) with product lines, logs and optional follow-up. */
  @Post('/')
  public async create(
    @Body() body: CreateLeadInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<LeadDetailDto> {
    return this.leadService.create(body, organizationId, userId);
  }

  /** Full lead detail with products, follow-ups, logs and value history. */
  @Get('/{id}')
  public async getById(
    @Path() id: string,
    @Hidden() @Query() organizationId = '',
  ): Promise<LeadDetailDto> {
    return this.leadService.detail(id, organizationId);
  }

  /** Profile edit (name, phone, email, address, source, referrer, deal value). */
  @Put('/{id}')
  public async update(
    @Path() id: string,
    @Body() body: UpdateLeadInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<LeadDetailDto> {
    return this.leadService.update(id, body, organizationId, userId);
  }

  /** Soft delete — hides the lead from all list/detail endpoints. */
  @Delete('/{id}')
  public async softDelete(
    @Path() id: string,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<{ success: boolean }> {
    return this.leadService.softDelete(id, organizationId, userId);
  }
}
