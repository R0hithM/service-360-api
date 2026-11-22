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
   */
  @Get('/staff/{staffMemberId}')
  public async getStaffTrunk(
    @Path() staffMemberId: string,
    @Hidden() @Query() organizationId = '',
  ): Promise<StaffTrunkItemDto[]> {
    return this.staffSparesService.getStaffTrunk(organizationId, staffMemberId);
  }

  /**
   * Issues/assigns spare parts from main store to technician's handheld trunk.
   */
  @Post('/assign')
  public async assignSparePart(
    @Body() body: AssignStaffSpareInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<StaffTrunkItemDto[]> {
    return this.staffSparesService.assignSparePart(organizationId, userId, body);
  }

  /**
   * Returns unused spare parts from technician's trunk back to main store inventory.
   */
  @Post('/return')
  public async returnSparePart(
    @Body() body: ReturnStaffSpareInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<StaffTrunkItemDto[]> {
    return this.staffSparesService.returnSparePart(organizationId, userId, body);
  }

  /**
   * Retrieves transfer history (issues, returns, consumption) for a staff member.
   */
  @Get('/transfers/{staffMemberId}')
  public async getTransfers(
    @Path() staffMemberId: string,
    @Query() limit?: number,
    @Hidden() @Query() organizationId = '',
  ): Promise<StaffSpareTransferDto[]> {
    return this.staffSparesService.getTransfers(organizationId, staffMemberId, limit);
  }
}
