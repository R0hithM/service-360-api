import { Body, Delete, Get, Patch, Path, Post, Query, Request, Route, Security, Tags } from 'tsoa';
import express from 'express';
import { FollowUpsService } from './follow-ups.service';
import type {
  ConvertFollowUpToLeadResultDto,
  CreateFollowUpBody,
  FollowUpDto,
  FollowUpListResponseDto,
  LogFollowUpOutcomeBody,
} from './follow-ups.schema';

@Route('follow-ups')
@Tags('Follow-Ups')
@Security('bearerAuth')
export class FollowUpsController {
  private getOrgId(req: express.Request): string {
    const raw =
      (req as express.Request & { user?: { organizationId?: string } }).user?.organizationId ||
      (req.headers['x-organization-id'] as string | undefined);
    if (!raw || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(raw.trim())) {
      throw new Error('Organization context is required');
    }
    return raw.trim();
  }

  private getUserId(req: express.Request): string | null {
    return (req as express.Request & { user?: { userId?: string } }).user?.userId || null;
  }

  @Get()
  public async list(
    @Request() req: express.Request,
    @Query() search?: string,
    @Query() status?: string,
    @Query() channel?: string,
    @Query() sourceType?: 'lead' | 'customer' | 'manual',
    @Query() fromDate?: string,
    @Query() toDate?: string,
  ): Promise<{ success: boolean } & FollowUpListResponseDto> {
    const result = await FollowUpsService.list(this.getOrgId(req), {
      search,
      status,
      channel,
      sourceType,
      fromDate,
      toDate,
    });
    return { success: true, ...result };
  }

  @Post()
  public async create(
    @Request() req: express.Request,
    @Body() body: CreateFollowUpBody,
  ): Promise<{ success: boolean; data: FollowUpDto }> {
    const created = await FollowUpsService.create(this.getOrgId(req), this.getUserId(req), {
      sourceType: body.sourceType ?? 'manual',
      sourceId: body.sourceId,
      contactName: body.contactName,
      phone: body.phone,
      productInterest: body.productInterest,
      address: body.address,
      channel: body.channel ?? 'Call',
      scheduledAt: body.scheduledAt,
      status: body.status ?? 'Scheduled',
      outcome: body.outcome,
      notes: body.notes,
    });
    return { success: true, data: created };
  }

  @Patch('{followUpId}/outcome')
  public async logOutcome(
    @Request() req: express.Request,
    @Path() followUpId: string,
    @Body() body: LogFollowUpOutcomeBody,
  ): Promise<{ success: boolean; data: FollowUpDto }> {
    const updated = await FollowUpsService.logOutcome(
      this.getOrgId(req),
      this.getUserId(req),
      followUpId,
      body,
    );
    return { success: true, data: updated };
  }

  @Post('{followUpId}/convert-to-lead')
  public async convertToLead(
    @Request() req: express.Request,
    @Path() followUpId: string,
  ): Promise<{ success: boolean; data: ConvertFollowUpToLeadResultDto }> {
    const result = await FollowUpsService.convertToLead(
      this.getOrgId(req),
      this.getUserId(req),
      followUpId,
    );
    return { success: true, data: result };
  }

  @Delete('{followUpId}')
  public async remove(
    @Request() req: express.Request,
    @Path() followUpId: string,
  ): Promise<{ success: boolean }> {
    await FollowUpsService.softDelete(this.getOrgId(req), this.getUserId(req), followUpId);
    return { success: true };
  }
}
