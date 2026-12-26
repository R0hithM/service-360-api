import { Body, Get, Hidden, Path, Post, Query, Route, Security, Tags } from 'tsoa';
import { Service } from 'typedi';
import { StaffSparesService } from './staff-spares.service';
import {
  AssignBulkStaffSparesInput,
  AssignStaffSpareInput,
  ConsumeStaffSpareInput,
  DailyMovementResponseDto,
  FieldStaffSpareDashboardDto,
  ReturnStaffSpareInput,
  StaffSpareTransferDto,
  StaffTrunkItemDto,
  TransferHistoryFilter,
} from './staff-spares.schema';

@Route('api/staff-spares')
@Tags('Staff Spares')
@Security('token')
@Service()
export class StaffSparesController {
  constructor(private readonly staffSparesService: StaffSparesService) {}

  @Get('/dashboard')
  public async getDashboard(
    @Query() search?: string,
    @Query() status?: 'all' | 'active' | 'inactive',
    @Query() stockFilter?: 'all' | 'with_stock' | 'zero_stock',
    @Query() date?: string,
    @Hidden() @Query() organizationId = '',
  ): Promise<FieldStaffSpareDashboardDto> {
    return this.staffSparesService.getDashboard(organizationId, {
      search,
      status,
      stockFilter,
      date,
    });
  }

  @Get('/staff/{staffMemberId}')
  public async getStaffTrunk(
    @Path() staffMemberId: string,
    @Hidden() @Query() organizationId = '',
  ): Promise<StaffTrunkItemDto[]> {
    return this.staffSparesService.getStaffTrunk(staffMemberId, organizationId);
  }

  @Post('/assign')
  public async assignSparePart(
    @Body() body: AssignStaffSpareInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<StaffTrunkItemDto[]> {
    return this.staffSparesService.assignSparePart(body, organizationId, userId);
  }

  @Post('/assign-bulk')
  public async assignBulkSpareParts(
    @Body() body: AssignBulkStaffSparesInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<StaffTrunkItemDto[]> {
    return this.staffSparesService.assignBulkSpareParts(body, organizationId, userId);
  }

  @Post('/return')
  public async returnSparePart(
    @Body() body: ReturnStaffSpareInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<StaffTrunkItemDto[]> {
    return this.staffSparesService.returnSparePart(body, organizationId, userId);
  }

  @Post('/consume')
  public async consumeSparePart(
    @Body() body: ConsumeStaffSpareInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<StaffTrunkItemDto[]> {
    return this.staffSparesService.consumeSparePart(body, organizationId, userId);
  }

  @Get('/daily-movement/{staffMemberId}')
  public async getDailyMovement(
    @Path() staffMemberId: string,
    @Query() date?: string,
    @Hidden() @Query() organizationId = '',
  ): Promise<DailyMovementResponseDto> {
    return this.staffSparesService.getDailyMovement(staffMemberId, organizationId, date);
  }

  @Get('/transfers/{staffMemberId}')
  public async getTransfers(
    @Path() staffMemberId: string,
    @Query() limit?: number,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() filters?: TransferHistoryFilter,
  ): Promise<StaffSpareTransferDto[]> {
    return this.staffSparesService.getTransfers(staffMemberId, limit, organizationId, filters);
  }
}
