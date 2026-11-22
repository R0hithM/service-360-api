import { Body, Get, Hidden, Path, Post, Query, Route, Security, Tags } from 'tsoa';
import { Service } from 'typedi';
import { StaffSparesService } from './staff-spares.service';
import {
  AssignStaffSpareInput,
  ReturnStaffSpareInput,
  StaffTrunkItemDto,
  StaffSpareTransferDto,
} from './staff-spares.schema';

@Route('api/staff-spares')
@Tags('Staff Spares')
@Security('token')
@Service()
export class StaffSparesController {
  constructor(private readonly staffSparesService: StaffSparesService) {}

  /**
   * Retrieves all spare parts currently held in a staff member's handheld trunk.
   * Parameter order: (staffMemberId, organizationId).
   */
  @Get('/staff/{staffMemberId}')
  public async getStaffTrunk(
    @Path() staffMemberId: string,
    @Hidden() @Query() organizationId = '',
  ): Promise<StaffTrunkItemDto[]> {
    return this.staffSparesService.getStaffTrunk(staffMemberId, organizationId);
  }

  /**
   * Issues/assigns spare parts from main store to technician's handheld trunk.
   * Parameter order: (body, organizationId, userId).
   */
  @Post('/assign')
  public async assignSparePart(
    @Body() body: AssignStaffSpareInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<StaffTrunkItemDto[]> {
    return this.staffSparesService.assignSparePart(body, organizationId, userId);
  }

  /**
   * Returns unused spare parts from technician's trunk back to main store inventory.
   * Parameter order: (body, organizationId, userId).
   */
  @Post('/return')
  public async returnSparePart(
    @Body() body: ReturnStaffSpareInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<StaffTrunkItemDto[]> {
    return this.staffSparesService.returnSparePart(body, organizationId, userId);
  }

  /**
   * Retrieves transfer history (issues, returns, consumption) for a staff member.
   * Parameter order: (staffMemberId, limit, organizationId).
   */
  @Get('/transfers/{staffMemberId}')
  public async getTransfers(
    @Path() staffMemberId: string,
    @Query() limit?: number,
    @Hidden() @Query() organizationId = '',
  ): Promise<StaffSpareTransferDto[]> {
    return this.staffSparesService.getTransfers(staffMemberId, limit, organizationId);
  }
}
