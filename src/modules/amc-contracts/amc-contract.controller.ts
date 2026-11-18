import { Body, Get, Hidden, Path, Post, Put, Query, Route, Security, Tags } from 'tsoa';
import { Service } from 'typedi';
import {
  AmcContractDto,
  AmcServiceVisitDto,
  AssignVisitInput,
  CompleteVisitInput,
  CreateAmcContractInput,
  ListAmcContractsResponseDto,
} from './amc-contract.schema';
import { AmcContractService } from './amc-contract.service';

@Route('api/amc-contracts')
@Tags('AmcContracts')
@Security('token')
@Service()
export class AmcContractController {
  constructor(private readonly amcService: AmcContractService) {}

  /**
   * Creates a new customer AMC contract with validation against active warranty and AMC overlaps.
   * Auto-schedules preventive service visits across the contract duration,
   * generates a unified invoice, and logs due payments if balance exists.
   */
  @Post('/')
  public async createContract(
    @Body() input: CreateAmcContractInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = ''
  ): Promise<AmcContractDto> {
    return this.amcService.createContract(organizationId, input, userId);
  }

  /**
   * Retrieves organization-wide AMC agreements with summary metrics,
   * pagination, status filters, and customer equipment details for the AMC Dashboard.
   */
  @Get('/')
  public async listContracts(
    @Query() status?: string,
    @Query() search?: string,
    @Query() page?: number,
    @Query() limit?: number,
    @Hidden() @Query() organizationId = ''
  ): Promise<ListAmcContractsResponseDto> {
    return this.amcService.listContracts(organizationId, {
      status,
      search,
      page,
      limit,
    });
  }

  /**
   * Retrieves all AMC contracts and their scheduled service visits for a specific customer profile.
   */
  @Get('/customer/{customerId}')
  public async getContractsByCustomer(
    @Path() customerId: string,
    @Hidden() @Query() organizationId = ''
  ): Promise<AmcContractDto[]> {
    return this.amcService.getContractsByCustomer(organizationId, customerId);
  }

  /**
   * Retrieves single AMC contract with its full scheduled visit breakdown.
   */
  @Get('/{contractId}')
  public async getContractById(
    @Path() contractId: string,
    @Hidden() @Query() organizationId = ''
  ): Promise<AmcContractDto> {
    return this.amcService.getContractById(organizationId, contractId);
  }

  /**
   * Assigns a staff technician to an upcoming AMC visit.
   */
  @Put('/visits/{visitId}/assign')
  public async assignVisit(
    @Path() visitId: string,
    @Body() input: AssignVisitInput,
    @Hidden() @Query() organizationId = ''
  ): Promise<AmcServiceVisitDto> {
    return this.amcService.assignVisit(organizationId, visitId, input);
  }

  /**
   * Marks an AMC service visit as Completed, logs technician notes,
   * and increments the completed visits counter on the contract.
   */
  @Post('/visits/{visitId}/complete')
  public async completeVisit(
    @Path() visitId: string,
    @Body() input: CompleteVisitInput,
    @Hidden() @Query() organizationId = ''
  ): Promise<AmcServiceVisitDto> {
    return this.amcService.completeVisit(organizationId, visitId, input);
  }
}
