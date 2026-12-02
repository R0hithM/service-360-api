import { Body, Delete, Get, Patch, Path, Post, Query, Request, Route, Security, Tags } from 'tsoa';
import express from 'express';
import { CalendarService } from './calendar.service';
import type {
  CalendarEventDto,
  CalendarEventSourceType,
  CreateCalendarEventBody,
  UpdateCalendarEventBody,
} from './calendar.schema';

@Route('calendar')
@Tags('Calendar')
@Security('bearerAuth')
export class CalendarController {
  private getOrgId(req: express.Request): string {
    const raw =
      (req as express.Request & { user?: { organizationId?: string } }).user?.organizationId ||
      (req.headers['x-organization-id'] as string | undefined);
    if (
      !raw ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(raw.trim())
    ) {
      throw new Error('Organization context is required');
    }
    return raw.trim();
  }

  private getUserId(req: express.Request): string | null {
    return (req as express.Request & { user?: { userId?: string } }).user?.userId || null;
  }

  @Get('events')
  public async listEvents(
    @Request() req: express.Request,
    @Query() fromDate?: string,
    @Query() toDate?: string,
  ): Promise<{ success: boolean; data: CalendarEventDto[] }> {
    const data = await CalendarService.listEvents(this.getOrgId(req), { fromDate, toDate });
    return { success: true, data };
  }

  @Post('events')
  public async createEvent(
    @Request() req: express.Request,
    @Body() body: CreateCalendarEventBody,
  ): Promise<{ success: boolean; data: CalendarEventDto }> {
    const data = await CalendarService.createEvent(this.getOrgId(req), this.getUserId(req), {
      title: body.title,
      category: body.category,
      categoryId: body.categoryId,
      dateStr: body.dateStr,
      start: body.start,
      dur: body.dur,
      tech: body.tech,
      techId: body.techId,
      remarks: body.remarks,
    });
    return { success: true, data };
  }

  @Patch('events/{sourceType}/{id}')
  public async updateEvent(
    @Request() req: express.Request,
    @Path() sourceType: CalendarEventSourceType,
    @Path() id: string,
    @Body() body: UpdateCalendarEventBody,
  ): Promise<{ success: boolean; data: CalendarEventDto }> {
    const data = await CalendarService.updateEvent(
      this.getOrgId(req),
      this.getUserId(req),
      sourceType,
      id,
      body as UpdateCalendarEventBody & { status?: never },
    );
    return { success: true, data };
  }

  /**
   * Source-dependent delete/cancel behavior:
   * - `calendar_event`: soft-deleted (`is_deleted = TRUE`)
   * - `service_request`: status set to `Cancelled`
   * - `amc_visit`: status set to `Cancelled`
   * - `complaint`: status set to `Cancelled`
   */
  @Delete('events/{sourceType}/{id}')
  public async deleteEvent(
    @Request() req: express.Request,
    @Path() sourceType: CalendarEventSourceType,
    @Path() id: string,
  ): Promise<{ success: boolean }> {
    await CalendarService.deleteEvent(this.getOrgId(req), this.getUserId(req), sourceType, id);
    return { success: true };
  }
}
