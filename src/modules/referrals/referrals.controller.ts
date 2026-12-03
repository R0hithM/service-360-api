import { Body, Get, Patch, Path, Post, Put, Query, Request, Route, Security, Tags } from 'tsoa';
import express from 'express';
import { ReferralsService } from './referrals.service';
import type {
  CreateReferralBody,
  EditCommissionInput,
  RedeemCommissionInput,
  ReferralDto,
  ReferralOptionDto,
  ReferralPayoutDto,
  ReferralPerformanceDto,
  UpdateCommissionStatusInput,
  UpdateReferralBody,
} from './referrals.schema';

@Route('referrals')
@Tags('Referrals')
@Security('bearerAuth')
export class ReferralsController {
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

  @Get('options')
  public async listOptions(
    @Request() req: express.Request,
  ): Promise<{ success: boolean; data: ReferralOptionDto[] }> {
    const data = await ReferralsService.listOptions(this.getOrgId(req));
    return { success: true, data };
  }

  @Get('')
  public async listReferrals(
    @Request() req: express.Request,
    @Query() search?: string,
    @Query() status?: 'all' | 'Active' | 'Inactive',
    @Query() category?: string,
  ): Promise<{ success: boolean; data: ReferralDto[] }> {
    const data = await ReferralsService.listReferrals(this.getOrgId(req), {
      search,
      status,
      category,
    });
    return { success: true, data };
  }

  @Get('{id}')
  public async getProfilePerformance(
    @Request() req: express.Request,
    @Path() id: string,
  ): Promise<{ success: boolean; data: ReferralPerformanceDto }> {
    const data = await ReferralsService.getProfilePerformance(this.getOrgId(req), id);
    return { success: true, data };
  }

  @Post('')
  public async createReferral(
    @Request() req: express.Request,
    @Body() body: CreateReferralBody,
  ): Promise<{ success: boolean; data: ReferralDto }> {
    const data = await ReferralsService.createReferral(this.getOrgId(req), this.getUserId(req), {
      name: body.name,
      companyName: body.companyName,
      referralCategory: body.referralCategory,
      phone: body.phone,
      email: body.email,
      address: body.address,
      city: body.city,
      state: body.state,
      status: body.status ?? 'Active',
      remarks: body.remarks,
    });
    return { success: true, data };
  }

  @Put('{id}')
  public async updateReferral(
    @Request() req: express.Request,
    @Path() id: string,
    @Body() body: UpdateReferralBody,
  ): Promise<{ success: boolean; data: ReferralDto }> {
    const data = await ReferralsService.updateReferral(
      this.getOrgId(req),
      this.getUserId(req),
      id,
      body,
    );
    return { success: true, data };
  }

  @Patch('{id}/status')
  public async updateReferralStatus(
    @Request() req: express.Request,
    @Path() id: string,
    @Body() body: { status: 'Active' | 'Inactive' },
  ): Promise<{ success: boolean; data: ReferralDto }> {
    const data = await ReferralsService.updateReferralStatus(
      this.getOrgId(req),
      this.getUserId(req),
      id,
      body.status,
    );
    return { success: true, data };
  }

  @Patch('commissions/{commissionId}/status')
  public async updateCommissionStatus(
    @Request() req: express.Request,
    @Path() commissionId: string,
    @Body() body: UpdateCommissionStatusInput,
  ): Promise<{ success: boolean; data: unknown }> {
    const data = await ReferralsService.updateCommissionStatus(
      this.getOrgId(req),
      this.getUserId(req),
      commissionId,
      body,
    );
    return { success: true, data };
  }

  @Post('{id}/redeem')
  public async redeemCommission(
    @Request() req: express.Request,
    @Path() id: string,
    @Body() body: RedeemCommissionInput,
  ): Promise<{ success: boolean; data: ReferralPayoutDto }> {
    const data = await ReferralsService.redeemCommission(
      this.getOrgId(req),
      this.getUserId(req),
      id,
      body,
    );
    return { success: true, data };
  }

  @Patch('commissions/{commissionId}')
  public async editCommission(
    @Request() req: express.Request,
    @Path() commissionId: string,
    @Body() body: EditCommissionInput,
  ): Promise<{ success: boolean; data: unknown }> {
    const data = await ReferralsService.editCommission(
      this.getOrgId(req),
      this.getUserId(req),
      commissionId,
      body,
    );
    return { success: true, data };
  }
}
