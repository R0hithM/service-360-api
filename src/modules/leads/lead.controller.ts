import { Body, Delete, Get, Hidden, Patch, Path, Post, Put, Query, Route, Security, Tags } from 'tsoa';
import { Service } from 'typedi';
import { PAGINATION } from '../../config/constants';
import { LeadService } from './lead.service';
import {
  AddLeadNoteInput,
  AddLeadProductInput,
  ChangeLeadStatusInput,
  ConvertLeadInput,
  CreateValueAdjustmentInput,
  CreateLeadInput,
  FollowUpOutcomeInput,
  FollowUpPreset,
  LeadDetailDto,
  LeadListResult,
  LeadLogType,
  LeadLogsResult,
  LeadSortBy,
  LeadSortOrder,
  LeadStats,
  RescheduleFollowUpInput,
  ScheduleFollowUpInput,
  UpdateLeadInput,
  UpdateLeadProductInput,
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
    @Query() assignedTo?: string,
    @Query() priorityId?: string,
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
      assignedTo,
      priorityId,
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

  /** Lookup by the human-readable lead code (LD00001 style). */
  @Get('/code/{code}')
  public async getByCode(
    @Path() code: string,
    @Hidden() @Query() organizationId = '',
  ): Promise<LeadDetailDto> {
    return this.leadService.getByCode(code, organizationId);
  }

  /** Paginated lead timeline with an optional logType filter. */
  @Get('/{id}/logs')
  public async logs(
    @Path() id: string,
    @Query() page?: number,
    @Query() limit?: number,
    @Query() logType?: LeadLogType,
    @Hidden() @Query() organizationId = '',
  ): Promise<LeadLogsResult> {
    return this.leadService.logs(
      id,
      {
        page: page ?? PAGINATION.DEFAULT_PAGE,
        limit: limit ?? PAGINATION.DEFAULT_LIMIT,
        logType,
      },
      organizationId,
    );
  }

  /** Adds a product-interest line; catalog MRP is recalculated. */
  @Post('/{id}/products')
  public async addProduct(
    @Path() id: string,
    @Body() body: AddLeadProductInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<LeadDetailDto> {
    return this.leadService.addProduct(id, body, organizationId, userId);
  }

  /** Changes a product-line quantity; catalog MRP is recalculated. */
  @Put('/{id}/products/{lineId}')
  public async updateProduct(
    @Path() id: string,
    @Path() lineId: string,
    @Body() body: UpdateLeadProductInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<LeadDetailDto> {
    return this.leadService.updateProduct(id, lineId, body, organizationId, userId);
  }

  /** Removes a product-interest line; catalog MRP is recalculated. */
  @Delete('/{id}/products/{lineId}')
  public async removeProduct(
    @Path() id: string,
    @Path() lineId: string,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<LeadDetailDto> {
    return this.leadService.removeProduct(id, lineId, organizationId, userId);
  }

  /** Schedules a follow-up (one open Scheduled row per lead). */
  @Post('/{id}/follow-ups')
  public async scheduleFollowUp(
    @Path() id: string,
    @Body() body: ScheduleFollowUpInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<LeadDetailDto> {
    return this.leadService.scheduleFollowUp(id, body, organizationId, userId);
  }

  /** Reschedules the open Scheduled follow-up. */
  @Put('/{id}/follow-ups/{followUpId}')
  public async rescheduleFollowUp(
    @Path() id: string,
    @Path() followUpId: string,
    @Body() body: RescheduleFollowUpInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<LeadDetailDto> {
    return this.leadService.rescheduleFollowUp(id, followUpId, body, organizationId, userId);
  }

  /**
   * Logs the outcome of the open follow-up: marks it Completed, clears the
   * lead's next follow-up and optionally applies a status change.
   */
  @Post('/{id}/follow-ups/{followUpId}/outcome')
  public async completeFollowUp(
    @Path() id: string,
    @Path() followUpId: string,
    @Body() body: FollowUpOutcomeInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<LeadDetailDto> {
    return this.leadService.completeFollowUp(id, followUpId, body, organizationId, userId);
  }

  /** Cancels the open Scheduled follow-up. */
  @Post('/{id}/follow-ups/{followUpId}/cancel')
  public async cancelFollowUp(
    @Path() id: string,
    @Path() followUpId: string,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<LeadDetailDto> {
    return this.leadService.cancelFollowUp(id, followUpId, organizationId, userId);
  }

  /** Marks the open Scheduled follow-up as Missed. */
  @Post('/{id}/follow-ups/{followUpId}/missed')
  public async missFollowUp(
    @Path() id: string,
    @Path() followUpId: string,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<LeadDetailDto> {
    return this.leadService.missFollowUp(id, followUpId, organizationId, userId);
  }

  /**
   * Changes the lead status. Lost statuses require a lost reason; leaving a
   * Lost status clears the stored reason.
   */
  @Patch('/{id}/status')
  public async changeStatus(
    @Path() id: string,
    @Body() body: ChangeLeadStatusInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<LeadDetailDto> {
    return this.leadService.changeStatus(id, body, organizationId, userId);
  }

  /** Marks the lead converted (Won) and records the conversion. */
  @Post('/{id}/convert')
  public async convert(
    @Path() id: string,
    @Body() body: ConvertLeadInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<LeadDetailDto> {
    return this.leadService.convert(id, body, organizationId, userId);
  }

  /** Adds a note to the visible lead timeline. */
  @Post('/{id}/notes')
  public async addNote(
    @Path() id: string,
    @Body() body: AddLeadNoteInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<LeadDetailDto> {
    return this.leadService.addNote(id, body, organizationId, userId);
  }

  /** Negotiates the deal value; records the adjustment with a reason. */
  @Post('/{id}/value-adjustments')
  public async adjustValue(
    @Path() id: string,
    @Body() body: CreateValueAdjustmentInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<LeadDetailDto> {
    return this.leadService.adjustValue(id, body, organizationId, userId);
  }

  /** Undoes a soft delete. */
  @Post('/{id}/restore')
  public async restore(
    @Path() id: string,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<LeadDetailDto> {
    return this.leadService.restore(id, organizationId, userId);
  }
}
